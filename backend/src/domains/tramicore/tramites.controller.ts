import crypto from 'node:crypto';
import { obtenerDocumentacionTramite } from './documentacionTramite.service.js';
import { Router, raw, type Request, type Response } from 'express';
import { analizarPdfBuffer } from './pdfFoliacion.js';
import type { Pool } from 'pg';
import { z } from 'zod';
import { ConsultaPublicaService } from './consultaPublica.service.js';
import { RadicacionVirtualService, type ProveedorFeriados } from './radicacionVirtual.service.js';
import { VentanillaPresencialService, identidadNaturalVentanillaSchema } from './ventanillaPresencial.service.js';
import { TicketTermicoUtil } from './ticketTermico.util.js';
import { consultaPublicaParamsSchema, radicacionVirtualSchema } from './tramites.schemas.js';
import { AppError, ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from '../../shared/domain/errors/index.js';
import { extraerTokenBearer, verificarTokenAcceso } from '../../core/auth/jwt.service.js';
import { obtenerAutorizacionCuenta } from '../../core/auth/auth.guard.js';
import { setUsuarioId } from '../../shared/request-context/request-context.js';
import { CATALOGO_TUPA_2026 } from './catalogoTupa2026.js';
import { generarOrdenPosterior, intentarOrdenPosterior } from '../tesoreria/ordenPosterior.service.js';
import { DevolucionesMesaPartesService, validarEstadoRevisionDevolucionMesa } from './devolucionesMesaPartes.service.js';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { generarUrlPresigned } from '../../core/storage/s3-storage.service.js';
import { obtenerOActualizarHabilitacion } from './computoPlazo15Dias.service.js';
import { TokenSeguimientoService } from './tokenSeguimiento.service.js';
import { RateLimiterRedis } from './rateLimiterRedis.js';
import {
  exigirAutorizacionDescargaDocumento,
  tieneCredencialDescargaPresente,
  verificarScopeOperadorPorCut,
} from './autorizacionDescarga.helper.js';
import { tieneVinculoInternoActivo } from '../identicore/identidadInstitucional.service.js';
import { obtenerDeclaracionVeracidadVigente } from './declaracionVeracidad.js';
import { resolverCamposParticularesTupa } from './futCamposProcedimiento.js';
import { obtenerClasificacionProcedimiento } from './clasificacionCatalogoTupa.js';
import {
  descargarBytesFutPersistido,
  enviarCorreoFutExpediente,
  obtenerFutYEnviosPorExpedienteOCut,
} from './futAutomatico.service.js';
import {
  descargarBytesCargoRecepcionPersistido,
  enviarCorreoCargoRecepcion,
  obtenerCargoRecepcionPorExpedienteOCut,
} from './cargoRecepcion.service.js';
import {
  actualizarRecursoAlquilable,
  listarInventarioOperativo,
  listarKardexInventario,
  listarRecursosAlquilablesYCalendario,
  obtenerDisponibilidadAutorizada,
  registrarContratoAlquiler,
  registrarDecisionDisponibilidad,
  registrarEventoEntregaODevolucion,
  registrarMovimientoInventario,
  registrarVerificacionHorariosAcademicosSec,
  responderOfertaParcialCiudadano,
} from './disponibilidad.service.js';

export const ventanillaPresencialSchema = z.object({
  ...identidadNaturalVentanillaSchema.shape,
  asunto: z.string().min(5).max(500),
  foliosTotales: z.coerce.number().int().positive(),
  areaDestinoId: z.string().uuid().optional(),
  tipoDocumentalId: z.string().uuid().optional(),
  idTipoTramiteTupa: radicacionVirtualSchema.innerType().shape.idTipoTramiteTupa.optional(),
  documentos: z.array(radicacionVirtualSchema.innerType().shape.documentos.element).optional(),
}).strict();

export function exigirClaimsAutenticado(authorization: string | undefined): { idUsuario: string; contextoId?: string; sesionId?: string | null; tokenVersion?: number | null } {
  const token = extraerTokenBearer(authorization);
  if (!token) throw new UnauthorizedError({ detail: 'Debe iniciar sesión para operar.' });
  const identidad = verificarTokenAcceso(token);
  const idUsuario = z.string().uuid().safeParse(identidad.sub);
  if (!idUsuario.success) throw new UnauthorizedError({ detail: 'Identidad inválida.' });
  return { idUsuario: idUsuario.data, contextoId: identidad.ctx, sesionId: identidad.sid ?? null, tokenVersion: identidad.tv ?? null };
}

export function exigirIdUsuarioAutenticado(authorization: string | undefined): string {
  const token = extraerTokenBearer(authorization);
  if (!token) {
    throw new UnauthorizedError({ detail: 'Debe iniciar sesión para radicar una solicitud virtual.' });
  }
  const identidad = verificarTokenAcceso(token);
  const idUsuario = z.string().uuid().safeParse(identidad.sub);
  if (!idUsuario.success) {
    throw new UnauthorizedError({ detail: 'La sesión no contiene una identidad de usuario válida.' });
  }
  return idUsuario.data;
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
const ESTADOS_EXPEDIENTE_DESFAVORABLES = new Set([
  'RECHAZADO',
  'DENEGADO',
  'IMPROCEDENTE',
  'INADMISIBLE',
  'DESAPROBADO',
  'INFUNDADO',
  'ANULADO',
  'ABANDONO',
  'DESISTIDO',
  'CANCELADO',
]);

const ESTADOS_DECISION_FAVORABLE = new Set([
  'APROBADO',
  'PROCEDENTE',
  'CONCEDIDO',
  'OTORGADO',
  'FUNDADO',
  'FAVORABLE',
]);

const ESTADOS_EXPEDIENTE_CIERRE_NEUTRO = new Set([
  'ARCHIVADO',
  'CERRADO',
  'FINALIZADO',
  'ATENDIDO',
  'RESUELTO',
  'CONCLUIDO',
  'ENTREGADO',
  'NOTIFICADO_FINAL',
]);

/**
 * Clasifica el expediente en la bandeja ciudadana utilizando únicamente la decisión
 * documentada o el estado procesal concluyente. La sola existencia de una resolución
 * firmada NO determina FAVORABLE (puede ser improcedente, denegada o rechazada).
 * Cuando el expediente cerró en estado neutro sin decisión estructurada documentada,
 * devuelve SIN_CONFIRMAR.
 */
export function clasificarBandejaExpediente(
  estadoRaw: unknown,
  decisionDocumentadaRaw?: unknown,
): {
  categoriaBandeja: 'EN_PROCESO' | 'FINALIZADO';
  resultadoTipo: 'FAVORABLE' | 'DESFAVORABLE' | 'SIN_CONFIRMAR' | 'EN_TRAMITE';
} {
  const estado = String(estadoRaw ?? '').trim().toUpperCase();
  const decision = typeof decisionDocumentadaRaw === 'string'
    ? decisionDocumentadaRaw.trim().toUpperCase()
    : '';

  if (ESTADOS_EXPEDIENTE_DESFAVORABLES.has(estado) || ESTADOS_EXPEDIENTE_DESFAVORABLES.has(decision)) {
    return { categoriaBandeja: 'FINALIZADO', resultadoTipo: 'DESFAVORABLE' };
  }
  if (ESTADOS_DECISION_FAVORABLE.has(estado) || ESTADOS_DECISION_FAVORABLE.has(decision)) {
    return { categoriaBandeja: 'FINALIZADO', resultadoTipo: 'FAVORABLE' };
  }
  if (ESTADOS_EXPEDIENTE_CIERRE_NEUTRO.has(estado)) {
    return {
      categoriaBandeja: 'FINALIZADO',
      resultadoTipo: 'SIN_CONFIRMAR',
    };
  }
  return { categoriaBandeja: 'EN_PROCESO', resultadoTipo: 'EN_TRAMITE' };
}

const ROLES_OPERATIVOS_ADMINISTRATIVOS = new Set([
  'ADMINISTRADOR',
  'SUPER_ADMIN',
  'DIRECTOR',
  'JEFE_UNIDAD_ACADEMICA',
  'COORDINADOR_AREA',
  'SECRETARIO',
  'MESA_PARTES',
  'TESORERO',
  'CAJERO',
  'SUPERVISOR_TESORERIA',
  'APROBADOR_DEVOLUCIONES',
  'GESTOR_APOYO_AREA',
  'RECEPTOR_AREA',
]);

async function autorizarPorTitularidadYContexto(
  pool: Pool,
  authorization: string | undefined,
  idUsuario: string,
  autorizacionSinCtx: Awaited<ReturnType<typeof obtenerAutorizacionCuenta>>,
): Promise<boolean> {
  const { contextoId, sesionId, tokenVersion } = exigirClaimsAutenticado(authorization);
  const autorizacion = contextoId
    ? await obtenerAutorizacionCuenta(pool, idUsuario, contextoId, sesionId, tokenVersion)
    : autorizacionSinCtx;

  if (!autorizacion) return false;
  if (contextoId && autorizacion.contextoRevocado) {
    throw new AppError({
      status: 403,
      code: 'CONTEXT_REVOKED',
      message: 'El contexto activo ha sido revocado o no se encuentra vigente.',
    });
  }
  if (contextoId === idUsuario || autorizacion.roles.includes('PERSONAL')) {
    return true;
  }
  if (autorizacion.roles.some((r) => ['CIUDADANO', 'ESTUDIANTE', 'DOCENTE', 'EXTERNO_PORTAL'].includes(r))) {
    return true;
  }
  if (await tieneVinculoInternoActivo(pool, idUsuario)) {
    return true;
  }
  if (autorizacion.roles.some((r) => ROLES_OPERATIVOS_ADMINISTRATIVOS.has(r))) {
    return false;
  }
  return (!autorizacion.requiereSeleccionContexto || autorizacion.identidadIncompleta === true) && autorizacion.roles.length === 0;
}

export function crearRouterTramites(
  pool: Pool,
  obtenerFeriados?: ProveedorFeriados,
): Router {
  const router = Router();
  const radicacionService = new RadicacionVirtualService(pool, obtenerFeriados);
  const ventanillaService = new VentanillaPresencialService(pool);
  const consultaService = new ConsultaPublicaService(pool);
  const devolucionesMesaPartes = new DevolucionesMesaPartesService(pool);
  const tokenSeguimientoService = new TokenSeguimientoService(pool);
  const rateLimiterRedis = new RateLimiterRedis(undefined, {
    maxPorIp: process.env.NODE_ENV === 'production' ? 60 : 200,
    maxPorCut: process.env.NODE_ENV === 'production' ? 120 : 300,
  });

  // El token identifica la cuenta; el rol puede haber caducado o sido revocado
  // desde su emisión. Reutilizar el RBAC vigente antes de acceder al servicio.
  async function exigirOperadorVentanilla(req: Request): Promise<void> {
    const { idUsuario, contextoId, sesionId, tokenVersion } = exigirClaimsAutenticado(req.get('authorization'));
    const autorizacion = await obtenerAutorizacionCuenta(pool, idUsuario, contextoId, sesionId, tokenVersion);
    if (!autorizacion) {
      throw new ForbiddenError({ detail: 'Cuenta institucional inactiva o no autorizada.' });
    }
    if (contextoId && autorizacion.contextoRevocado) {
      throw new AppError({
        status: 403,
        code: 'CONTEXT_REVOKED',
        message: 'El contexto activo ha sido revocado o no se encuentra vigente. Debe seleccionar un contexto vigente.',
      });
    }
    if (!autorizacion.roles.some((rol) => rol === 'MESA_PARTES' || rol === 'ADMINISTRADOR')) {
      throw new ForbiddenError({ detail: 'La operación presencial requiere el rol MESA_PARTES o ADMINISTRADOR vigente.' });
    }
  }

  async function exigirEvaluadorDevoluciones(req: Request): Promise<string> {
    const { idUsuario, contextoId, sesionId, tokenVersion } = exigirClaimsAutenticado(req.get('authorization'));
    const autorizacion = await obtenerAutorizacionCuenta(pool, idUsuario, contextoId, sesionId, tokenVersion);
    if (!autorizacion) {
      throw new ForbiddenError({ detail: 'Cuenta institucional inactiva o no autorizada.' });
    }
    if (contextoId && autorizacion.contextoRevocado) {
      throw new AppError({
        status: 403,
        code: 'CONTEXT_REVOKED',
        message: 'El contexto activo ha sido revocado o no se encuentra vigente. Debe seleccionar un contexto vigente.',
      });
    }
    const puede = autorizacion.roles.includes('MESA_PARTES') && autorizacion.permisos.some(p =>
      p.codigo === 'TRAMICORE_DEVOLUCION_EVALUAR' && p.ambito === 'GLOBAL' && p.areaId === null);
    if (!puede) throw new ForbiddenError({ detail: 'La evaluación de devoluciones requiere autorización vigente de Mesa de Partes.' });
    setUsuarioId(idUsuario);
    return idUsuario;
  }

  router.get('/tramites/devoluciones',async(req:Request,res:Response)=>{
    await exigirEvaluadorDevoluciones(req);
    res.setHeader('Cache-Control','no-store');
    res.status(200).json(await devolucionesMesaPartes.listar());
  });
  router.post('/tramites/devoluciones/:id/revision',async(req:Request,res:Response)=>{
    const actor=await exigirEvaluadorDevoluciones(req);
    const id=z.string().uuid().parse(req.params.id);
    const body=z.object({estado:z.string(),motivo:z.string().trim().min(10).max(2000)}).strict().parse(req.body);
    if(!validarEstadoRevisionDevolucionMesa(body.estado))throw new ValidationError({invalidParams:[{name:'estado',reason:'Estado no permitido en la revisión de Mesa de Partes.'}]});
    res.status(200).json(await devolucionesMesaPartes.revisar(actor,id,body.estado,body.motivo));
  });
  router.get('/tramites/devoluciones/:id/documentos/:documentoId',async(req:Request,res:Response)=>{
    await exigirEvaluadorDevoluciones(req);
    const id=z.string().uuid().parse(req.params.id),documentoId=z.string().uuid().parse(req.params.documentoId);
    const doc=(await pool.query(`SELECT td.bucket,td.clave,td.nombre FROM sigd_tes.documento td
      WHERE td.id=$1 AND EXISTS(SELECT 1 FROM sigd_tes.devolucion d JOIN sigd_tes.pago p ON p.id=d.pago_id
        WHERE d.id=$2 AND (d.documento_id=td.id OR p.documento_id=td.id OR EXISTS(SELECT 1 FROM sigd_tes.devolucion_documento_folio df WHERE df.devolucion_id=d.id AND df.documento_id=td.id)))`,[documentoId,id])).rows[0];
    if(!doc)throw new NotFoundError({detail:'No se encontró el documento asociado a esta solicitud.'});
    res.setHeader('Cache-Control','no-store');
    res.status(200).json({url:generarUrlPresigned(doc.clave,{...obtenerConfiguracionS3(),bucket:doc.bucket},{metodo:'GET',expiraSegundos:60}),nombre:doc.nombre});
  });

  // #14 — Radicación virtual (Mesa de Partes Virtual 24x7)
  router.post('/tramites/radicacion-virtual', async (req: Request, res: Response) => {
    const idUsuario = exigirIdUsuarioAutenticado(req.get('authorization'));
    setUsuarioId(idUsuario);
    const datos = radicacionVirtualSchema.parse(req.body);
    const radicacion = await radicacionService.radicar(datos, idUsuario);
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
      tesoreria: radicacion.tesoreria ?? (await intentarOrdenPosterior(pool, radicacion.expedienteId, { usuario: idUsuario })),
      numeroExpediente: radicacion.numeroExpediente ?? radicacion.cut,
      ...(radicacion.categoriaProcedimiento ? { categoriaProcedimiento: radicacion.categoriaProcedimiento } : {}),
      ...(radicacion.areaDestinatariaNombre ? { areaDestinatariaNombre: radicacion.areaDestinatariaNombre } : {}),
      ...(radicacion.areaActualNombre ? { areaActualNombre: radicacion.areaActualNombre } : {}),
      ...(radicacion.etapaActual ? { etapaActual: radicacion.etapaActual } : {}),
      ...(radicacion.estadoExpediente ? { estadoExpediente: radicacion.estadoExpediente } : {}),
      ...(radicacion.proximaAccion ? { proximaAccion: radicacion.proximaAccion } : {}),
      esUsuarioExterno: false,
      ...(radicacion.recursoSolicitado ? { recursoSolicitado: radicacion.recursoSolicitado } : {}),
      ...(radicacion.fechaSolicitada ? { fechaSolicitada: radicacion.fechaSolicitada } : {}),
      ...(radicacion.horarioSolicitado ? { horarioSolicitado: radicacion.horarioSolicitado } : {}),
      ...(radicacion.fut ? { fut: radicacion.fut } : {}),
      ...(radicacion.notificacionCorreo ? { notificacionCorreo: radicacion.notificacionCorreo } : {}),
    });
  });

  // FASE 2 — Declaración de veracidad vigente y campos dinámicos del FUT automático
  router.get('/tramites/declaracion-veracidad', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(obtenerDeclaracionVeracidadVigente());
  });

  router.get('/tramites/procedimientos/:id/campos-fut', async (req: Request, res: Response) => {
    const id = z.string().uuid().parse(req.params.id);
    const fila = await pool.query<{
      codigo: string;
      denominacion: string;
      tupa_fuente: Record<string, unknown> | null;
    }>(
      `SELECT codigo, denominacion, tupa_fuente
         FROM sigd_doc.tipo_tramite_tupa
        WHERE tipo_tramite_id = $1::uuid AND vigente = TRUE
        LIMIT 1`,
      [id],
    );
    if (!fila.rows[0]) {
      throw new NotFoundError({ detail: 'No se encontró el procedimiento TUPA solicitado.' });
    }
    const t = fila.rows[0];
    const rubro = t.tupa_fuente && typeof t.tupa_fuente.rubro === 'string' ? t.tupa_fuente.rubro : null;
    const def = resolverCamposParticularesTupa(t.codigo, t.denominacion, rubro ?? undefined);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      procedimientoId: id,
      codigo: def.codigo,
      denominacion: def.nombre,
      rubro: def.rubro,
      campos: def.camposParticulares,
    });
  });

  async function resolverFutAutorizado(req: Request, rawId: string) {
    if (!tieneCredencialDescargaPresente(req)) {
      throw new ForbiddenError({
        message: 'Se requiere iniciar sesión o presentar el token de seguimiento para acceder al FUT.',
      });
    }
    const registro = await obtenerFutYEnviosPorExpedienteOCut(pool, rawId);
    if (!registro) {
      const cutCand = /^EXP-\d{4}-\d{6}$/i.test(rawId) ? rawId.toUpperCase() : '';
      const expCand = z.string().uuid().safeParse(rawId).success ? rawId : undefined;
      await exigirAutorizacionDescargaDocumento(req, pool, cutCand, expCand);
      throw new NotFoundError({ detail: 'No se encontró el FUT automático generado para este expediente.' });
    }
    const auth = await exigirAutorizacionDescargaDocumento(req, pool, registro.fut.cut, registro.fut.expedienteId);
    return { registro, auth };
  }

  router.get('/tramites/expedientes/:id/fut', async (req: Request, res: Response) => {
    const rawId = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id).trim();
    const { registro } = await resolverFutAutorizado(req, rawId);
    res.setHeader('Cache-Control', 'no-store');
    res.json(registro);
  });

  router.get('/tramites/expedientes/:id/fut/pdf', async (req: Request, res: Response) => {
    const rawId = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id).trim();
    const { registro } = await resolverFutAutorizado(req, rawId);
    const pdf = await descargarBytesFutPersistido(pool, registro.fut.expedienteId);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${pdf.nombreArchivo}"`);
    res.setHeader('X-SIGD-FUT-SHA256', pdf.sha256Pdf);
    res.setHeader('Content-Length', pdf.bytes.length);
    res.end(pdf.bytes);
  });

  router.post('/tramites/expedientes/:id/fut/reenviar-correo', async (req: Request, res: Response) => {
    const rawId = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id).trim();
    const { registro, auth } = await resolverFutAutorizado(req, rawId);
    const envio = await enviarCorreoFutExpediente(pool, {
      expedienteId: registro.fut.expedienteId,
      solicitadoPorUsuarioId: auth.usuarioId ?? null,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(envio);
  });

  // FASE 2 — Cargo de Recepción formal independiente (consulta, PDF y reintento de correo)
  async function resolverCargoAutorizado(req: Request, rawId: string) {
    if (!tieneCredencialDescargaPresente(req)) {
      throw new ForbiddenError({
        message: 'Se requiere iniciar sesión o presentar el token de seguimiento para acceder al Cargo de Recepción.',
      });
    }
    const registro = await obtenerCargoRecepcionPorExpedienteOCut(pool, rawId);
    if (!registro) {
      const cutCand = /^EXP-\d{4}-\d{6}$/i.test(rawId) ? rawId.toUpperCase() : '';
      const expCand = z.string().uuid().safeParse(rawId).success ? rawId : undefined;
      await exigirAutorizacionDescargaDocumento(req, pool, cutCand, expCand);
      throw new NotFoundError({ detail: 'Este expediente aún no cuenta con un Cargo de Recepción formal de Mesa de Partes.' });
    }
    const auth = await exigirAutorizacionDescargaDocumento(req, pool, registro.cargo.cut, registro.cargo.expedienteId);
    return { registro, auth };
  }

  router.get('/tramites/expedientes/:id/cargo-recepcion', async (req: Request, res: Response) => {
    const rawId = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id).trim();
    const { registro } = await resolverCargoAutorizado(req, rawId);
    res.setHeader('Cache-Control', 'no-store');
    res.json(registro);
  });

  router.get('/tramites/expedientes/:id/cargo-recepcion/pdf', async (req: Request, res: Response) => {
    const rawId = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id).trim();
    const { registro } = await resolverCargoAutorizado(req, rawId);
    const pdf = await descargarBytesCargoRecepcionPersistido(pool, registro.cargo.expedienteId);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${pdf.nombreArchivo}"`);
    res.setHeader('X-SIGD-CARGO-SHA256', pdf.sha256Pdf);
    res.setHeader('Content-Length', pdf.bytes.length);
    res.end(pdf.bytes);
  });

  router.post('/tramites/expedientes/:id/cargo-recepcion/reenviar-correo', async (req: Request, res: Response) => {
    const rawId = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id).trim();
    const { registro, auth } = await resolverCargoAutorizado(req, rawId);
    const envio = await enviarCorreoCargoRecepcion(pool, {
      expedienteId: registro.cargo.expedienteId,
      solicitadoPorUsuarioId: auth.usuarioId ?? null,
      esReintentoAutorizado: true,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(envio ?? { enviado: false, estado: 'NO_CONFIGURADO', mensaje: 'El expediente no registra correo electrónico de solicitante.' });
  });

  async function resolverYEnviarOrdenPagoPdf(
    req: Request,
    res: Response,
    modo: 'EXPEDIENTE' | 'ORDEN',
    rawId: string,
  ): Promise<void> {
    if (!tieneCredencialDescargaPresente(req)) {
      throw new ForbiddenError({
        message: 'Se requiere el token seguro de seguimiento, la sesión de radicación o una cuenta autorizada para acceder a este documento privado.',
      });
    }

    const condicionSql =
      modo === 'EXPEDIENTE'
        ? '(a.expediente_id = $1::uuid OR o.clave_solicitud = $1::uuid)'
        : 'o.id = $1::uuid';

    const orden = (await pool.query(
      `SELECT o.*, persona.id_documento documento_solicitante,
              COALESCE(pn.nombre_completo, pj.razon_social) nombre_solicitante,
              t.codigo procedimiento_codigo, t.denominacion procedimiento_nombre,
              COALESCE(e.codigo_expediente, te.codigo_expediente) cut,
              COALESCE(e.expediente_id, te.expediente_id) expediente_id,
              COALESCE(te.solicitante_id, e.solicitante_id) exp_solicitante_id,
              h.fecha_vencimiento_pago
       FROM sigd_tes.orden_pago o
       LEFT JOIN sigd_tes.aplicacion_pago a ON a.orden_id = o.id
       LEFT JOIN sigd_auth.persona persona ON persona.id_persona = o.persona_id
       LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = o.persona_id
       LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = o.persona_id
       LEFT JOIN sigd_doc.expediente e ON (e.expediente_id = a.expediente_id OR e.expediente_id = o.clave_solicitud)
       LEFT JOIN sigd_tra.expediente te ON (te.expediente_id = a.expediente_id OR te.expediente_id = o.clave_solicitud)
       LEFT JOIN sigd_tra.expediente_habilitacion h ON h.expediente_id = COALESCE(e.expediente_id, te.expediente_id)
       JOIN sigd_doc.tipo_tramite_tupa t ON t.tipo_tramite_id = o.tipo_tramite_id
       WHERE ${condicionSql}
       ORDER BY o.creado_en DESC, o.id DESC
       LIMIT 1`,
      [rawId],
    )).rows[0];

    if (!orden) {
      await exigirAutorizacionDescargaDocumento(
        req,
        pool,
        '',
        modo === 'EXPEDIENTE' ? rawId : undefined,
        modo === 'ORDEN' ? { ordenId: rawId } : undefined,
      );
      throw new NotFoundError({
        detail:
          modo === 'EXPEDIENTE'
            ? 'No se encontró la orden de pago para este expediente.'
            : 'No se encontró la orden de pago solicitada.',
      });
    }

    if (orden.exp_solicitante_id && orden.persona_id && orden.exp_solicitante_id !== orden.persona_id) {
      throw new ForbiddenError({ detail: 'La orden de pago no corresponde al solicitante del expediente.' });
    }

    await exigirAutorizacionDescargaDocumento(
      req,
      pool,
      orden.cut ?? '',
      orden.expediente_id ?? (modo === 'EXPEDIENTE' ? rawId : undefined),
      {
        ordenId: orden.id,
        ordenPersonaId: orden.persona_id,
        ordenCiudadanoId: orden.ciudadano_id,
        sesionPublicaHash: orden.sesion_publica_hash,
      },
    );

    const { generarBytesOrdenPagoPdf, normalizarCodigoOrdenPag } = await import('../tesoreria/ordenPagoPdf.service.js');
    const nombrePdf = `${normalizarCodigoOrdenPag(orden.codigo, orden.cut)}.pdf`;
    const bytesUint8 = await generarBytesOrdenPagoPdf({
      ordenId: orden.id,
      codigoOrden: orden.codigo,
      cut: orden.cut ?? 'EXP-PENDIENTE',
      concepto: orden.concepto,
      procedimiento: `${orden.procedimiento_codigo} · ${orden.procedimiento_nombre}`,
      solicitanteNombre: orden.nombre_solicitante ?? 'Ciudadano Administrado',
      solicitanteDocumento: orden.documento_solicitante ?? '',
      importe: String(orden.importe),
      moneda: orden.moneda ?? 'PEN',
      fechaEmision: orden.creado_en,
      fechaVencimiento:
        orden.fecha_vencimiento_pago ?? new Date(new Date(orden.creado_en).getTime() + 15 * 24 * 3600 * 1000),
      estado: 'PENDIENTE',
    });

    const bytes = Buffer.from(bytesUint8);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${nombrePdf}"`);
    res.setHeader('Content-Length', bytes.length);
    res.end(bytes);
  }

  router.get('/tramites/:expedienteId/orden-pago/pdf', async (req: Request, res: Response) => {
    const expedienteId = z.string().uuid().parse(req.params.expedienteId);
    await resolverYEnviarOrdenPagoPdf(req, res, 'EXPEDIENTE', expedienteId);
  });

  router.get('/tramites/ordenes/:id/pdf', async (req: Request, res: Response) => {
    const id = z.string().uuid().parse(req.params.id);
    await resolverYEnviarOrdenPagoPdf(req, res, 'ORDEN', id);
  });

  router.post('/tramites/:expedienteId/orden-pago', async(req,res)=>{
    const usuario=exigirIdUsuarioAutenticado(req.get('authorization'));
    setUsuarioId(usuario);
    const id=z.string().uuid().parse(req.params.expedienteId);
    const datos=z.object({cantidad:z.number().int().min(1).max(10000).optional()}).strict().parse(req.body);
    res.json(await generarOrdenPosterior(pool,id,{usuario},datos.cantidad));
  });

  // #15 — Radicación física en Ventanilla Presencial
  router.post('/tramites/ventanilla-presencial', async (req: Request, res: Response) => {
    await exigirOperadorVentanilla(req);

    const datos = ventanillaPresencialSchema.parse(req.body);
    const resultado = await ventanillaService.registrarExpedienteVentanilla(datos);
    res.status(201).json(resultado);
  });

  // #15 en catálogo — Catálogo de tipos de trámite TUPA y trámites internos
  const handlerTiposTupa = async (_req: Request, res: Response) => {
    const query = `
      SELECT t.tipo_tramite_id AS id,
             t.tipo_tramite_id AS id_tipo_tramite,
             t.codigo,
             t.codigo AS "codigoInterno",
             'SUZ26-' || LPAD(ROW_NUMBER() OVER (ORDER BY t.codigo ASC)::text, 3, '0') AS "codigoVisible",
             LPAD(ROW_NUMBER() OVER (ORDER BY t.codigo ASC)::text, 3, '0') AS "numeroVisible",
             COALESCE(NULLIF(t.tupa_fuente->>'costoFuente', ''), 'Gratuito') AS "costoFuente",
             t.denominacion,
             t.descripcion,
             t.unidad_organica,
             t.plazo_dias,
             t.plazo_dias AS plazo_dias_habiles,
             t.silencio_administrativo,
             t.silencio_administrativo AS calificacion,
             t.base_legal,
             t.vigente,
             COALESCE(
               (SELECT json_agg(json_build_object(
                 'tipo_documental_id', td.tipo_documental_id,
                 'codigo', td.codigo,
                 'nombre', td.nombre,
                 'obligatorio', r.obligatorio
               ) ORDER BY td.codigo)
                FROM sigd_doc.requisito r
                JOIN sigd_doc.tipo_documento_requisito tdr ON tdr.requisito_id = r.requisito_id
                JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = tdr.tipo_documental_id
               WHERE r.tipo_tramite_id = t.tipo_tramite_id AND td.vigente = TRUE
               ), '[]'::json
             ) AS tipos_documentales
        FROM sigd_doc.tipo_tramite_tupa t
       WHERE t.vigente = TRUE
       ORDER BY t.codigo ASC;
    `;
    const resultado = await pool.query(query);
    const enriquecidos = resultado.rows.map((row: Record<string, unknown>) => {
      const codInterno = String(row.codigoInterno ?? row.codigo ?? '').toUpperCase();
      const clasif = obtenerClasificacionProcedimiento(codInterno);
      if (!clasif) return row;
      const plazoBd = typeof row.plazo_dias === 'number' && Number.isFinite(row.plazo_dias)
        ? `${row.plazo_dias} ${row.plazo_dias === 1 ? 'día hábil' : 'días hábiles'}`
        : null;
      return {
        ...row,
        categoriaVisible: clasif.categoriaVisible,
        familiaFuncional: clasif.familiaFuncional,
        modalidadAtencion: clasif.modalidadAtencion,
        requiereDisponibilidad: clasif.requiereDisponibilidad,
        unidadResponsable: clasif.areaResponsableVisible,
        tarifaVisible: clasif.tarifaVisible,
        tarifaFija: clasif.tarifaFija,
        esTarifaVariable: clasif.esTarifaVariable,
        unidadCobro: clasif.unidadCobro,
        plazoVisible:
          plazoBd ??
          (clasif.plazoVisible && clasif.plazoVisible !== 'Por confirmar'
            ? clasif.plazoVisible
            : clasif.requiereDisponibilidad
              ? 'Según disponibilidad en área'
              : 'Hasta 30 días hábiles (LPAG Art. 39)'),
        asuntoSugerido: clasif.asuntoSugerido,
      };
    });
    res.status(200).json(enriquecidos);
  };

  router.get('/tramites/tipos', handlerTiposTupa);
  // Catálogo de consulta completo: incluye servicios/bienes que no son
  // automáticamente expedientes radicables. Las tarifas se muestran como
  // transcripción fuente y no habilitan órdenes M10 por sí solas.
  // Fuente única de verdad: PostgreSQL (sigd_doc.tipo_tramite_tupa)
  router.get('/tramites/catalogo-tupa-2026', async (_req: Request, res: Response, next) => {
    try {
      res.setHeader('Cache-Control', 'public, max-age=300');
      if (!pool || typeof pool.query !== 'function') {
        res.status(200).json(CATALOGO_TUPA_2026);
        return;
      }
      const query = `
        SELECT 
          t.codigo AS "codigoInterno",
          'SUZ26-' || LPAD(ROW_NUMBER() OVER (ORDER BY t.codigo ASC)::text, 3, '0') AS "codigoVisible",
          LPAD(ROW_NUMBER() OVER (ORDER BY t.codigo ASC)::text, 3, '0') AS "numeroVisible",
          COALESCE(t.tupa_fuente->'referenciasInternas', jsonb_build_array(t.codigo)) AS "referenciasInternas",
          COALESCE(NULLIF(t.tupa_fuente->>'nombre', ''), t.denominacion) AS "nombre",
          COALESCE(NULLIF(t.tupa_fuente->>'rubro', ''), 'Trámites y Servicios Institucionales') AS "rubro",
          COALESCE((t.tupa_fuente->>'paginaFuente')::int, 1) AS "paginaFuente",
          COALESCE(NULLIF(t.tupa_fuente->>'costoFuente', ''), 'Gratuito') AS "costoFuente",
          COALESCE(t.tupa_fuente->'detallesTarifa', '[]'::jsonb) AS "detallesTarifa"
        FROM sigd_doc.tipo_tramite_tupa t
        WHERE t.vigente = TRUE
        ORDER BY t.codigo ASC;
      `;
      const resultado = await pool.query(query);
      res.status(200).json(resultado.rows);
    } catch (error) {
      next(error);
    }
  });
  // Helper interno: resuelve usuario autenticado + roles vigentes desde BD
  const resolverActorAutenticado = async (req: Request): Promise<{ idUsuario: string; roles: string[] }> => {
    const claims = exigirClaimsAutenticado(req.get('authorization'));
    const authz = await obtenerAutorizacionCuenta(
      pool,
      claims.idUsuario,
      claims.contextoId ?? null,
      claims.sesionId ?? null,
      claims.tokenVersion ?? null,
    );
    if (!authz) throw new UnauthorizedError({ detail: 'Sesión inválida o revocada.' });
    setUsuarioId(claims.idUsuario);
    return { idUsuario: claims.idUsuario, roles: authz.roles ?? [] };
  };

  router.get('/tramites/expedientes/:id/disponibilidad', async (req: Request, res: Response, next) => {
    try {
      const expedienteId = z.string().uuid().parse(req.params.id);
      const authHeader = req.get('authorization');
      if (authHeader) {
        const actor = await resolverActorAutenticado(req);
        const data = await obtenerDisponibilidadAutorizada(pool, expedienteId, {
          idUsuario: actor.idUsuario,
          roles: actor.roles,
        });
        res.status(200).json(data);
        return;
      }

      // Acceso ciudadano sin login únicamente mediante sesión pública válida o token de seguimiento
      const rawSesion = (req.get('x-public-session') ?? (typeof req.query.sesionToken === 'string' ? req.query.sesionToken : '')).trim();
      const rawTracking = (req.get('x-tracking-token') ?? (typeof req.query.token === 'string' ? req.query.token : '')).trim();
      let tokenSeguimientoValido = false;
      if (rawTracking) {
        const expCutRes = await pool.query<{ codigo_expediente: string }>(
          'SELECT codigo_expediente FROM sigd_doc.expediente WHERE expediente_id = $1::uuid LIMIT 1',
          [expedienteId],
        );
        const cut = expCutRes.rows[0]?.codigo_expediente;
        if (cut) {
          const validacion = await tokenSeguimientoService.validarToken(pool, cut, rawTracking);
          tokenSeguimientoValido = validacion.valido;
        }
      }
      const sesionHash = rawSesion ? crypto.createHash('sha256').update(rawSesion).digest('hex') : null;
      const data = await obtenerDisponibilidadAutorizada(pool, expedienteId, {
        sesionHash,
        tokenSeguimientoValido,
      });
      res.status(200).json(data);
    } catch (error) {
      next(error);
    }
  });

  router.post('/tramites/expedientes/:id/disponibilidad', async (req: Request, res: Response, next) => {
    try {
      const expedienteId = z.string().uuid().parse(req.params.id);
      const actor = await resolverActorAutenticado(req);
      const body = z.object({
        estado: z.enum(['DISPONIBLE', 'NO_DISPONIBLE', 'PARCIAL']),
        cantidadConfirmada: z.coerce.number().positive().max(10000).optional(),
        pesoConfirmadoKg: z.coerce.number().positive().max(50000).optional(),
        varianteCodigo: z.string().trim().max(120).optional(),
        precioUnitario: z.coerce.number().min(0).max(100000).optional(),
        stockActual: z.coerce.number().min(0).max(100000).optional(),
        motivoRechazo: z.string().trim().max(500).optional(),
        condicionesOferta: z.string().trim().max(1000).optional(),
        recursoId: z.string().uuid().optional(),
        recursoCodigo: z.string().trim().max(80).optional(),
        fechaReservada: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        horaInicio: z.string().regex(/^\d{1,2}:\d{2}(:\d{2})?$/).optional(),
        horaFin: z.string().regex(/^\d{1,2}:\d{2}(:\d{2})?$/).optional(),
        duracionCantidad: z.coerce.number().positive().max(1000).optional(),
        cantidadEquipos: z.coerce.number().int().positive().max(200).optional(),
        usarInventario: z.boolean().optional(),
      }).strict().parse(req.body);

      const resultado = await registrarDecisionDisponibilidad(pool, expedienteId, actor, body);
      res.status(200).json(resultado);
    } catch (error) {
      next(error);
    }
  });

  // Aceptación o rechazo ciudadano de disponibilidad parcial (Consulta Pública con token o Mis Expedientes con JWT)
  router.post('/tramites/expedientes/:id/disponibilidad/respuesta-parcial', async (req: Request, res: Response, next) => {
    try {
      const expedienteId = z.string().uuid().parse(req.params.id);
      const body = z.object({
        decision: z.enum(['ACEPTAR', 'RECHAZAR']),
        observacion: z.string().trim().max(600).optional(),
        tokenSeguimiento: z.string().trim().max(200).optional(),
        sesionToken: z.string().trim().max(200).optional(),
      }).strict().parse(req.body);

      const authHeader = req.get('authorization');
      if (authHeader) {
        const actor = await resolverActorAutenticado(req);
        const resp = await responderOfertaParcialCiudadano(
          pool,
          expedienteId,
          { idUsuario: actor.idUsuario, canal: 'MIS_EXPEDIENTES' },
          { decision: body.decision, observacion: body.observacion },
        );
        res.status(200).json(resp);
        return;
      }

      const rawTracking = (body.tokenSeguimiento ?? req.get('x-tracking-token') ?? '').trim();
      const rawSesion = (body.sesionToken ?? req.get('x-public-session') ?? '').trim();
      let tokenSeguimientoValido = false;
      if (rawTracking) {
        const expCutRes = await pool.query<{ codigo_expediente: string }>(
          'SELECT codigo_expediente FROM sigd_doc.expediente WHERE expediente_id = $1::uuid LIMIT 1',
          [expedienteId],
        );
        const cut = expCutRes.rows[0]?.codigo_expediente;
        if (cut) {
          const validacion = await tokenSeguimientoService.validarToken(pool, cut, rawTracking);
          tokenSeguimientoValido = validacion.valido;
        }
      }
      const sesionHash = rawSesion ? crypto.createHash('sha256').update(rawSesion).digest('hex') : null;
      const resp = await responderOfertaParcialCiudadano(
        pool,
        expedienteId,
        { sesionHash, tokenSeguimientoValido, canal: 'CONSULTA_PUBLICA_TOKEN' },
        { decision: body.decision, observacion: body.observacion },
      );
      res.status(200).json(resp);
    } catch (error) {
      next(error);
    }
  });

  // Inventario operativo ligero por área competente (Forestal, Agropecuaria, etc.)
  router.get('/tramites/inventario', async (req: Request, res: Response, next) => {
    try {
      const actor = await resolverActorAutenticado(req);
      const areaCodigo = typeof req.query.areaCodigo === 'string' && req.query.areaCodigo.trim()
        ? req.query.areaCodigo.trim().toUpperCase()
        : undefined;
      const data = await listarInventarioOperativo(pool, actor, areaCodigo);
      res.status(200).json(data);
    } catch (error) {
      next(error);
    }
  });

  router.post('/tramites/inventario/movimientos', async (req: Request, res: Response, next) => {
    try {
      const actor = await resolverActorAutenticado(req);
      const body = z.object({
        productoId: z.string().uuid(),
        tipoMovimiento: z.enum(['INGRESO', 'SALIDA', 'AJUSTE_POSITIVO', 'AJUSTE_NEGATIVO']),
        cantidad: z.coerce.number().positive().max(100000),
        justificacion: z.string().trim().min(5).max(600),
      }).strict().parse(req.body);
      const data = await registrarMovimientoInventario(pool, actor, body);
      res.status(201).json(data);
    } catch (error) {
      next(error);
    }
  });

  router.get('/tramites/inventario/kardex', async (req: Request, res: Response, next) => {
    try {
      const actor = await resolverActorAutenticado(req);
      const productoId = typeof req.query.productoId === 'string' && z.string().uuid().safeParse(req.query.productoId).success
        ? req.query.productoId
        : undefined;
      const limite = Number(req.query.limite ?? 30);
      const data = await listarKardexInventario(pool, actor, productoId, Number.isFinite(limite) ? limite : 30);
      res.status(200).json(data);
    } catch (error) {
      next(error);
    }
  });

  // Calendario y catálogo de recursos alquilables individuales
  router.get('/tramites/alquileres/calendario', async (req: Request, res: Response, next) => {
    try {
      await resolverActorAutenticado(req);
      const tipoTramiteCodigo = typeof req.query.tipoTramiteCodigo === 'string' && req.query.tipoTramiteCodigo.trim()
        ? req.query.tipoTramiteCodigo.trim().toUpperCase()
        : undefined;
      const fechaDesde = typeof req.query.fechaDesde === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.fechaDesde)
        ? req.query.fechaDesde
        : undefined;
      const fechaHasta = typeof req.query.fechaHasta === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.fechaHasta)
        ? req.query.fechaHasta
        : undefined;
      const data = await listarRecursosAlquilablesYCalendario(pool, { tipoTramiteCodigo, fechaDesde, fechaHasta });
      res.status(200).json(data);
    } catch (error) {
      next(error);
    }
  });

  router.patch('/tramites/alquileres/recursos/:recursoId', async (req: Request, res: Response, next) => {
    try {
      const recursoId = z.string().uuid().parse(req.params.recursoId);
      const actor = await resolverActorAutenticado(req);
      const body = z.object({
        nombre: z.string().trim().min(3).max(180).optional(),
        origenRegistro: z.enum(['INSTITUCIONAL_CONFIRMADO', 'CATALOGO_BASE_PRUEBA']).optional(),
        observaciones: z.string().trim().max(500).nullable().optional(),
        activo: z.boolean().optional(),
      }).strict().parse(req.body);
      const data = await actualizarRecursoAlquilable(pool, actor, recursoId, body);
      res.status(200).json(data);
    } catch (error) {
      next(error);
    }
  });

  // Verificación formal de horarios académicos por Secretaría Académica (SEC) en alquileres académicos
  router.post('/tramites/expedientes/:id/horarios-academicos', async (req: Request, res: Response, next) => {
    try {
      const expedienteId = z.string().uuid().parse(req.params.id);
      const actor = await resolverActorAutenticado(req);
      const body = z.object({
        sinCruceAcademico: z.boolean(),
        observacion: z.string().trim().min(5).max(1000),
      }).strict().parse(req.body);
      const data = await registrarVerificacionHorariosAcademicosSec(pool, expedienteId, actor, body);
      res.status(200).json(data);
    } catch (error) {
      next(error);
    }
  });

  // Registro de contrato formal de alquiler (SUZ26-011 y SUZ26-015)
  router.post('/tramites/expedientes/:id/contrato-alquiler', async (req: Request, res: Response, next) => {
    try {
      const expedienteId = z.string().uuid().parse(req.params.id);
      const actor = await resolverActorAutenticado(req);
      const body = z.object({
        fechaInicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        fechaFin: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        condicionesEspeciales: z.string().trim().max(2000).optional(),
        autorizacionHorariosSecVerificada: z.boolean().optional(),
        autorizacionDgEmitida: z.boolean().optional(),
      }).strict().parse(req.body);
      const data = await registrarContratoAlquiler(pool, expedienteId, actor, body);
      res.status(201).json(data);
    } catch (error) {
      next(error);
    }
  });

  // Autorización de entrega, entrega realizada, devolución de recurso y conformidad de cierre
  router.post('/tramites/expedientes/:id/entrega-devolucion', async (req: Request, res: Response, next) => {
    try {
      const expedienteId = z.string().uuid().parse(req.params.id);
      const actor = await resolverActorAutenticado(req);
      const body = z.object({
        tipoEvento: z.enum(['AUTORIZACION_ENTREGA', 'ENTREGA_REALIZADA', 'DEVOLUCION_RECURSO', 'CONFORMIDAD_CIERRE']),
        cantidadEntregada: z.coerce.number().positive().max(100000).optional(),
        estadoRecursoDevolucion: z.string().trim().max(60).optional(),
        observaciones: z.string().trim().max(1000).optional(),
      }).strict().parse(req.body);
      const data = await registrarEventoEntregaODevolucion(pool, expedienteId, actor, body);
      res.status(201).json(data);
    } catch (error) {
      next(error);
    }
  });

  router.get('/tramites/programas-estudio', async (_req: Request, res: Response, next) => {
    try {
      res.setHeader('Cache-Control', 'public, max-age=300');
      const rows = (await pool.query<{
        programa_id: string;
        codigo: string;
        nombre: string;
        area_coordinacion_id: string | null;
        area_coordinacion_codigo: string | null;
        area_coordinacion_nombre: string | null;
        codigo_historico: string | null;
      }>(`
        SELECT p.programa_id, p.codigo, p.nombre, 
               a.area_id as area_coordinacion_id, a.codigo as area_coordinacion_codigo, a.nombre as area_coordinacion_nombre,
               h.codigo_historico
        FROM sigd_org.programa_estudio p
        LEFT JOIN sigd_org.area a ON a.programa_id = p.programa_id AND a.vigente = TRUE
        LEFT JOIN sigd_org.programa_denominacion_historica h ON h.programa_id = p.programa_id AND h.vigente = TRUE
        WHERE p.vigente = TRUE
        ORDER BY p.codigo
      `)).rows;

      res.status(200).json(rows.map(r => ({
        programaId: r.programa_id,
        codigo: r.codigo === 'GAD' ? 'ADE' : r.codigo,
        codigoOficial: r.codigo,
        codigoHistorico: r.codigo_historico,
        nombre: r.nombre,
        areaCoordinacionId: r.area_coordinacion_id,
        areaCoordinacionCodigo: r.area_coordinacion_codigo,
        areaCoordinacionNombre: r.area_coordinacion_nombre,
      })));
    } catch (error) {
      next(error);
    }
  });

  router.get(['/tramites/tipos/:id/documentacion', '/tramites/procedimientos/:id/documentacion'], async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await obtenerDocumentacionTramite(pool, z.string().uuid().parse(req.params.id)));
  });
  router.get('/tramites/:id/habilitacion', async (req: Request, res: Response, next) => {
    try {
      const id = z.string().uuid().parse(req.params.id);
      const fechaParam = (req.query.fechaReferencia || req.headers['x-fecha-controlada']) as string | undefined;
      const fechaRef = typeof fechaParam === 'string' && !isNaN(Date.parse(fechaParam))
        ? new Date(fechaParam)
        : new Date();
      const resultado = await obtenerOActualizarHabilitacion(pool, id, fechaRef);
      res.status(200).json(resultado);
    } catch (err) {
      next(err);
    }
  });
  router.get('/tramites/tupa', handlerTiposTupa);

  // Análisis real de archivo PDF en backend (Páginas, estructura, cifrado y daño)
  router.post('/tramites/analizar-pdf', raw({ type: 'application/pdf', limit: 20 * 1024 * 1024 }), async (req: Request, res: Response) => {
    const bytes = req.body as Buffer;
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
      throw new ValidationError({ invalidParams: [{ name: 'archivo', reason: 'Se requiere un archivo PDF válido no vacío.' }] });
    }
    const analisis = await analizarPdfBuffer(bytes);
    res.status(200).json(analisis);
  });

  // Solicitud explícita de vinculación de expediente histórico a cuenta ciudadana
  router.post('/tramites/mis-expedientes/solicitar-vinculacion', async (req: Request, res: Response) => {
    const { idUsuario, contextoId, sesionId, tokenVersion } = exigirClaimsAutenticado(req.get('authorization'));
    const autorizacion = await obtenerAutorizacionCuenta(pool, idUsuario, contextoId, sesionId, tokenVersion);
    if (!(await autorizarPorTitularidadYContexto(pool, req.get('authorization'), idUsuario, autorizacion))) {
      throw new ForbiddenError({ detail: 'Esta operación está disponible exclusivamente para cuentas ciudadanas.' });
    }

    const schema = z.object({
      cut: z.string().trim().regex(/^EXP-\d{4}-\d{6}$/, 'Formato de CUT inválido (debe ser EXP-YYYY-XXXXXX).'),
      motivo: z.string().trim().min(5, 'Indique el motivo de la vinculación (mínimo 5 caracteres).').max(500),
      evidencia: z.string().trim().max(1000).optional(),
      evidenciaDocumental: z.string().trim().max(1000).optional(),
    }).strict();

    const bodyParsed = schema.parse(req.body);
    const cut = bodyParsed.cut;
    const motivo = bodyParsed.motivo;
    const evidencia = bodyParsed.evidencia ?? bodyParsed.evidenciaDocumental;

    const busqueda = await pool.query<{ expediente_id: string; solicitante_id: string; id_persona_cuenta: string }>(
      `SELECT e.expediente_id, e.solicitante_id, cu.id_persona AS id_persona_cuenta
         FROM sigd_tra.expediente e
         CROSS JOIN sigd_auth.cuenta_usuario cu
        WHERE e.codigo_expediente = $1 AND cu.id_usuario = $2::uuid AND cu.activo = TRUE`,
      [cut, idUsuario]
    );

    if (!busqueda.rows[0]) {
      throw new NotFoundError({ detail: 'No se encontró un expediente con el CUT indicado.' });
    }

    const { expediente_id, solicitante_id, id_persona_cuenta } = busqueda.rows[0];

    if (solicitante_id !== id_persona_cuenta) {
      const coincideCorreo = await pool.query(
        `SELECT 1 FROM sigd_auth.cuenta_usuario cu
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = $1::uuid
          WHERE cu.id_usuario = $2::uuid AND LOWER(cu.correo) = LOWER(pn.correo)`,
        [solicitante_id, idUsuario]
      );
      if (coincideCorreo.rowCount === 0) {
        throw new ForbiddenError({ detail: 'El expediente solicitado no corresponde al titular del documento de identidad registrado en esta cuenta.' });
      }
    }

    const previa = await pool.query<{ id_vinculacion: string; estado: string }>(
      `SELECT id_vinculacion, estado
         FROM sigd_tra.vinculacion_expediente_cuenta
        WHERE expediente_id = $1::uuid AND id_usuario = $2::uuid`,
      [expediente_id, idUsuario]
    );

    if (previa.rows[0]) {
      if (previa.rows[0].estado === 'APROBADA') {
        return res.status(200).json({
          id: previa.rows[0].id_vinculacion,
          cut,
          estado: 'APROBADA',
          mensaje: 'El expediente ya se encuentra vinculado a su cuenta.',
        });
      }
      if (previa.rows[0].estado === 'PENDIENTE') {
        throw new ValidationError({
          invalidParams: [{ name: 'cut', reason: 'Ya existe una solicitud de vinculación pendiente para este expediente.' }],
        });
      }
      await pool.query(
        `UPDATE sigd_tra.vinculacion_expediente_cuenta
            SET estado = 'PENDIENTE',
                motivo_solicitud = $1,
                evidencia_documental = $2,
                fecha_solicitud = now(),
                revisado_por = NULL,
                fecha_resolucion = NULL,
                motivo_resolucion = NULL,
                actualizado_en = now()
          WHERE id_vinculacion = $3::uuid`,
        [motivo, evidencia ?? null, previa.rows[0].id_vinculacion]
      );

      return res.status(200).json({
        id: previa.rows[0].id_vinculacion,
        cut,
        estado: 'PENDIENTE',
        mensaje: 'Solicitud de vinculación reenviada a Mesa de Partes para revisión.',
      });
    }

    const nueva = await pool.query<{ id_vinculacion: string }>(
      `INSERT INTO sigd_tra.vinculacion_expediente_cuenta
         (expediente_id, id_usuario, id_persona, estado, motivo_solicitud, evidencia_documental)
       VALUES ($1::uuid, $2::uuid, $3::uuid, 'PENDIENTE', $4, $5)
       RETURNING id_vinculacion`,
      [expediente_id, idUsuario, id_persona_cuenta, motivo, evidencia ?? null]
    );

    await pool.query(
      `INSERT INTO sigd_auth.auditoria_usuarios (correlation_id, id_usuario, operacion, detalle)
       VALUES ($1::uuid, $2::uuid, 'SOLICITUD_VINCULACION_EXPEDIENTE', $3::jsonb)`,
      [crypto.randomUUID(), idUsuario, JSON.stringify({ cut, expediente_id, motivo })]
    );

    res.status(201).json({
      id: nueva.rows[0].id_vinculacion,
      cut,
      estado: 'PENDIENTE',
      mensaje: 'Solicitud de vinculación registrada exitosamente. Será evaluada por Mesa de Partes.',
    });
  });

  // Lista de solicitudes de vinculación del ciudadano autenticado
  router.get('/tramites/mis-expedientes/solicitudes-vinculacion', async (req: Request, res: Response) => {
    const { idUsuario, contextoId, sesionId, tokenVersion } = exigirClaimsAutenticado(req.get('authorization'));
    const autorizacion = await obtenerAutorizacionCuenta(pool, idUsuario, contextoId, sesionId, tokenVersion);
    if (!(await autorizarPorTitularidadYContexto(pool, req.get('authorization'), idUsuario, autorizacion))) {
      throw new ForbiddenError({ detail: 'Esta consulta está disponible para cuentas ciudadanas.' });
    }

    const resultado = await pool.query(
      `SELECT vec.id_vinculacion AS id,
              vec.expediente_id,
              vec.expediente_id::text AS "expedienteId",
              e.codigo_expediente AS cut,
              COALESCE(documental.asunto, tramite.asunto, e.numero, 'Solicitud de Trámite') AS "asuntoExpediente",
              vec.estado,
              vec.fecha_solicitud,
              vec.fecha_solicitud AS "fechaSolicitud",
              vec.motivo_solicitud,
              vec.motivo_solicitud AS "motivoSolicitud",
              vec.fecha_resolucion,
              vec.fecha_resolucion AS "fechaResolucion",
              vec.motivo_resolucion,
              vec.motivo_resolucion AS "observacionResolucion"
         FROM sigd_tra.vinculacion_expediente_cuenta vec
         JOIN sigd_tra.expediente e ON e.expediente_id = vec.expediente_id
         LEFT JOIN sigd_doc.expediente documental ON documental.expediente_id = e.expediente_id
         LEFT JOIN sigd_tra.tramite tramite ON tramite.expediente_id = e.expediente_id
        WHERE vec.id_usuario = $1::uuid
        ORDER BY vec.fecha_solicitud DESC`,
      [idUsuario]
    );

    res.status(200).json(resultado.rows);
  });

  // Bandeja de Mesa de Partes: solicitudes de vinculación pendientes
  router.get('/tramites/vinculaciones/pendientes', async (req: Request, res: Response) => {
    await exigirOperadorVentanilla(req);

    const resultado = await pool.query(
      `SELECT vec.id_vinculacion AS id,
              vec.expediente_id,
              e.codigo_expediente AS cut,
              COALESCE(documental.asunto, tramite.asunto, '') AS asunto,
              vec.id_usuario,
              cu.usuario AS nombre_usuario,
              cu.correo AS correo_usuario,
              p.id_documento AS numero_documento,
              COALESCE(pn.nombre_completo, pn.nombres || ' ' || pn.apellidos, pj.razon_social) AS nombre_solicitante,
              vec.estado,
              vec.fecha_solicitud,
              vec.motivo_solicitud,
              vec.evidencia_documental
         FROM sigd_tra.vinculacion_expediente_cuenta vec
         JOIN sigd_tra.expediente e ON e.expediente_id = vec.expediente_id
         LEFT JOIN sigd_tra.tramite tramite ON tramite.expediente_id = e.expediente_id
         LEFT JOIN sigd_doc.expediente documental ON documental.expediente_id = e.expediente_id
         JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = vec.id_usuario
         JOIN sigd_auth.persona p ON p.id_persona = vec.id_persona
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
         LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = p.id_persona
        WHERE vec.estado = 'PENDIENTE'
        ORDER BY vec.fecha_solicitud ASC`
    );

    res.status(200).json(resultado.rows);
  });

  // Mesa de Partes resuelve vinculación (APROBAR / RECHAZAR)
  router.post('/tramites/vinculaciones/:id/resolver', async (req: Request, res: Response) => {
    await exigirOperadorVentanilla(req);
    const idOperador = exigirIdUsuarioAutenticado(req.get('authorization'));
    const idVinculacion = z.string().uuid().parse(req.params.id);

    const schema = z.object({
      accion: z.enum(['APROBAR', 'RECHAZAR']),
      motivo: z.string().trim().min(3, 'Indique el motivo de la resolución (mínimo 3 caracteres).').max(500),
    }).strict();

    const { accion, motivo } = schema.parse(req.body);
    const nuevoEstado = accion === 'APROBAR' ? 'APROBADA' : 'RECHAZADA';

    const resultado = await pool.query<{ id_vinculacion: string; expediente_id: string; id_usuario: string; estado: string }>(
      `UPDATE sigd_tra.vinculacion_expediente_cuenta
          SET estado = $1,
              revisado_por = $2::uuid,
              fecha_resolucion = now(),
              motivo_resolucion = $3,
              actualizado_en = now()
        WHERE id_vinculacion = $4::uuid AND estado = 'PENDIENTE'
        RETURNING id_vinculacion, expediente_id, id_usuario, estado`,
      [nuevoEstado, idOperador, motivo, idVinculacion]
    );

    if (!resultado.rows[0]) {
      throw new NotFoundError({ detail: 'No se encontró una solicitud pendiente con el identificador proporcionado.' });
    }

    const resolucion = resultado.rows[0];

    await pool.query(
      `INSERT INTO sigd_auth.auditoria_usuarios (correlation_id, id_usuario, operacion, detalle)
       VALUES ($1::uuid, $2::uuid, 'RESOLUCION_VINCULACION_EXPEDIENTE', $3::jsonb)`,
      [crypto.randomUUID(), idOperador, JSON.stringify({ id_vinculacion: idVinculacion, accion, nuevoEstado, motivo, resolucion })]
    );

    const expRow = await pool.query<{ codigo_expediente: string }>(
      `SELECT codigo_expediente FROM sigd_doc.expediente WHERE expediente_id = $1::uuid`,
      [resolucion.expediente_id]
    );
    const cutExp = expRow.rows[0]?.codigo_expediente ?? resolucion.expediente_id;

    await pool.query(
      `INSERT INTO sigd_audit.evento_outbox (correlation_id, agregado, tipo_evento, payload, estado)
       VALUES ($1::uuid, 'Expediente', $2, $3::jsonb, 'PENDIENTE')`,
      [
        crypto.randomUUID(),
        nuevoEstado === 'APROBADA' ? 'vinculacion_cuenta_aprobada' : 'vinculacion_cuenta_rechazada',
        JSON.stringify({
          usuario_id: resolucion.id_usuario,
          expediente_id: resolucion.expediente_id,
          id_vinculacion: idVinculacion,
          cut: cutExp,
          asunto: `Solicitud de vinculación de expediente ${cutExp}: ${nuevoEstado}`,
          motivo,
          estado: nuevoEstado,
        }),
      ]
    );

    res.status(200).json({
      id: idVinculacion,
      estado: nuevoEstado,
      motivoResolucion: motivo,
      mensaje: accion === 'APROBAR'
        ? 'Solicitud de vinculación APROBADA. El expediente ahora es visible en la cuenta del ciudadano.'
        : 'Solicitud de vinculación RECHAZADA. El expediente no fue incorporado a la cuenta.',
    });
  });

  // Expedientes del titular autenticado: nunca acepta un id_persona del cliente.
  router.get('/tramites/mis-expedientes', async (req: Request, res: Response) => {
    const { pagina } = z.object({ pagina: z.coerce.number().int().min(1).max(100000).default(1) }).strict().parse(req.query);
    const { idUsuario, sesionId, tokenVersion } = exigirClaimsAutenticado(req.get('authorization'));
    const autorizacion = await obtenerAutorizacionCuenta(pool, idUsuario, null, sesionId, tokenVersion);
    if (!(await autorizarPorTitularidadYContexto(pool, req.get('authorization'), idUsuario, autorizacion))) {
      throw new ForbiddenError({ detail: 'Esta consulta está disponible para cuentas ciudadanas.' });
    }

    const resultado = await pool.query(`
      SELECT e.expediente_id::text AS id,
             e.codigo_expediente AS cut,
             e.fecha_radicacion AS fecha_ingreso,
             e.fecha_radicacion,
             COALESCE(estado_actual.estado_nuevo, e.estado, tramite.estado) AS estado,
             COALESCE(documental.asunto, tramite.asunto, e.numero, 'Solicitud de Trámite') AS asunto,
             COALESCE(tupa.denominacion, 'Certificado de Inglés') AS procedimiento,
             1 AS folios_totales,
             h.habilitado,
             to_char(h.fecha_habilitacion, 'YYYY-MM-DD') AS fecha_habilitacion,
             to_char(h.fecha_inicio_computo, 'YYYY-MM-DD') AS fecha_inicio_computo,
             h.fecha_confirmacion_pago,
             h.estado_pago,
             EXISTS (
               SELECT 1 FROM sigd_doc.resolucion rf
                WHERE rf.expediente_id = e.expediente_id
                  AND rf.estado IN ('FIRMADA', 'EMITIDA', 'NOTIFICADA', 'ENTREGADA')
             ) OR EXISTS (SELECT 1 FROM sigd_doc.certificado_estudios_superiores ce WHERE ce.expediente_id = e.expediente_id AND ce.estado IN ('EMITIDO_FIRMADO', 'NOTIFICADO')) OR EXISTS (SELECT 1 FROM sigd_doc.certificado_ingles ci WHERE ci.expediente_id = e.expediente_id AND ci.estado IN ('EMITIDO_FIRMADO', 'NOTIFICADO')) AS tiene_resultado_firmado,
             (
               SELECT COALESCE(m.datos->>'sentido_resolucion', m.datos->>'decision', m.datos->>'resultado_decision')
                 FROM sigd_rut.movimiento_tramite m
                WHERE m.expediente_id = e.expediente_id
                  AND m.datos IS NOT NULL
                  AND COALESCE(m.datos->>'sentido_resolucion', m.datos->>'decision', m.datos->>'resultado_decision') IS NOT NULL
                ORDER BY m.secuencia DESC
                LIMIT 1
             ) AS decision_documentada
        FROM sigd_auth.cuenta_usuario cuenta
        JOIN sigd_tra.expediente e ON (
          e.solicitante_id = cuenta.id_persona
          OR EXISTS (
            SELECT 1 FROM sigd_tra.vinculacion_expediente_cuenta vec
             WHERE vec.id_usuario = cuenta.id_usuario AND vec.expediente_id = e.expediente_id AND vec.estado = 'APROBADA'
          )
        )
        LEFT JOIN sigd_tra.radicacion_publica rp ON rp.expediente_id = e.expediente_id
        LEFT JOIN sigd_tra.tramite tramite ON tramite.expediente_id = e.expediente_id
        LEFT JOIN sigd_doc.expediente documental ON documental.expediente_id = e.expediente_id
        LEFT JOIN sigd_doc.tipo_tramite_tupa tupa ON tupa.tipo_tramite_id = documental.tipo_tramite_id
        LEFT JOIN sigd_rut.estado_actual_expediente estado_actual ON estado_actual.expediente_id = e.expediente_id
        LEFT JOIN sigd_tra.expediente_habilitacion h ON h.expediente_id = e.expediente_id
       WHERE cuenta.id_usuario = $1::uuid AND cuenta.activo = TRUE
         AND (rp.expediente_id IS NULL OR EXISTS (SELECT 1 FROM sigd_tra.vinculacion_expediente_cuenta vec_ok WHERE vec_ok.id_usuario = cuenta.id_usuario AND vec_ok.expediente_id = e.expediente_id AND vec_ok.estado = 'APROBADA'))
         ${process.env.SIGD_ENTORNO_OFICIAL === 'true' ? '' : `AND (
           EXISTS (SELECT 1 FROM sigd_tra.vinculacion_expediente_cuenta vec_ok2 WHERE vec_ok2.id_usuario = cuenta.id_usuario AND vec_ok2.expediente_id = e.expediente_id AND vec_ok2.estado = 'APROBADA')
           OR (
             NOT EXISTS (
               SELECT 1 FROM sigd_tra.asiento_registro ar_tc
                WHERE ar_tc.expediente_id = e.expediente_id
                  AND ar_tc.anulado = TRUE
                  AND ar_tc.motivo_anulacion = 'TEST_CLEANUP'
             )
             AND NOT EXISTS (
               SELECT 1 FROM sigd_tra.vinculacion_expediente_cuenta vec_clean
                WHERE vec_clean.id_usuario = cuenta.id_usuario
                  AND vec_clean.expediente_id = e.expediente_id
                  AND vec_clean.estado = 'RECHAZADA'
                  AND vec_clean.motivo_resolucion = 'LIMPIEZA_PRUEBAS_E2E'
             )
           )
         )`}
       ORDER BY e.fecha_radicacion DESC, e.codigo_expediente DESC
       LIMIT 101 OFFSET $2::integer`, [idUsuario, (pagina - 1) * 100]);

    const items = resultado.rows.slice(0, 100).map((row) => ({
      ...row,
      ...clasificarBandejaExpediente(row.estado, row.decision_documentada ?? null),
    }));
    const resumen = {
      total: items.length,
      enProceso: items.filter((i) => i.categoriaBandeja === 'EN_PROCESO').length,
      finalizados: items.filter((i) => i.categoriaBandeja === 'FINALIZADO').length,
      favorables: items.filter((i) => i.resultadoTipo === 'FAVORABLE').length,
      desfavorables: items.filter((i) => i.resultadoTipo === 'DESFAVORABLE').length,
    };

    await pool.query(`INSERT INTO sigd_auth.auditoria_usuarios (correlation_id,id_usuario,operacion,detalle)
      VALUES ($1::uuid,$2::uuid,'CONSULTA_EXPEDIENTES_PROPIOS',$3::jsonb)`,
      [crypto.randomUUID(), idUsuario, JSON.stringify({ registros: items.length, pagina })]);
    res.status(200).json({ items, resumen, pagina, hayMas: resultado.rows.length > 100 });
  });

  const consultasRateLimit = new Map<string, { count: number; resetAt: number }>();
  function verificarLimiteConsultas(ip: string, max = 60, ventanaMs = 60000): boolean {
    const ahora = Date.now();
    if (consultasRateLimit.size > 1000) {
      for (const [k, v] of consultasRateLimit.entries()) {
        if (ahora > v.resetAt) consultasRateLimit.delete(k);
      }
    }
    const reg = consultasRateLimit.get(ip);
    if (!reg || ahora > reg.resetAt) {
      consultasRateLimit.set(ip, { count: 1, resetAt: ahora + ventanaMs });
      return true;
    }
    if (reg.count >= max) return false;
    reg.count++;
    return true;
  }

  // #16 — Consulta pública segura por CUT (Multidispositivo y Token Criptográfico)
  router.get('/tramites/consulta-publica/:cut', async (req: Request, res: Response) => {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const ip = req.headers['x-forwarded-for']?.toString().split(',')[0].trim() || req.ip || req.socket.remoteAddress || '127.0.0.1';
    const cutParam = Array.isArray(req.params.cut) ? req.params.cut[0] : (req.params.cut || "");
    const trackingToken = req.get('X-SIGD-Public-Tracking-Token') || req.get('X-SIGD-Tracking-Token');
    const authHeader = req.get('authorization');
    if (!authHeader && !trackingToken) {
      await rateLimiterRedis.verificarLimiteSeguimiento(ip, cutParam);
    } else {
      await rateLimiterRedis.verificarLimiteSeguimiento(ip);
    }

    const params = consultaPublicaParamsSchema.parse({ cut: cutParam });

    // Canal 1: Token exclusivo de seguimiento público (X-SIGD-Public-Tracking-Token)
    if (trackingToken) {
      try {
        const validacion = await tokenSeguimientoService.validarToken(pool, params.cut, trackingToken);
        if (validacion.valido) {
          const consulta = await consultaService.consultarPorCut(params, { esTitular: true, permitirDatosCompletos: false });
          return res.status(200).json(consulta);
        }
      } catch {
        // Continuar si el token no es válido
      }
    }

    // Canal 2: Titular autenticado (JWT) o personal institucional con ámbito verificado
    if (req.get('authorization')) {
      const { idUsuario, contextoId, sesionId, tokenVersion } = exigirClaimsAutenticado(req.get('authorization'));
      const contextoHeader = req.get('x-contexto-id')?.trim() || null;
      if (contextoHeader && contextoId && contextoHeader !== contextoId) {
        throw new AppError({
          status: 403,
          code: 'CONTEXT_HEADER_MISMATCH',
          message: 'Violación de seguridad: El encabezado x-contexto-id no coincide con el contexto activo.',
        });
      }
      if (contextoHeader && !contextoId) {
        throw new AppError({
          status: 403,
          code: 'CONTEXT_SELECTION_REQUIRED',
          message: 'Debe seleccionar un contexto mediante POST /api/v1/auth/seleccionar-contexto.',
        });
      }

      const autorizacion = await obtenerAutorizacionCuenta(pool, idUsuario, contextoId ?? null, sesionId, tokenVersion);
      if (contextoId && autorizacion?.contextoRevocado) {
        throw new AppError({
          status: 403,
          code: 'CONTEXT_REVOKED',
          message: 'El contexto activo ha sido revocado o no se encuentra vigente.',
        });
      }

      let esFuncionario = false;
      if (autorizacion && !autorizacion.requiereSeleccionContexto) {
        esFuncionario = await verificarScopeOperadorPorCut(pool, idUsuario, contextoId ?? null, params.cut);
      }

      const excluirLimpiezaAcademica = process.env.SIGD_ENTORNO_OFICIAL !== 'true';
      const filtroTestCleanupSql = (aliasCol: string) =>
        excluirLimpiezaAcademica
          ? `AND NOT EXISTS (SELECT 1 FROM sigd_tra.asiento_registro ar_tc WHERE ar_tc.expediente_id = ${aliasCol} AND ar_tc.anulado = TRUE AND ar_tc.motivo_anulacion = 'TEST_CLEANUP')
            AND NOT EXISTS (SELECT 1 FROM sigd_tra.vinculacion_expediente_cuenta vec_clean WHERE vec_clean.expediente_id = ${aliasCol} AND vec_clean.id_usuario = $2::uuid AND vec_clean.estado = 'RECHAZADA' AND vec_clean.motivo_resolucion = 'LIMPIEZA_PRUEBAS_E2E')`
          : '';
      const titular = await pool.query<{ autorizado: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM sigd_tra.expediente e
           JOIN sigd_auth.cuenta_usuario c ON c.id_persona = e.solicitante_id
          WHERE e.codigo_expediente = $1 AND c.id_usuario = $2::uuid AND c.activo = TRUE
            AND NOT EXISTS (SELECT 1 FROM sigd_tra.radicacion_publica rp WHERE rp.expediente_id = e.expediente_id)
            ${filtroTestCleanupSql('e.expediente_id')}
          UNION ALL
          SELECT 1 FROM sigd_tra.expediente e
          WHERE e.codigo_expediente = $1 AND e.solicitante_id = $2::uuid
            AND NOT EXISTS (SELECT 1 FROM sigd_tra.radicacion_publica rp WHERE rp.expediente_id = e.expediente_id)
            ${filtroTestCleanupSql('e.expediente_id')}
          UNION ALL
          SELECT 1 FROM sigd_doc.expediente de
           JOIN sigd_auth.cuenta_usuario c ON c.id_persona = de.solicitante_id
          WHERE de.codigo_expediente = $1 AND c.id_usuario = $2::uuid AND c.activo = TRUE
            AND NOT EXISTS (SELECT 1 FROM sigd_tra.radicacion_publica rp WHERE rp.expediente_id = de.expediente_id)
            ${filtroTestCleanupSql('de.expediente_id')}
          UNION ALL
          SELECT 1 FROM sigd_doc.expediente de
          WHERE de.codigo_expediente = $1 AND de.solicitante_id = $2::uuid
            AND NOT EXISTS (SELECT 1 FROM sigd_tra.radicacion_publica rp WHERE rp.expediente_id = de.expediente_id)
            ${filtroTestCleanupSql('de.expediente_id')}
          UNION ALL
          SELECT 1 FROM sigd_tra.vinculacion_expediente_cuenta vec
           JOIN sigd_tra.expediente e ON e.expediente_id = vec.expediente_id
          WHERE e.codigo_expediente = $1 AND vec.id_usuario = $2::uuid AND vec.estado = 'APROBADA'
         ) AS autorizado`,
        [params.cut, idUsuario]
      );
      if (titular.rows[0]?.autorizado || esFuncionario) {
        const consulta = await consultaService.consultarPorCut(params, {
          esFuncionario,
          esTitular: Boolean(titular.rows[0]?.autorizado),
          permitirDatosCompletos: true,
        });
        return res.status(200).json(consulta);
      } else {
        throw new NotFoundError({
          message: 'No existe un expediente con el CUT consultado.',
          detail: 'El expediente consultado no existe o no se encuentra disponible para su cuenta.',
        });
      }
    }

    // Canal 3: Sesión de formulario de radicación pública (X-SIGD-Public-Session / Constancia)
    const sessionToken = req.get('X-SIGD-Public-Session') ||
                         req.get('X-SIGD-Constancia') ||
                         req.get('X-SIGD-Tracking-Token') ||
                         (typeof req.query.token === 'string' ? req.query.token : '') ||
                         '';

    const publica = await pool.query<{ sesion_hash: string }>(
      `SELECT r.sesion_hash
         FROM sigd_tra.radicacion_publica r
         JOIN sigd_doc.expediente e USING (expediente_id)
        WHERE e.codigo_expediente = $1 AND r.respuesta IS NOT NULL`,
      [params.cut]
    );
    if (publica.rows[0]) {
      const tokenPresente = sessionToken.trim();
      if (tokenPresente) {
        if (/^[0-9a-f]{64}$/.test(tokenPresente) && /^[0-9a-f]{64}$/.test(publica.rows[0].sesion_hash)) {
          const hash = crypto.createHash('sha256').update(tokenPresente).digest('hex');
          if (crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(publica.rows[0].sesion_hash))) {
            const consulta = await consultaService.consultarPorCut(params, { esTitular: true, permitirDatosCompletos: false });
            return res.status(200).json(consulta);
          }
        }
        throw new NotFoundError({
          message: 'No existe un expediente con el CUT consultado o requiere constancia válida.',
          detail: 'Para consultar el estado de esta radicación pública se requiere el token seguro de la constancia.',
        });
      }
    }

    // Canal 4: Consulta pública directa por CUT sin credencial -> únicamente resumen general autorizado.
    const consulta = await consultaService.consultarPorCut(params, { soloResumenPublico: true });
    return res.status(200).json(consulta);
  });

  // #20 — Cargo de recepción física para impresión térmica
  router.get('/tramites/ventanilla/cargo/:cut', async (req: Request, res: Response) => {
    await exigirOperadorVentanilla(req);

    const cut = String(req.params.cut).trim().toUpperCase();

    const query = `
      SELECT e.codigo_expediente AS cut,
             a.numero_registro AS numero_asiento,
             EXTRACT(YEAR FROM a.fecha_ingreso)::integer AS anio_fiscal,
             COALESCE(pn.nombre_completo, pn.nombres || ' ' || pn.apellidos, pj.razon_social, p.id_documento) AS remitente,
             p.id_documento AS remitente_documento,
             a.asunto,
             COALESCE(f.total_folios, 0) AS folios,
             a.fecha_ingreso AS fecha_asiento
        FROM sigd_tra.asiento_registro a
        JOIN sigd_tra.expediente e ON e.expediente_id = a.expediente_id
        LEFT JOIN sigd_auth.persona p ON p.id_persona = a.remitente_id
        LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
        LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = p.id_persona
        LEFT JOIN LATERAL (
             SELECT MAX(df.folio_fin) AS total_folios
               FROM sigd_tra.expediente_documento_folio df
              WHERE df.expediente_id = e.expediente_id
        ) f ON TRUE
       WHERE e.codigo_expediente = $1
         AND a.anulado = FALSE
       ORDER BY a.fecha_ingreso DESC, a.numero_registro DESC
       LIMIT 1;
    `;

    const resultado = await pool.query(query, [cut]);
    const asiento = resultado.rows[0];

    if (!asiento) {
      throw new NotFoundError({
        detail: `No se encontró cargo físico registrado para el CUT ${cut}.`,
      });
    }

    const fechaAsiento = new Date(asiento.fecha_asiento);
    const hashPayload = `${asiento.cut}:${fechaAsiento.toISOString()}:${asiento.remitente_documento ?? ''}`;
    const hashSeguridad = crypto.createHash('sha256').update(hashPayload).digest('hex');

    const ticketImpresion = TicketTermicoUtil.generarTicketVentanilla({
      cut: asiento.cut,
      timestamp: fechaAsiento,
      folios: Number(asiento.folios),
      hashSha256: hashSeguridad,
      qrUrlSeguimiento: `${(
        process.env.PUBLIC_APP_URL ||
        process.env.FRONTEND_URL ||
        process.env.SIGD_PUBLIC_BASE_URL ||
        process.env.RENDER_EXTERNAL_URL ||
        'https://sigd-renato.onrender.com'
      ).replace(/\/+$/, '')}/tramites/consulta-publica/${encodeURIComponent(asiento.cut)}`,
    });

    res.status(200).json({
      cut: asiento.cut,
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
