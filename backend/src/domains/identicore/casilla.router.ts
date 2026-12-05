/**
 * Endpoints #7 al #13 del catálogo REST — Casilla Electrónica y Acuse Legal (Ley N° 29733)
 *
 *   #7  GET   /api/v1/casilla/notificaciones                — Bandeja paginada de notificaciones legales
 *   #8  GET   /api/v1/casilla/notificaciones/:id            — Detalle del acto administrativo notificado
 *   #9  PATCH /api/v1/casilla/notificaciones/:id/lectura    — Asiento fehaciente de primera lectura procesal
 *   #10 POST  /api/v1/casilla/notificaciones/:id/acuse      — Generación inmutable de Acuse Notificatorio Digital (SHA-256)
 *   #11 GET   /api/v1/casilla/estadisticas                  — Contadores de notificaciones no leídas y plazos
 *   #12 GET   /api/v1/casilla/notificaciones/:id/documento/descargar — Descarga PDF oficial del acto notificado
 *   #13 GET   /api/v1/casilla/notificaciones/:id/acuse/descargar     — Descarga PDF oficial de cédula de acuse legal
 */

import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { extraerTokenBearer, verificarTokenAcceso } from '../../core/auth/jwt.service.js';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import {
  inferirTipoNotificacion,
  parsearCuerpoNotificacion,
  type DestinatarioCasilla,
  type FilaNotificacionCasilla,
  type TipoNotificacionCasilla,
} from './casillaNotificacion.service.js';
import { generarPdfActoNotificado, generarPdfAcuseLegal } from './casillaPdf.service.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FECHA_ISO_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const optionalTrimmedString = z
  .string()
  .optional()
  .transform((val) => {
    const trimmed = val?.trim();
    return trimmed ? trimmed : undefined;
  });

const optionalFechaFiltro = z
  .string()
  .optional()
  .transform((val) => {
    const trimmed = val?.trim();
    return trimmed ? trimmed : undefined;
  })
  .refine((val) => !val || FECHA_ISO_REGEX.test(val), {
    message: 'Formato de fecha inválido. Se espera YYYY-MM-DD.',
  });

const consultaPaginadaSchema = z
  .object({
    pagina: z.coerce.number().int().positive().optional(),
    page: z.coerce.number().int().positive().optional(),
    porPagina: z.coerce.number().int().min(1).max(100).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    tipo: z
      .enum([
        'RESOLUCION',
        'OFICIO',
        'NOTIFICACION_OBSERVACION',
        'CITACION',
        'CONSTANCIA',
        'INFORME',
        'OTRO',
        'TODOS',
      ])
      .default('TODOS'),
    estado: z.enum(['LEIDO', 'NO_LEIDO', 'NOTIFICADO', 'TODOS']).default('TODOS'),
    fechaInicio: optionalFechaFiltro,
    fechaFin: optionalFechaFiltro,
    busqueda: optionalTrimmedString,
  })
  .transform((val) => ({
    pagina: val.pagina ?? val.page ?? 1,
    porPagina: val.porPagina ?? val.limit ?? 10,
    tipo: val.tipo,
    estado: val.estado,
    fechaInicio: val.fechaInicio,
    fechaFin: val.fechaFin,
    busqueda: val.busqueda,
  }));

