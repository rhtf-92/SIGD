import crypto from 'node:crypto';
import type { Request } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { AppError, ForbiddenError } from '../../shared/domain/errors/index.js';
import { extraerTokenBearer, verificarTokenAcceso } from '../../core/auth/jwt.service.js';
import { obtenerAutorizacionCuenta } from '../../core/auth/auth.guard.js';
import { TokenSeguimientoService } from './tokenSeguimiento.service.js';

export interface ResultadoAutorizacionDescarga {
  autorizado: boolean;
  motivo: 'TOKEN_SEGUIMIENTO' | 'SESION_RADICACION' | 'FUNCIONARIO_RBAC' | 'CIUDADANO_TITULAR';
  usuarioId?: string;
}

export interface ContextoDocumentoPrivado {
  ordenId?: string;
  ordenPersonaId?: string | null;
  ordenCiudadanoId?: string | null;
  sesionPublicaHash?: string | null;
}

const uuidSchema = z.string().uuid();

export function tieneCredencialDescargaPresente(req: Request): boolean {
  const tokenQuery = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  const trackingHeader = (req.get('X-SIGD-Public-Tracking-Token') || req.get('X-SIGD-Tracking-Token') || '').trim();
  const sesionQuery = typeof req.query.sesion === 'string' ? req.query.sesion.trim() : '';
  const sesionHeader = (req.get('X-SIGD-Public-Session') || req.get('X-SIGD-Constancia') || '').trim();
  const authQuery = typeof req.query.auth === 'string' ? req.query.auth.trim() : '';
  const authHeader = (req.get('authorization') || '').trim();
  return Boolean(tokenQuery || trackingHeader || sesionQuery || sesionHeader || authQuery || authHeader);
}

