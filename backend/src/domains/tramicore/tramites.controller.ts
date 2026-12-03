import { cuentaActual } from '../../core/auth/cuenta-actual.js';
import { ForbiddenError } from '../../shared/domain/errors/index.js';
import { setUsuarioId, setUnidadOrganicaId } from '../../shared/request-context/request-context.js';
import { Router, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { ConsultaPublicaService } from './consultaPublica.service.js';
import { despacharOutboxInmediato } from '../../audit/outbox-inmediato.js';
import { RadicacionVirtualService, type ProveedorFeriados } from './radicacionVirtual.service.js';
import { VentanillaPresencialService } from './ventanillaPresencial.service.js';
import { consultaPublicaParamsSchema, radicacionVirtualSchema } from './tramites.schemas.js';
import { NotFoundError } from '../../shared/domain/errors/index.js';

export const ventanillaPresencialSchema = z
  .object({
    dniSolicitante: z.string().trim().regex(/^[0-9]{8}$/, 'DNI debe contener exactamente 8 dígitos'),
    datosRemitente: z.string().trim().min(3).max(200),
    asunto: z.string().trim().min(5).max(500),
    foliosTotales: z.coerce.number().int().positive(),
    correo: z.string().trim().toLowerCase().email().max(150),
    idTipoTramiteTupa: z.string().trim()
      .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
        'El tipo de trámite TUPA debe tener formato UUID.')
      .refine((valor) => valor.toLowerCase() !== '00000000-0000-0000-0000-000000000000',
        'El tipo de trámite TUPA no puede ser el UUID nulo.'),
    nombreSolicitante: z.string().trim().min(2).max(120).optional(),
  })
  .strict();

export async function consultarCargoFisico(pool: Pool, cutSolicitado: string) {
  const cut = cutSolicitado.trim().toUpperCase();
  const query = `
    SELECT c.contenido, c.hash_sha256, c.ticket_texto
      FROM sigd_tra.cargo_fisico c
      JOIN sigd_tra.expediente e USING (expediente_id)
      JOIN sigd_tra.tramite t USING (expediente_id)
      JOIN sigd_tra.asiento_registro a ON a.id_asiento = c.id_asiento AND a.expediente_id = e.expediente_id
     WHERE e.codigo_expediente = $1
       AND e.estado <> 'ANULADO'
       AND t.estado <> 'ANULADO'
       AND a.canal_ingreso = 'MESA_PRESENCIAL' AND a.anulado = FALSE
     LIMIT 1;
  `;

  const resultado = await pool.query(query, [cut]);
  const asiento = resultado.rows[0];
  if (!asiento) {
    throw new NotFoundError({ detail: `No se encontró cargo físico registrado para el CUT ${cut}.` });
  }

  return {
    ...JSON.parse(asiento.contenido),
    hashSha256: asiento.hash_sha256,
    ticketTermicoTexto: asiento.ticket_texto,
  };
}

/**
 * Endpoints del dominio TramiCore (Grupo 2 - OE2)
 *
 *   * #14 `POST /api/v1/tramites/radicacion-virtual` — radicación ciudadana en Mesa de Partes Virtual
 *   * #15 `POST /api/v1/tramites/ventanilla-presencial` — radicación física en ventanilla y ticket térmico
 *   * #15-Cat `GET /api/v1/tramites/tipos` / `/tramites/tupa` — catálogo de procedimientos TUPA
 *   * #16 `GET  /api/v1/tramites/consulta-publica/:cut` — consulta pública del estado procesal
 *   * #20 `GET  /api/v1/tramites/ventanilla/cargo/:cut` — datos del cargo de recepción física para impresión
 */
export function crearRouterTramites(
  pool: Pool,
  obtenerFeriados?: ProveedorFeriados,
): Router {
  const router = Router();
  const radicacionService = new RadicacionVirtualService(pool, obtenerFeriados);
  const ventanillaService = new VentanillaPresencialService(pool, obtenerFeriados);
  const consultaService = new ConsultaPublicaService(pool);
  // Roles canónicos existentes. La sesión y el perfil activo se revalidan en BD.
  async function operadorVentanilla(req: Request) {
    const cuenta = await cuentaActual(pool, req);
    if (!cuenta.roles.some((rol: string) => rol === 'MESA_PARTES' || rol === 'SUPER_ADMIN')) {
      throw new ForbiddenError();
    }
    setUsuarioId(cuenta.id_usuario);
    setUnidadOrganicaId(cuenta.area_id);
    return cuenta;
  }

  // #14 — Radicación virtual (Mesa de Partes Virtual 24x7)
  router.post('/tramites/radicacion-virtual', async (req: Request, res: Response) => {
    const cuenta = await cuentaActual(pool, req);
    const datos = radicacionVirtualSchema.parse(req.body);
    if (datos.idPersona !== cuenta.id_persona) throw new ForbiddenError();
    setUsuarioId(cuenta.id_usuario);
    setUnidadOrganicaId(cuenta.area_id);
    const radicacion = await radicacionService.radicar(datos);
    await despacharOutboxInmediato(pool);
    res.status(201).json({
      expedienteId: radicacion.expedienteId,
      cut: radicacion.cut,
      anioFiscal: radicacion.anio,
      fechaEnvioReal: radicacion.fechaEnvioReal,
      fechaRadicacionLegal: radicacion.fechaRadicacionLegal,
      diferidoPorCorte: radicacion.fueraDeHorario,
      totalFolios: radicacion.totalFolios,
      qrSeguimientoUrl: radicacion.cargoDigital.qrContenido,
      cargoDigital: radicacion.cargoDigital,
      mensajeLegal: radicacion.mensajeLegal,
    });
  });

  // #15 — Radicación física en Ventanilla Presencial
  router.post('/tramites/ventanilla-presencial', async (req: Request, res: Response) => {
    const operador = await operadorVentanilla(req);
    const datos = ventanillaPresencialSchema.parse(req.body);
    const resultado = await ventanillaService.registrarExpedienteVentanilla({
      ...datos, idOperadorVentanilla: operador.id_usuario,
    });
    await despacharOutboxInmediato(pool);
    res.status(201).json(resultado);
  });

  // #15 en catálogo — Catálogo de tipos de trámite TUPA y trámites internos
  const handlerTiposTupa = async (_req: Request, res: Response) => {
    const query = `
      SELECT tipo_tramite_id AS id,
             tipo_tramite_id AS id_tipo_tramite,
             codigo,
             denominacion,
             descripcion,
             unidad_organica,
             plazo_dias,
             silencio_administrativo,
             base_legal,
             monto_soles,
             derecho_pago_texto,
             vigente
      FROM sigd_doc.tipo_tramite_tupa
      WHERE vigente = TRUE
      ORDER BY codigo ASC;
    `;
    const resultado = await pool.query(query);
    res.status(200).json(resultado.rows);
  };

  router.get('/tramites/tipos', handlerTiposTupa);
  router.get('/tramites/tupa', handlerTiposTupa);

  // #16 — Consulta pública por CUT
  router.get('/tramites/consulta-publica/:cut', async (req: Request, res: Response) => {
    const params = consultaPublicaParamsSchema.parse({ cut: req.params.cut });
    const consulta = await consultaService.consultarPorCut(params);
    res.status(200).json(consulta);
  });

  // #20 — Cargo de recepción física para impresión térmica
  router.get('/tramites/ventanilla/cargo/:cut', async (req: Request, res: Response) => {
    await operadorVentanilla(req);
    res.status(200).json(await consultarCargoFisico(pool, String(req.params.cut)));
  });

  return router;
}

export default crearRouterTramites;
