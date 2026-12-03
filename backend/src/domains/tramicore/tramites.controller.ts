import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { ConsultaPublicaService } from './consultaPublica.service.js';
import {
  RadicacionVirtualService,
  type ProveedorFeriados,
  type ResultadoRadicacion,
} from './radicacionVirtual.service.js';
import {
  VentanillaPresencialService,
  type ResultadoVentanilla,
} from './ventanillaPresencial.service.js';
import { TicketTermicoUtil } from './ticketTermico.util.js';
import { generarCargoPdf } from './cargoPdf.util.js';
import { consultaPublicaParamsSchema, radicacionVirtualSchema } from './tramites.schemas.js';
import { construirUrlConsulta, resolverBaseUrlPublica } from './urlPublica.util.js';
import { AppError, NotFoundError } from '../../shared/domain/errors/index.js';
import { resolverIdentidad } from '../../core/auth/auth.guard.js';

interface NotificacionCasillaInput {
  idPersona: string;
  idUsuario?: string;
  documento?: string;
  correo: string;
  cut: string;
  asunto: string;
  tipoActo: string;
  numeroDocumento: string;
  hashSha256: string;
  cuerpo: Record<string, unknown>;
}

async function registrarNotificacionCasilla(
  cliente: PoolClient,
  datos: NotificacionCasillaInput,
): Promise<'VINCULADA' | 'PENDIENTE_VINCULACION'> {
  const resultado = await cliente.query<{ usuario_id: string | null }>(
    `INSERT INTO sigd_auth.notificacion_casilla
       (usuario_id, correo_destinatario, cut, asunto, tipo_acto, numero_documento,
        cuerpo, estado, hash_sha256, cvd)
     VALUES (
       COALESCE(
         $1::uuid,
         (
           SELECT c.id_usuario
             FROM sigd_auth.cuenta_usuario c
             JOIN sigd_auth.persona p ON p.id_persona = c.id_persona
            WHERE c.id_persona = $2
              AND p.id_documento = $10
              AND lower(c.correo) = lower($3)
              AND c.activo = TRUE
            LIMIT 1
         )
       ),
       $3, $4, $5, $6, $7, $8::jsonb, 'NO_LEIDO', $9, $11
     )
     RETURNING usuario_id::text AS usuario_id`,
    [
      datos.idUsuario ?? null,
      datos.idPersona,
      datos.correo,
      datos.cut,
      datos.asunto.slice(0, 255),
      datos.tipoActo,
      datos.numeroDocumento,
      JSON.stringify(datos.cuerpo),
      datos.hashSha256,
      datos.documento ?? null,
      datos.hashSha256.slice(0, 24).toUpperCase(),
    ],
  );

  if (!resultado.rows[0]) {
    throw new AppError({
      status: 500,
      code: 'CASILLA_NOTIFICACION_NO_REGISTRADA',
      message: 'No se pudo registrar la notificación de Casilla.',
    });
  }

  return resultado.rows[0].usuario_id ? 'VINCULADA' : 'PENDIENTE_VINCULACION';
}