function construirCondicionTipoSql(tipo: TipoNotificacionCasilla, paramIdx: number): string {
  switch (tipo) {
    case 'CONSTANCIA':
      return `(cuerpo->>'tipo' = $${paramIdx} OR (cuerpo->>'tipo' IS NULL AND (tipo_acto ILIKE '%constancia%' OR tipo_acto ILIKE '%subsanaci%' OR tipo_acto ILIKE '%certificado%')))`;
    case 'NOTIFICACION_OBSERVACION':
      return `(cuerpo->>'tipo' = $${paramIdx} OR (cuerpo->>'tipo' IS NULL AND tipo_acto ILIKE '%observaci%'))`;
    case 'OFICIO':
      return `(cuerpo->>'tipo' = $${paramIdx} OR (cuerpo->>'tipo' IS NULL AND (tipo_acto ILIKE '%oficio%' OR tipo_acto ILIKE '%derivaci%' OR tipo_acto ILIKE '%pase%')))`;
    case 'CITACION':
      return `(cuerpo->>'tipo' = $${paramIdx} OR (cuerpo->>'tipo' IS NULL AND tipo_acto ILIKE '%citaci%'))`;
    case 'INFORME':
      return `(cuerpo->>'tipo' = $${paramIdx} OR (cuerpo->>'tipo' IS NULL AND tipo_acto ILIKE '%informe%'))`;
    case 'RESOLUCION':
      return `(cuerpo->>'tipo' = $${paramIdx} OR (cuerpo->>'tipo' IS NULL AND (tipo_acto ILIKE '%resoluci%' OR tipo_acto ILIKE '%atenci%' OR tipo_acto ILIKE '%cierre%')))`;
    case 'OTRO':
    default:
      return `(cuerpo->>'tipo' = $${paramIdx} OR (cuerpo->>'tipo' IS NULL AND tipo_acto NOT ILIKE '%constancia%' AND tipo_acto NOT ILIKE '%subsanaci%' AND tipo_acto NOT ILIKE '%certificado%' AND tipo_acto NOT ILIKE '%observaci%' AND tipo_acto NOT ILIKE '%oficio%' AND tipo_acto NOT ILIKE '%derivaci%' AND tipo_acto NOT ILIKE '%pase%' AND tipo_acto NOT ILIKE '%citaci%' AND tipo_acto NOT ILIKE '%informe%' AND tipo_acto NOT ILIKE '%resoluci%' AND tipo_acto NOT ILIKE '%atenci%' AND tipo_acto NOT ILIKE '%cierre%'))`;
  }
}

function isoString(valor: Date | string): string {
  return typeof valor === 'string' ? valor : valor.toISOString();
}