export async function verificarScopeOperadorDocumento(
  pool: Pool,
  idUsuario: string,
  contextoId: string | null,
  expedienteId?: string,
): Promise<boolean> {
  const expIdValido = expedienteId && uuidSchema.safeParse(expedienteId).success ? expedienteId : null;

  const { rows } = await pool.query<{ autorizado: boolean }>(
    `SELECT (
       -- 1. Alcance GLOBAL institucional vigente (no aplica a DOCENTE/CIUDADANO/ESTUDIANTE) o Tesorería operativa
       EXISTS (
         SELECT 1
           FROM sigd_org.usuario_rol ur
           JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
           JOIN sigd_org.rol_permiso rp ON rp.rol_id = r.rol_id
           JOIN sigd_org.permiso_sistema p ON p.permiso_id = rp.permiso_id
          WHERE ur.id_usuario = $1::uuid
            AND ($2::uuid IS NULL OR ur.id_usuario_rol = $2::uuid)
            AND ur.vigente_desde <= now()
            AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
            AND r.codigo NOT IN ('CIUDADANO', 'ESTUDIANTE', 'DOCENTE')
            AND (
              (p.codigo IN ('EXPEDIENTE_LEER', 'TRAMITE_LEER') AND p.ambito = 'GLOBAL' AND ur.area_id IS NULL)
              OR (r.codigo = 'TESORERO' AND p.codigo = 'TESORERIA_LEER' AND p.ambito = 'GLOBAL')
            )
       )
       -- 2. Alcance de ÁREA / UNIDAD estricto sobre el expediente en curso (roles o capacidades vigentes)
       OR (
         $3::uuid IS NOT NULL AND EXISTS (
           SELECT 1
             FROM sigd_tra.expediente e
             LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
             LEFT JOIN sigd_org.area a_exp ON a_exp.area_id::text = NULLIF(ultimo.area_actual_id, '')
             LEFT JOIN (
               SELECT DISTINCT ON (expediente_id) expediente_id, canal_ingreso, anulado
                 FROM sigd_tra.asiento_registro
                WHERE anulado = FALSE
                ORDER BY expediente_id, numero_registro ASC
             ) ar ON ar.expediente_id = e.expediente_id
            WHERE e.expediente_id = $3::uuid
              AND (
                EXISTS (
                  SELECT 1
                    FROM sigd_org.usuario_rol ur
                    JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
                    JOIN sigd_org.rol_permiso rp ON rp.rol_id = r.rol_id
                    JOIN sigd_org.permiso_sistema p ON p.permiso_id = rp.permiso_id
                    LEFT JOIN sigd_org.area a_op ON a_op.area_id = ur.area_id
                   WHERE ur.id_usuario = $1::uuid
                     AND ($2::uuid IS NULL OR ur.id_usuario_rol = $2::uuid)
                     AND ur.vigente_desde <= now()
                     AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
                     AND r.codigo NOT IN ('CIUDADANO', 'ESTUDIANTE', 'DOCENTE')
                     AND (
                       (
                         ur.area_id IS NOT NULL
                         AND p.codigo IN ('EXPEDIENTE_LEER', 'TRAMITE_LEER')
                         AND (
                           ur.area_id::text = NULLIF(ultimo.area_actual_id, '')
                           OR (p.ambito = 'UNIDAD' AND a_exp.path IS NOT NULL AND a_op.path IS NOT NULL AND a_exp.path <@ a_op.path)
                           OR (
                             NULLIF(ultimo.area_actual_id, '') IS NULL
                             AND ar.canal_ingreso IN ('MESA_PRESENCIAL', 'MESA_VIRTUAL')
                             AND ur.area_id = (SELECT area_id FROM sigd_org.area WHERE codigo = 'MP' LIMIT 1)
                           )
                         )
                       )
                       OR (
                         r.codigo = 'DIRECTOR'
                         AND p.codigo IN ('EXPEDIENTE_LEER', 'FIRMA_FIRMAR')
                         AND e.solicitante_id IS DISTINCT FROM (
                           SELECT cu_d.id_persona FROM sigd_auth.cuenta_usuario cu_d WHERE cu_d.id_usuario = $1::uuid LIMIT 1
                         )
                         AND EXISTS (
                           SELECT 1 FROM sigd_doc.resolucion res
                            WHERE res.expediente_id = e.expediente_id
                              AND res.estado IN ('EN_FIRMA', 'BORRADOR_PENDIENTE_FIRMA')
                         )
                       )
                     )
                )
                OR EXISTS (
                  SELECT 1
                    FROM sigd_org.usuario_capacidad uc
                    JOIN sigd_org.capacidad_sistema cs ON cs.id_capacidad = uc.id_capacidad AND cs.vigente = TRUE
                    JOIN sigd_org.capacidad_permiso cp ON cp.id_capacidad = cs.id_capacidad
                    JOIN sigd_org.permiso_sistema p ON p.permiso_id = cp.permiso_id
                   WHERE uc.id_usuario = $1::uuid
                     AND ($2::uuid IS NULL OR uc.id_usuario_capacidad = $2::uuid)
                     AND uc.activo = TRUE
                     AND uc.vigente_desde <= now()
                     AND (uc.vigente_hasta IS NULL OR uc.vigente_hasta > now())
                     AND p.codigo IN ('EXPEDIENTE_LEER', 'TRAMITE_LEER')
                     AND (
                       uc.area_id::text = NULLIF(ultimo.area_actual_id, '')
                       OR (
                         NULLIF(ultimo.area_actual_id, '') IS NULL
                         AND ar.canal_ingreso IN ('MESA_PRESENCIAL', 'MESA_VIRTUAL')
                         AND uc.area_id = (SELECT area_id FROM sigd_org.area WHERE codigo = 'MP' LIMIT 1)
                       )
                     )
                )
              )
         )
       )
       -- 3. Docente evaluador asignado formalmente al expediente específico
       OR (
         $3::uuid IS NOT NULL AND EXISTS (
           SELECT 1
             FROM sigd_org.usuario_rol ur
             JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
             JOIN sigd_rut.expediente_evaluador ee ON ee.id_usuario_docente = ur.id_usuario
            WHERE ur.id_usuario = $1::uuid
              AND ($2::uuid IS NULL OR ur.id_usuario_rol = $2::uuid)
              AND ur.vigente_desde <= now()
              AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
              AND r.codigo = 'DOCENTE'
              AND ee.expediente_id = $3::uuid
              AND ee.activo = TRUE
         )
       )
     ) AS autorizado`,
    [idUsuario, contextoId, expIdValido],
  );

  return rows[0]?.autorizado === true;
}