const ventanillaPresencialSchema = z
  .object({
    dniSolicitante: z
      .string()
      .trim()
      .regex(/^[0-9]{8}$/, 'Ingrese un DNI de exactamente 8 dígitos.'),
    datosRemitente: z
      .string()
      .trim()
      .min(3, 'El nombre del remitente debe tener al menos 3 caracteres.')
      .max(120, 'El nombre del remitente no puede superar los 120 caracteres.'),
    asunto: z
      .string()
      .trim()
      .min(5, 'El asunto debe tener al menos 5 caracteres.')
      .max(500, 'El asunto no puede superar los 500 caracteres.'),
    foliosTotales: z.coerce
      .number()
      .int('La cantidad de folios debe ser un número entero.')
      .min(1, 'La cantidad de folios debe ser al menos 1.')
      .max(5000, 'La cantidad de folios no puede superar 5000.'),
    areaDestinoId: z.string().uuid().optional(),
    tipoDocumentalId: z.string().uuid().optional(),
    codigoTramiteTupa: z
      .string()
      .trim()
      .min(1, 'El código TUPA no puede estar vacío.')
      .max(30, 'El código TUPA no puede superar los 30 caracteres.')
      .optional(),
    correoNotificacion: z
      .string()
      .trim()
      .toLowerCase()
      .email('Ingrese un correo electrónico válido.')
      .max(150, 'El correo electrónico no puede superar los 150 caracteres.'),
  })
  .strict();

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
  const ventanillaService = new VentanillaPresencialService(pool);
  const consultaService = new ConsultaPublicaService(pool);

  // #14 — Radicación virtual (Mesa de Partes Virtual 24x7)
  router.post('/tramites/radicacion-virtual', async (req: Request, res: Response) => {
    const datos = radicacionVirtualSchema.parse(req.body);
    const identidad = resolverIdentidad(req);
    const cliente = await pool.connect();
    let transaccionAbierta = false;
    let radicacion: ResultadoRadicacion | undefined;
    let estadoCasilla: 'VINCULADA' | 'PENDIENTE_VINCULACION';

    try {
      await cliente.query('BEGIN');
      transaccionAbierta = true;

      const cuenta = await cliente.query<{
        id_persona: string;
        correo: string;
      }>(
        `SELECT c.id_persona::text AS id_persona, c.correo
           FROM sigd_auth.cuenta_usuario c
          WHERE c.id_usuario = $1 AND c.activo = TRUE
          FOR SHARE`,
        [identidad.idUsuario],
      );
      const usuario = cuenta.rows[0];
      if (!usuario) {
        throw new AppError({
          status: 401,
          code: 'CUENTA_NO_ACTIVA',
          message: 'La cuenta autenticada no está activa.',
        });
      }
      if (usuario.id_persona !== datos.idPersona) {
        throw new AppError({
          status: 403,
          code: 'ADMINISTRADO_NO_AUTENTICADO',
          message: 'El administrado de la radicación no coincide con la cuenta autenticada.',
        });
      }

      const ahora = new Date();
      radicacion = await radicacionService.radicar(
        datos,
        ahora,
        cliente,
        resolverBaseUrlPublica(req),
      );
      estadoCasilla = await registrarNotificacionCasilla(cliente, {
        idUsuario: identidad.idUsuario,
        idPersona: datos.idPersona,
        correo: usuario.correo,
        cut: radicacion.cut,
        asunto: datos.asunto,
        tipoActo: 'Cargo de Recepcion Virtual',
        numeroDocumento: radicacion.cargoDigital.codigo,
        hashSha256: radicacion.cargoDigital.hashSha256,
        cuerpo: {
          cut: radicacion.cut,
          canal: 'MESA_VIRTUAL',
          tipoTramite: radicacion.tipoTramite.denominacion,
          areaResponsable: radicacion.tipoTramite.unidadOrganica,
          fechaLimite: radicacion.fechaLimite,
          folios: radicacion.totalFolios,
        },
      });

      await cliente.query('COMMIT');
      transaccionAbierta = false;
    } catch (error) {
      if (transaccionAbierta) await cliente.query('ROLLBACK');
      throw error;
    } finally {
      cliente.release();
    }

    if (!radicacion) {
      throw new AppError({
        status: 500,
        code: 'RADICACION_NO_COMPLETADA',
        message: 'No se pudo completar la radicación virtual.',
      });
    }

    res.status(201).json({
      expedienteId: radicacion.expedienteId,
      cut: radicacion.cut,
      anioFiscal: radicacion.anio,
      fechaEnvioReal: radicacion.fechaEnvioReal,
      fechaRadicacionLegal: radicacion.fechaRadicacionLegal,
      fechaLimite: radicacion.fechaLimite,
      diferidoPorCorte: radicacion.fueraDeHorario,
      totalFolios: radicacion.totalFolios,
      tipoTramite: radicacion.tipoTramite,
      areaResponsable: radicacion.tipoTramite.unidadOrganica,
      plazoDias: radicacion.tipoTramite.plazoDias,
      qrSeguimientoUrl: radicacion.cargoDigital.qrContenido,
      cargoDigital: radicacion.cargoDigital,
      mensajeLegal: radicacion.mensajeLegal,
      casilla: { estado: estadoCasilla },
    });
  });

  // #15 — Radicación física en Ventanilla Presencial
  router.post('/tramites/ventanilla-presencial', async (req: Request, res: Response) => {
    const datos = ventanillaPresencialSchema.parse(req.body);
    const cliente = await pool.connect();
    let transaccionAbierta = false;
    let resultado: ResultadoVentanilla | undefined;
    let estadoCasilla: 'VINCULADA' | 'PENDIENTE_VINCULACION';

    try {
      await cliente.query('BEGIN');
      transaccionAbierta = true;

      resultado = await ventanillaService.registrarExpedienteVentanilla(
        datos,
        cliente,
        resolverBaseUrlPublica(req),
      );
      estadoCasilla = await registrarNotificacionCasilla(cliente, {
        idPersona: resultado.solicitanteId,
        documento: datos.dniSolicitante,
        correo: datos.correoNotificacion,
        cut: resultado.cut,
        asunto: datos.asunto,
        tipoActo: 'Cargo de Recepcion Presencial',
        numeroDocumento: resultado.cargo.codigo,
        hashSha256: resultado.cargo.hashSha256,
        cuerpo: {
          cut: resultado.cut,
          canal: 'MESA_PRESENCIAL',
          tipoTramite: resultado.tipoTramite?.denominacion ?? 'Tramite General',
          areaResponsable: resultado.tipoTramite?.unidadOrganica ?? 'Mesa de Partes',
          fechaLimite: resultado.fechaLimite,
          folios: datos.foliosTotales,
        },
      });

      await cliente.query('COMMIT');
      transaccionAbierta = false;
    } catch (error) {
      if (transaccionAbierta) await cliente.query('ROLLBACK');
      throw error;
    } finally {
      cliente.release();
    }

    if (!resultado) {
      throw new AppError({
        status: 500,
        code: 'RADICACION_NO_COMPLETADA',
        message: 'No se pudo completar el registro en ventanilla.',
      });
    }

    res.status(201).json({ ...resultado, casilla: { estado: estadoCasilla } });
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
             plazo_dias AS plazo_dias_habiles,
             silencio_administrativo,
             silencio_administrativo AS calificacion,
             base_legal,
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

  // #20b — Cargo digital descargable (PDF) para ambos canales
  router.get('/tramites/cargo/:cut/pdf', async (req: Request, res: Response) => {
    const cut = String(req.params.cut).trim().toUpperCase();

    const resultado = await pool.query(
      `SELECT e.codigo_expediente AS cut,
              COALESCE(a.asunto, tr.asunto, d.asunto, 'Solicitud') AS asunto,
              COALESCE(a.canal_ingreso, 'MESA_VIRTUAL') AS canal,
              COALESCE(pn.nombre_completo, p.id_documento, 'Solicitante') AS solicitante,
              COALESCE(p.id_documento, e.dni_solicitante, '-') AS documento,
              COALESCE(tt.denominacion, 'Tramite General') AS tipo_tramite,
              COALESCE(tt.unidad_organica, 'Mesa de Partes') AS area,
              COALESCE(a.fecha_ingreso, e.fecha_radicacion) AS fecha_recepcion,
              COALESCE(e.fecha_limite, d.fecha_limite,
                       e.fecha_radicacion + INTERVAL '30 days') AS fecha_limite,
              cd.codigo AS codigo_cargo,
              cd.hash_sha256 AS cargo_hash,
              COALESCE(f.folios, 0)::int AS folios
         FROM sigd_tra.expediente e
         LEFT JOIN sigd_tra.cargo_digital cd ON cd.expediente_id = e.expediente_id
         LEFT JOIN sigd_doc.expediente d ON d.codigo_expediente = e.codigo_expediente
         LEFT JOIN sigd_doc.tipo_tramite_tupa tt ON tt.tipo_tramite_id = d.tipo_tramite_id
         LEFT JOIN sigd_tra.tramite tr ON tr.expediente_id = e.expediente_id
         LEFT JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = e.solicitante_id
         LEFT JOIN LATERAL (
           SELECT asunto, canal_ingreso, fecha_ingreso
             FROM sigd_tra.asiento_registro
            WHERE expediente_id = e.expediente_id
            ORDER BY fecha_ingreso ASC
            LIMIT 1
         ) a ON TRUE
         LEFT JOIN LATERAL (
           SELECT SUM(folio_fin - folio_inicio + 1) AS folios
             FROM sigd_tra.expediente_documento_folio
            WHERE expediente_id = e.expediente_id
         ) f ON TRUE
        WHERE e.codigo_expediente = $1
        LIMIT 1`,
      [cut],
    );

    const fila = resultado.rows[0];
    if (!fila) {
      throw new NotFoundError({ detail: `No se encontro el expediente ${cut}.` });
    }

    const fechaRecepcion = new Date(fila.fecha_recepcion);
    const fechaLimite = new Date(fila.fecha_limite);
    const hashSha256 =
      typeof fila.cargo_hash === 'string' && fila.cargo_hash.trim()
        ? fila.cargo_hash.trim()
        : crypto
            .createHash('sha256')
            .update(`${fila.cut}:${fechaRecepcion.toISOString()}:${fila.documento}`)
            .digest('hex');
    const qrUrlSeguimiento = construirUrlConsulta(resolverBaseUrlPublica(req), fila.cut);
    const canal =
      fila.canal === 'MESA_VIRTUAL' ? 'Mesa de Partes Virtual' : 'Ventanilla Presencial';

    const pdf = await generarCargoPdf({
      cut: fila.cut,
      codigoCargo: fila.codigo_cargo ?? undefined,
      asunto: fila.asunto,
      solicitante: fila.solicitante,
      documento: fila.documento,
      tipoTramite: fila.tipo_tramite,
      areaResponsable: fila.area,
      canal,
      fechaRecepcion,
      fechaLimite,
      folios: Number(fila.folios),
      hashSha256,
      qrUrlSeguimiento,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="cargo-${fila.cut}.pdf"`);
    res.status(200).send(pdf);
  });

  // #20 — Cargo de recepción física para impresión térmica
  router.get('/tramites/ventanilla/cargo/:cut', async (req: Request, res: Response) => {
    const cut = String(req.params.cut).trim().toUpperCase();

    const query = `
      SELECT e.codigo_expediente AS cut,
             COALESCE(pn.nombre_completo, p.id_documento) AS remitente,
             p.id_documento AS remitente_documento,
             a.asunto,
             COALESCE(f.folios, 0)::int AS folios,
             a.fecha_ingreso AS fecha_asiento,
             cd.codigo AS codigo_cargo,
             cd.hash_sha256 AS cargo_hash
        FROM sigd_tra.asiento_registro a
        JOIN sigd_tra.expediente e ON e.expediente_id = a.expediente_id
        LEFT JOIN sigd_tra.cargo_digital cd ON cd.expediente_id = e.expediente_id
        LEFT JOIN sigd_auth.persona p ON p.id_persona = a.remitente_id
        LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = a.remitente_id
        LEFT JOIN (
          SELECT expediente_id, SUM(folio_fin - folio_inicio + 1) AS folios
            FROM sigd_tra.expediente_documento_folio
           GROUP BY expediente_id
        ) f ON f.expediente_id = a.expediente_id
       WHERE e.codigo_expediente = $1
         AND a.canal_ingreso IN ('MESA_PRESENCIAL', 'VENTANILLA_PRESENCIAL')
       ORDER BY a.fecha_ingreso DESC
       LIMIT 1;
    `;

    const resultado = await pool.query(query, [cut]);
    const asiento = resultado.rows[0];

    if (!asiento) {
      throw new NotFoundError({
        detail: `No se encontró cargo físico registrado para el CUT ${cut}.`,
      });
    }

    const ticketImpresion = TicketTermicoUtil.generarTicketVentanilla({
      cut: asiento.cut,
      codigoCargo: asiento.codigo_cargo ?? undefined,
      timestamp: new Date(asiento.fecha_asiento),
      folios: Number(asiento.folios),
      hashSha256:
        typeof asiento.cargo_hash === 'string' && asiento.cargo_hash.trim()
          ? asiento.cargo_hash.trim()
          : crypto.createHash('sha256').update(asiento.cut).digest('hex'),
      qrUrlSeguimiento: construirUrlConsulta(resolverBaseUrlPublica(req), asiento.cut),
    });

    res.status(200).json({
      cut: asiento.cut,
      codigo: asiento.codigo_cargo ?? null,
      remitente: asiento.remitente,
      dni: asiento.remitente_documento,
      asunto: asiento.asunto,
      folios: Number(asiento.folios),
      fechaRecepcion: asiento.fecha_asiento,
      ticketTermicoTexto: ticketImpresion,
    });
  });

  return router;
}

export default crearRouterTramites;