function mapearNotificacion(fila: FilaNotificacionCasilla, destinatario: DestinatarioCasilla | null = null) {
  const fechaDeposito = isoString(fila.fecha_deposito);
  const anio = new Date(fechaDeposito).getFullYear() || new Date().getFullYear();
  const cut = fila.cut ?? `EXP-${anio}-${fila.id.slice(0, 6).toUpperCase()}`;
  const cuerpo = parsearCuerpoNotificacion(fila.cuerpo);
  const tipo = inferirTipoNotificacion(fila.tipo_acto, cuerpo);
  const prioridad = cuerpo.prioridad ?? (tipo === 'NOTIFICACION_OBSERVACION' ? 'ALTA' : 'NORMAL');
  const unidadEmisora = cuerpo.unidadEmisora ?? 'Mesa de Partes Digital — IESTP Suiza';
  const numeroDocumento = fila.numero_documento ?? null;
  const fechaLectura = fila.fecha_lectura ? isoString(fila.fecha_lectura) : null;
  const fechaNotificadoIso =
    fila.id_acuse || fila.estado === 'NOTIFICADO'
      ? fila.acuse_sellado_tiempo
        ? isoString(fila.acuse_sellado_tiempo)
        : fechaDeposito
      : null;
  const estadoMapeado: 'NO_LEIDO' | 'LEIDO' | 'NOTIFICADO' =
    fila.id_acuse || fila.estado === 'NOTIFICADO'
      ? 'NOTIFICADO'
      : fila.estado === 'LEIDO'
        ? 'LEIDO'
        : 'NO_LEIDO';

  const hashSha256 = fila.hash_sha256 ?? crypto.createHash('sha256').update(fila.id).digest('hex');
  const cvd = fila.cvd ?? null;

  const resumenLegal =
    cuerpo.resumenLegal ??
    (cuerpo.fechaRecepcionReal
      ? `Constancia electrónica de recepción oficial del expediente ${cut} (${cuerpo.asunto ?? fila.asunto}), registrado el ${cuerpo.fechaRecepcionReal}.`
      : fila.asunto);

  const plazoDefault =
    tipo === 'RESOLUCION' ? 15 : tipo === 'NOTIFICACION_OBSERVACION' ? 2 : null;
  const plazoImpugnacionDiasHabiles =
    cuerpo.plazoImpugnacionDiasHabiles !== undefined
      ? cuerpo.plazoImpugnacionDiasHabiles
      : plazoDefault;

  return {
    id: fila.id,
    numeroNotificacion: `NOT-${anio}-${fila.id.slice(0, 6).toUpperCase()}`,
    numeroExpediente: cut,
    usuarioId: fila.usuario_id ?? '00000000-0000-0000-0000-000000000001',
    cut,
    asunto: fila.asunto,
    tipo,
    tipoActo: fila.tipo_acto,
    prioridad,
    unidadEmisora,
    numeroDocumento,
    estado: estadoMapeado,
    fechaDeposito,
    fechaDepositoIso: fechaDeposito,
    fechaLectura,
    fechaLecturaIso: fechaLectura,
    fechaNotificadoIso,
    requiereAcuse: true,
    hashSha256,
    cvd,
    idAcuse: fila.id_acuse,
    acuseHashSha256: fila.acuse_hash_sha256,
    acuseSelladoTiempo: fila.acuse_sellado_tiempo ? isoString(fila.acuse_sellado_tiempo) : null,
    documentoUrl: `/api/v1/casilla/notificaciones/${fila.id}/documento/descargar`,
    actoAdministrativo: {
      tipoActo: fila.tipo_acto,
      numeroDocumento,
      anio,
      asunto: fila.asunto,
      resumenLegal,
      textoCompleto: cuerpo.textoCompleto ?? undefined,
      nombreArchivoPdf: cuerpo.nombreArchivoPdf ?? `${tipo.toLowerCase()}-${cut.toLowerCase()}.pdf`,
      tamanoArchivo: cuerpo.tamanoArchivo ?? 'PDF Oficial (A4)',
      urlDescargaPdf: `/api/v1/casilla/notificaciones/${fila.id}/documento/descargar`,
      hashIntegridadSha256: hashSha256,
      cvd,
      firmantes: Array.isArray(cuerpo.firmantes) ? cuerpo.firmantes : [],
    },
    acuse: fila.id_acuse
      ? {
          idAcuse: fila.id_acuse,
          idNotificacion: fila.id,
          numeroExpediente: cut,
          destinatario,
          timestampGeneracionIso: fila.acuse_sellado_tiempo
            ? isoString(fila.acuse_sellado_tiempo)
            : fechaDeposito,
          hashSha256Acuse: fila.acuse_hash_sha256 ?? hashSha256,
          cvdAcuse: `CVD-${anio}-ACU-${fila.id.slice(0, 6).toUpperCase()}-7B12`,
          entidadEmisora: cuerpo.entidadEmisora ?? 'IESTP Suiza',
          unidadEmisora,
          fechaEfectoLegal: fechaDeposito,
          plazoImpugnacionDiasHabiles,
          validezLegalMensaje:
            'Acuse Notificatorio Digital emitido conforme al Art. 20 del TUO de la Ley N° 27444 y Ley N° 29733.',
        }
      : null,
  };
}