/**
 * Valida de forma estricta que la solicitud de descarga de un documento privado
 * (orden de pago PDF o comprobante de pago oficial) esté respaldada por:
 * 1. Token criptográfico de seguimiento público correspondiente al expediente.
 * 2. Hash de sesión de radicación pública correspondiente al expediente u orden.
 * 3. Token JWT de funcionario institucional con permisos y ámbito operativo vigente.
 * 4. Token JWT de titular (o vinculación aprobada) con correspondencia orden-expediente-solicitante.
 *
 * Si no se acredita autorización legítima, falla cerrado con HTTP 403 Forbidden.
 */
export async function exigirAutorizacionDescargaDocumento(
  req: Request,
  pool: Pool,
  codigoCut: string,
  expedienteId?: string,
  docContext?: ContextoDocumentoPrivado,
): Promise<ResultadoAutorizacionDescarga> {
  const cutLimpio = codigoCut.trim().toUpperCase();

  // 1. Canal Token de Seguimiento Público (Header o Query Param ?token=)
  const tokenQuery = typeof req.query.token === 'string' ? req.query.token : undefined;
  const trackingToken = req.get('X-SIGD-Public-Tracking-Token') || req.get('X-SIGD-Tracking-Token') || tokenQuery;

  if (trackingToken && trackingToken.trim()) {
    try {
      if (cutLimpio) {
        const tokenService = new TokenSeguimientoService(pool);
        const validacion = await tokenService.validarToken(pool, cutLimpio, trackingToken.trim());
        const correspondeExp = !expedienteId || validacion.expedienteId === expedienteId;
        if (validacion.valido && correspondeExp) {
          return { autorizado: true, motivo: 'TOKEN_SEGUIMIENTO' };
        }
      }
    } catch {
      // Si falla la validación del token, evaluar otros canales legítimos o denegar al final
    }
  }

  // 2. Canal Sesión Pública de Radicación (Header o Query Param ?sesion=)
  const sesionQuery = typeof req.query.sesion === 'string' ? req.query.sesion : undefined;
  const sesionToken = (
    req.get('X-SIGD-Public-Session') ||
    req.get('X-SIGD-Constancia') ||
    sesionQuery
  )?.trim();

  if (sesionToken && /^[0-9a-f]{64}$/i.test(sesionToken)) {
    try {
      const hash = crypto.createHash('sha256').update(sesionToken.toLowerCase()).digest('hex');

      if (docContext?.sesionPublicaHash && /^[0-9a-f]{64}$/i.test(docContext.sesionPublicaHash)) {
        if (crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(docContext.sesionPublicaHash.toLowerCase()))) {
          return { autorizado: true, motivo: 'SESION_RADICACION' };
        }
      }

      const expIdFiltro = expedienteId && uuidSchema.safeParse(expedienteId).success ? expedienteId : null;
      if (cutLimpio || expIdFiltro) {
        const publica = await pool.query<{ sesion_hash: string }>(
          `SELECT r.sesion_hash
             FROM sigd_tra.radicacion_publica r
             LEFT JOIN sigd_tra.expediente e USING (expediente_id)
             LEFT JOIN sigd_doc.expediente de ON de.expediente_id = r.expediente_id
            WHERE (
              ($1 <> '' AND (e.codigo_expediente = $1 OR de.codigo_expediente = $1))
              OR ($2::uuid IS NOT NULL AND r.expediente_id = $2::uuid)
            )
              AND r.respuesta IS NOT NULL
            LIMIT 1`,
          [cutLimpio, expIdFiltro],
        );

        if (publica.rows[0]?.sesion_hash && /^[0-9a-f]{64}$/i.test(publica.rows[0].sesion_hash)) {
          if (crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(publica.rows[0].sesion_hash.toLowerCase()))) {
            return { autorizado: true, motivo: 'SESION_RADICACION' };
          }
        }
      }
    } catch {
      // Continuar con verificación JWT
    }
  }

  // 3. Canal Usuario Autenticado (JWT Bearer en header Authorization o query ?auth=)
  const authQuery = typeof req.query.auth === 'string' ? req.query.auth : undefined;
  const authHeader = req.get('authorization') || (authQuery ? `Bearer ${authQuery}` : undefined);

  if (authHeader) {
    let contextoId: string | null = null;
    let idUsuario = '';
    let sesionId: string | null = null;
    let tokenVersion: number | null = null;
    try {
      const token = extraerTokenBearer(authHeader);
      if (token) {
        const identidad = verificarTokenAcceso(token);
        const contextoHeader = req.get('x-contexto-id')?.trim() || null;

        if (contextoHeader && identidad.ctx && contextoHeader !== identidad.ctx) {
          throw new AppError({
            status: 403,
            code: 'CONTEXT_HEADER_MISMATCH',
            message: 'Violación de seguridad: El encabezado x-contexto-id no coincide con el contexto activo firmado.',
          });
        }
        if (contextoHeader && !identidad.ctx) {
          throw new AppError({
            status: 403,
            code: 'CONTEXT_SELECTION_REQUIRED',
            message: 'Debe seleccionar un contexto mediante POST /api/v1/auth/seleccionar-contexto.',
          });
        }

        idUsuario = String(identidad.sub || '');
        contextoId = identidad.ctx ?? null;
        sesionId = identidad.sid ?? null;
        tokenVersion = identidad.tv ?? null;
      }
    } catch (err) {
      if (err instanceof AppError) throw err;
    }

    if (uuidSchema.safeParse(idUsuario).success) {
      const autorizacion = await obtenerAutorizacionCuenta(pool, idUsuario, contextoId, sesionId, tokenVersion);
      if (contextoId && autorizacion?.contextoRevocado) {
        throw new AppError({
          status: 403,
          code: 'CONTEXT_REVOKED',
          message: 'El contexto activo ha sido revocado o no se encuentra vigente.',
        });
      }

      // 3A. Operador institucional con ámbito verificado contra PostgreSQL
      if (autorizacion && !autorizacion.requiereSeleccionContexto) {
        const esOperadorAutorizado = await verificarScopeOperadorDocumento(pool, idUsuario, contextoId, expedienteId);
        if (esOperadorAutorizado) {
          return { autorizado: true, motivo: 'FUNCIONARIO_RBAC', usuarioId: idUsuario };
        }
      }

      // 3B. Titular legítimo o vinculación aprobada (con correspondencia orden-expediente-solicitante)
      const expIdValido = expedienteId && uuidSchema.safeParse(expedienteId).success ? expedienteId : null;
      const ordenPersonaValida =
        docContext?.ordenPersonaId && uuidSchema.safeParse(docContext.ordenPersonaId).success
          ? docContext.ordenPersonaId
          : null;
      const ordenCiudadanoValido =
        docContext?.ordenCiudadanoId && uuidSchema.safeParse(docContext.ordenCiudadanoId).success
          ? docContext.ordenCiudadanoId
          : null;

      let esTitularExpediente = false;
      if (cutLimpio || expIdValido) {
        const titularExp = await pool.query<{ autorizado: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM sigd_tra.expediente e
             JOIN sigd_auth.cuenta_usuario c ON c.id_persona = e.solicitante_id
            WHERE ($1 <> '' AND e.codigo_expediente = $1 OR $3::uuid IS NOT NULL AND e.expediente_id = $3::uuid)
              AND c.id_usuario = $2::uuid AND c.activo = TRUE
            UNION ALL
            SELECT 1 FROM sigd_tra.expediente e
            JOIN sigd_auth.cuenta_usuario c ON c.id_usuario = $2::uuid AND c.activo = TRUE
            WHERE ($1 <> '' AND e.codigo_expediente = $1 OR $3::uuid IS NOT NULL AND e.expediente_id = $3::uuid)
              AND e.solicitante_id = $2::uuid
            UNION ALL
            SELECT 1 FROM sigd_doc.expediente de
             JOIN sigd_auth.cuenta_usuario c ON c.id_persona = de.solicitante_id
            WHERE ($1 <> '' AND de.codigo_expediente = $1 OR $3::uuid IS NOT NULL AND de.expediente_id = $3::uuid)
              AND c.id_usuario = $2::uuid AND c.activo = TRUE
            UNION ALL
            SELECT 1 FROM sigd_doc.expediente de
            JOIN sigd_auth.cuenta_usuario c ON c.id_usuario = $2::uuid AND c.activo = TRUE
            WHERE ($1 <> '' AND de.codigo_expediente = $1 OR $3::uuid IS NOT NULL AND de.expediente_id = $3::uuid)
              AND de.solicitante_id = $2::uuid
            UNION ALL
            SELECT 1 FROM sigd_tra.vinculacion_expediente_cuenta vec
             JOIN sigd_tra.expediente e ON e.expediente_id = vec.expediente_id
             JOIN sigd_auth.cuenta_usuario c ON c.id_usuario = vec.id_usuario AND c.activo = TRUE
            WHERE ($1 <> '' AND e.codigo_expediente = $1 OR $3::uuid IS NOT NULL AND e.expediente_id = $3::uuid)
              AND vec.id_usuario = $2::uuid AND vec.estado = 'APROBADA'
           ) AS autorizado`,
          [cutLimpio, idUsuario, expIdValido],
        );
        esTitularExpediente = Boolean(titularExp.rows[0]?.autorizado);
      }

      if (esTitularExpediente) {
        if (docContext?.ordenId && (ordenPersonaValida || ordenCiudadanoValido)) {
          const coincideOrden = await pool.query<{ coincide: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM sigd_auth.cuenta_usuario c
                WHERE c.id_usuario = $1::uuid AND c.activo = TRUE
                  AND (
                    ($2::uuid IS NOT NULL AND c.id_persona = $2::uuid)
                    OR ($3::uuid IS NOT NULL AND c.id_usuario = $3::uuid)
                  )
               UNION ALL
               SELECT 1 FROM sigd_tra.vinculacion_expediente_cuenta vec
                WHERE vec.id_usuario = $1::uuid AND vec.expediente_id = $4::uuid AND vec.estado = 'APROBADA'
             ) AS coincide`,
            [idUsuario, ordenPersonaValida, ordenCiudadanoValido, expIdValido],
          );
          if (coincideOrden.rows[0]?.coincide) {
            return { autorizado: true, motivo: 'CIUDADANO_TITULAR', usuarioId: idUsuario };
          }
        } else {
          return { autorizado: true, motivo: 'CIUDADANO_TITULAR', usuarioId: idUsuario };
        }
      } else if (!cutLimpio && !expIdValido && docContext?.ordenId) {
        const titularOrdenSola = await pool.query<{ coincide: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM sigd_auth.cuenta_usuario c
              WHERE c.id_usuario = $1::uuid AND c.activo = TRUE
                AND (
                  ($2::uuid IS NOT NULL AND c.id_persona = $2::uuid)
                  OR ($3::uuid IS NOT NULL AND c.id_usuario = $3::uuid)
                )
           ) AS coincide`,
          [idUsuario, ordenPersonaValida, ordenCiudadanoValido],
        );
        if (titularOrdenSola.rows[0]?.coincide) {
          return { autorizado: true, motivo: 'CIUDADANO_TITULAR', usuarioId: idUsuario };
        }
      }
    }
  }

  // 4. Fail-closed ante ausencia o invalidez de credenciales
  throw new ForbiddenError({
    message: 'Se requiere el token seguro de seguimiento, la sesión de radicación o una cuenta autorizada para acceder a este documento privado.',
    detail: cutLimpio
      ? `El acceso al documento privado correspondiente al CUT ${cutLimpio} está protegido conforme a la Ley N° 29733. Ingrese con su token de seguimiento o inicie sesión.`
      : 'El acceso a este documento privado está protegido conforme a la Ley N° 29733.',
  });
}

export async function verificarScopeOperadorPorCut(
  pool: Pool,
  idUsuario: string,
  contextoId: string | null,
  cut: string,
): Promise<boolean> {
  const cutLimpio = cut.trim().toUpperCase();
  if (!cutLimpio) return false;
  const expRes = await pool.query<{ expediente_id: string }>(
    `SELECT COALESCE(te.expediente_id, de.expediente_id)::text AS expediente_id
       FROM sigd_tra.expediente te
       FULL OUTER JOIN sigd_doc.expediente de ON de.expediente_id = te.expediente_id
      WHERE (te.codigo_expediente = $1 AND te.estado <> 'ANULADO')
         OR de.codigo_expediente = $1
      LIMIT 1`,
    [cutLimpio],
  );
  const expId = expRes.rows[0]?.expediente_id;
  if (!expId) return false;
  return verificarScopeOperadorDocumento(pool, idUsuario, contextoId, expId);
}