export function crearRouterCasilla(pool: Pool): Router {
  const router = Router();

  function obtenerUsuarioId(req: Request): string {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) {
      throw new UnauthorizedError({ detail: 'Token de acceso no proporcionado.' });
    }
    try {
      const claims = verificarTokenAcceso(token);
      return claims.sub;
    } catch {
      throw new UnauthorizedError({ detail: 'Token de acceso inválido o caducado.' });
    }
  }

  function obtenerIdParam(req: Request): string {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : String(req.params.id ?? '');
    if (!UUID_REGEX.test(id)) {
      throw new NotFoundError({
        detail: `No existe la notificación de casilla con ID: ${id}`,
      });
    }
    return id;
  }

  async function obtenerNotificacionPropia(
    id: string,
    usuarioId: string,
    mensajeNoEncontrado: string,
  ): Promise<FilaNotificacionCasilla> {
    const resultado = await pool.query<FilaNotificacionCasilla>(
      `SELECT id, usuario_id, correo_destinatario, cut, asunto, tipo_acto,
              numero_documento, cuerpo, referencia, estado, fecha_deposito,
              fecha_lectura, hash_sha256, cvd, id_acuse, acuse_hash_sha256,
              acuse_sellado_tiempo, documento_url, creado_en
         FROM sigd_auth.notificacion_casilla
        WHERE id = $1::uuid`,
      [id],
    );

    if (resultado.rows.length === 0) {
      throw new NotFoundError({ detail: mensajeNoEncontrado });
    }

    const fila = resultado.rows[0]!;
    if (fila.usuario_id !== usuarioId) {
      throw new ForbiddenError({
        detail: 'No tiene permisos para acceder a esta notificación de casilla electrónica.',
      });
    }
    return fila;
  }

  async function obtenerDestinatario(usuarioId: string): Promise<DestinatarioCasilla | null> {
    const resultado = await pool.query<{
      nombre_completo: string | null;
      id_documento: string | null;
      tipo_documento: string | null;
      correo: string | null;
    }>(
      `SELECT COALESCE(pn.nombre_completo, pj.razon_social) AS nombre_completo,
              p.id_documento,
              CASE
                WHEN p.tipo = 'JURIDICA' THEN 'RUC'
                ELSE COALESCE(td.codigo, 'DNI')
              END AS tipo_documento,
              COALESCE(pn.correo, c.usuario) AS correo
         FROM sigd_auth.cuenta_usuario c
         JOIN sigd_auth.persona p ON p.id_persona = c.id_persona
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
         LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = p.id_persona
         LEFT JOIN sigd_auth.persona_documento_historial pdh ON pdh.id_persona = p.id_persona
         LEFT JOIN sigd_auth.tipos_documento td ON td.id_tipo_documento = pdh.tipo_documento
        WHERE c.id_usuario = $1::uuid
        ORDER BY pdh.fecha_registro DESC NULLS LAST
        LIMIT 1`,
      [usuarioId],
    );
    const fila = resultado.rows[0];
    if (!fila) return null;
    const tipoDocNorm =
      fila.tipo_documento === 'RUC' || fila.tipo_documento === 'CE' || fila.tipo_documento === 'DNI'
        ? fila.tipo_documento
        : 'DNI';
    return {
      nombresCompletos: fila.nombre_completo ?? null,
      numeroDocumento: fila.id_documento ?? null,
      tipoDocumento: tipoDocNorm,
      direccionCasilla: fila.correo ?? null,
    };
  }

  // #7 — GET /casilla/notificaciones y alias /casilla/bandeja
  const handlerBandeja = async (req: Request, res: Response) => {
    const query = consultaPaginadaSchema.parse(req.query);
    const usuarioId = obtenerUsuarioId(req);

    const condiciones: string[] = ['usuario_id = $1::uuid'];
    const valores: unknown[] = [usuarioId];

    if (query.estado !== 'TODOS') {
      if (query.estado === 'NOTIFICADO') {
        condiciones.push(`(id_acuse IS NOT NULL OR estado = 'NOTIFICADO')`);
      } else if (query.estado === 'LEIDO') {
        condiciones.push(`(estado = 'LEIDO' AND id_acuse IS NULL)`);
      } else {
        condiciones.push(`(estado IN ('NO_LEIDO', 'PENDIENTE') AND id_acuse IS NULL)`);
      }
    }

    if (query.tipo !== 'TODOS') {
      valores.push(query.tipo);
      condiciones.push(construirCondicionTipoSql(query.tipo, valores.length));
    }

    if (query.fechaInicio) {
      valores.push(query.fechaInicio);
      condiciones.push(`fecha_deposito >= $${valores.length}::date`);
    }

    if (query.fechaFin) {
      valores.push(query.fechaFin);
      condiciones.push(`fecha_deposito < ($${valores.length}::date + interval '1 day')`);
    }

    if (query.busqueda) {
      valores.push(`%${query.busqueda}%`);
      condiciones.push(
        `(asunto ILIKE $${valores.length} OR COALESCE(cut, '') ILIKE $${valores.length} OR COALESCE(numero_documento, '') ILIKE $${valores.length} OR tipo_acto ILIKE $${valores.length})`,
      );
    }

    const whereClausula = condiciones.join(' AND ');

    const countRes = await pool.query<{ total: string }>(
      `SELECT COUNT(*)::text as total FROM sigd_auth.notificacion_casilla WHERE ${whereClausula}`,
      valores,
    );
    const total = Number(countRes.rows[0]?.total ?? 0);

    const offset = (query.pagina - 1) * query.porPagina;
    const paginacionValores = [...valores, query.porPagina, offset];

    const itemsRes = await pool.query<FilaNotificacionCasilla>(
      `SELECT id, usuario_id, correo_destinatario, cut, asunto, tipo_acto,
              numero_documento, cuerpo, referencia, estado, fecha_deposito,
              fecha_lectura, hash_sha256, cvd, id_acuse, acuse_hash_sha256,
              acuse_sellado_tiempo, documento_url, creado_en
         FROM sigd_auth.notificacion_casilla
        WHERE ${whereClausula}
        ORDER BY fecha_deposito DESC
        LIMIT $${paginacionValores.length - 1} OFFSET $${paginacionValores.length}`,
      paginacionValores,
    );

    const notificaciones = itemsRes.rows.map((fila) => mapearNotificacion(fila));
    const totalPaginas = Math.ceil(total / query.porPagina) || 1;

    res.status(200).json({
      total,
      pagina: query.pagina,
      porPagina: query.porPagina,
      totalPaginas,
      notificaciones,
      data: notificaciones,
      meta: {
        currentPage: query.pagina,
        totalPages: totalPaginas,
        totalItems: total,
        itemsPerPage: query.porPagina,
        hasNextPage: query.pagina < totalPaginas,
        hasPreviousPage: query.pagina > 1,
        total,
        pagina: query.pagina,
        porPagina: query.porPagina,
        totalPaginas,
      },
    });
  };

  router.get('/casilla/notificaciones', handlerBandeja);
  router.get('/casilla/bandeja', handlerBandeja);

  // #8 — GET /casilla/notificaciones/:id
  router.get('/casilla/notificaciones/:id', async (req: Request, res: Response) => {
    const id = obtenerIdParam(req);
    const usuarioId = obtenerUsuarioId(req);
    const fila = await obtenerNotificacionPropia(
      id,
      usuarioId,
      `No existe la notificación de casilla con ID: ${id}`,
    );

    const destinatario = fila.id_acuse ? await obtenerDestinatario(usuarioId) : null;
    res.status(200).json(mapearNotificacion(fila, destinatario));
  });

  // #9 — PATCH /casilla/notificaciones/:id/lectura
  router.patch('/casilla/notificaciones/:id/lectura', async (req: Request, res: Response) => {
    const id = obtenerIdParam(req);
    const usuarioId = obtenerUsuarioId(req);
    await obtenerNotificacionPropia(
      id,
      usuarioId,
      `No existe la notificación de casilla para marcar lectura: ${id}`,
    );

    const resultado = await pool.query<FilaNotificacionCasilla>(
      `UPDATE sigd_auth.notificacion_casilla
          SET estado = CASE
                WHEN id_acuse IS NOT NULL OR estado = 'NOTIFICADO' THEN 'NOTIFICADO'
                ELSE 'LEIDO'
              END,
              fecha_lectura = COALESCE(fecha_lectura, now())
        WHERE id = $1::uuid AND usuario_id = $2::uuid
        RETURNING id, usuario_id, correo_destinatario, cut, asunto, tipo_acto,
                  numero_documento, cuerpo, referencia, estado, fecha_deposito,
                  fecha_lectura, hash_sha256, cvd, id_acuse, acuse_hash_sha256,
                  acuse_sellado_tiempo, documento_url, creado_en`,
      [id, usuarioId],
    );

    const filaActualizada = resultado.rows[0]!;
    const destinatario = filaActualizada.id_acuse ? await obtenerDestinatario(usuarioId) : null;
    const mapped = mapearNotificacion(filaActualizada, destinatario);

    res.status(200).json({
      ...mapped,
      idNotificacion: mapped.id,
      leidoEn: mapped.fechaLecturaIso,
    });
  });

  // #10 — POST /casilla/notificaciones/:id/acuse
  router.post('/casilla/notificaciones/:id/acuse', async (req: Request, res: Response) => {
    const id = obtenerIdParam(req);
    const usuarioId = obtenerUsuarioId(req);
    const notif = await obtenerNotificacionPropia(
      id,
      usuarioId,
      `No existe la notificación de casilla para emitir acuse: ${id}`,
    );

    const anio = new Date(isoString(notif.fecha_deposito)).getFullYear() || new Date().getFullYear();
    const destinatario = await obtenerDestinatario(usuarioId);

    // LPAG Art. 20: si ya cuenta con acuse emitido, preservar timestamp y hash inmutables.
    if (notif.id_acuse) {
      const selladoOriginalIso = notif.acuse_sellado_tiempo
        ? isoString(notif.acuse_sellado_tiempo)
        : isoString(notif.fecha_deposito);

      const hashAcuseExistente =
        notif.acuse_hash_sha256 ??
        crypto
          .createHash('sha256')
          .update(`${id}:${selladoOriginalIso}:IESTP-SUIZA-ACUSE-LEGAL`)
          .digest('hex');

      const mapped = mapearNotificacion(notif, destinatario);

      return res.status(200).json({
        success: true,
        message: 'Acuse digital legal existente recuperado sin mutación (Art. 20 LPAG - Inmutabilidad Fechado).',
        data: {
          ...mapped.acuse!,
          selladoTiempo: selladoOriginalIso,
          hashSha256: hashAcuseExistente,
          mensajeLegal: mapped.acuse!.validezLegalMensaje,
        },
        notificacionActualizada: mapped,
      });
    }

    const ahoraIso = new Date().toISOString();
    const hashAcuse = crypto
      .createHash('sha256')
      .update(`${id}:${ahoraIso}:IESTP-SUIZA-ACUSE-LEGAL`)
      .digest('hex');
    const idAcuse = `ACU-${anio}-${id.slice(0, 8).toUpperCase()}`;

    const updateRes = await pool.query<FilaNotificacionCasilla>(
      `UPDATE sigd_auth.notificacion_casilla
          SET id_acuse = $1,
              acuse_hash_sha256 = $2,
              acuse_sellado_tiempo = COALESCE(acuse_sellado_tiempo, now()),
              estado = 'NOTIFICADO',
              fecha_lectura = COALESCE(fecha_lectura, now())
        WHERE id = $3::uuid AND usuario_id = $4::uuid AND id_acuse IS NULL
        RETURNING id, usuario_id, correo_destinatario, cut, asunto, tipo_acto,
                  numero_documento, cuerpo, referencia, estado, fecha_deposito,
                  fecha_lectura, hash_sha256, cvd, id_acuse, acuse_hash_sha256,
                  acuse_sellado_tiempo, documento_url, creado_en`,
      [idAcuse, hashAcuse, id, usuarioId],
    );

    const filaActualizada =
      updateRes.rows[0] ??
      (await obtenerNotificacionPropia(id, usuarioId, `No existe la notificación de casilla: ${id}`));
    const mapped = mapearNotificacion(filaActualizada, destinatario);
    const selladoIso = mapped.acuse?.timestampGeneracionIso ?? ahoraIso;

    res.status(201).json({
      success: true,
      message: 'Acuse digital legal emitido y sellado exitosamente.',
      data: {
        ...mapped.acuse!,
        selladoTiempo: selladoIso,
        hashSha256: mapped.acuse?.hashSha256Acuse ?? hashAcuse,
        mensajeLegal: mapped.acuse?.validezLegalMensaje ?? '',
      },
      notificacionActualizada: mapped,
    });
  });

  // #11 — GET /casilla/estadisticas
  router.get('/casilla/estadisticas', async (req: Request, res: Response) => {
    const usuarioId = obtenerUsuarioId(req);

    const resultado = await pool.query<{
      no_leidas: string;
      total: string;
      leidos: string;
      notificados: string;
      urgentes: string;
    }>(
      `SELECT COUNT(*)::text AS total,
              COUNT(*) FILTER (WHERE estado IN ('NO_LEIDO', 'PENDIENTE') AND id_acuse IS NULL)::text AS no_leidas,
              COUNT(*) FILTER (WHERE estado = 'LEIDO' AND id_acuse IS NULL)::text AS leidos,
              COUNT(*) FILTER (WHERE id_acuse IS NOT NULL OR estado = 'NOTIFICADO')::text AS notificados,
              COUNT(*) FILTER (WHERE COALESCE(cuerpo->>'prioridad', 'NORMAL') IN ('URGENTE', 'ALTA') AND id_acuse IS NULL)::text AS urgentes
         FROM sigd_auth.notificacion_casilla
        WHERE usuario_id = $1::uuid`,
      [usuarioId],
    );

    const fila = resultado.rows[0];
    const noLeidas = Number(fila?.no_leidas ?? 0);
    const total = Number(fila?.total ?? 0);
    const leidosCount = Number(fila?.leidos ?? 0);
    const notificadosCount = Number(fila?.notificados ?? 0);
    const urgentesCount = Number(fila?.urgentes ?? 0);

    res.status(200).json({
      noLeidas,
      noLeidos: noLeidas,
      total,
      leidos: leidosCount,
      notificados: notificadosCount,
      urgentes: urgentesCount,
      ultimosMovimientos: total > 0 ? 1 : 0,
    });
  });

  // #12 — GET /casilla/notificaciones/:id/documento/descargar
  router.get('/casilla/notificaciones/:id/documento/descargar', async (req: Request, res: Response) => {
    const id = obtenerIdParam(req);
    const usuarioId = obtenerUsuarioId(req);
    const fila = await obtenerNotificacionPropia(
      id,
      usuarioId,
      `No existe la notificación de casilla con ID: ${id}`,
    );
    const destinatario = await obtenerDestinatario(usuarioId);
    const { buffer, nombreArchivo } = await generarPdfActoNotificado(pool, fila, destinatario);
    const nombreSeguro = nombreArchivo.replace(/["\r\n]/g, '');

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${nombreSeguro}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(buffer);
  });

  // #13 — GET /casilla/notificaciones/:id/acuse/descargar
  router.get('/casilla/notificaciones/:id/acuse/descargar', async (req: Request, res: Response) => {
    const id = obtenerIdParam(req);
    const usuarioId = obtenerUsuarioId(req);
    const fila = await obtenerNotificacionPropia(
      id,
      usuarioId,
      `No existe la notificación de casilla con ID: ${id}`,
    );

    if (!fila.id_acuse) {
      throw new ValidationError({
        message: 'Acuse no emitido.',
        invalidParams: [
          {
            name: 'idAcuse',
            reason: 'Debe confirmar y generar el acuse digital legal antes de descargar su cédula.',
          },
        ],
      });
    }

    const destinatario = await obtenerDestinatario(usuarioId);
    const buffer = await generarPdfAcuseLegal(fila, destinatario);
    const nombreSeguro = `ACUSE_LEGAL_${fila.id_acuse}.pdf`.replace(/["\r\n]/g, '');

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${nombreSeguro}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(buffer);
  });

  return router;
}

export default crearRouterCasilla;
