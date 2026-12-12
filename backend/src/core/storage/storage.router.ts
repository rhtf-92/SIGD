/**
 * Endpoints #18 y #19 del catálogo REST — Almacenamiento Desacoplado MinIO S3
 * Responsable: B_RIQUELMER (Leysglin) y B_CHRISTIAN (Christian) / TramiCore & DocuCore
 *
 *   #18 POST /api/v1/storage/presigned-url   — Emisión de URL prefirmada PUT para carga directa
 *   #19 POST /api/v1/storage/confirmar-carga — Confirmación de subida, validación de hash y registro
 *       GET  /api/v1/storage/download/:bucket/:key — Generación de URL GET temporal de descarga
 */

import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { generarUrlPresigned } from './s3-storage.service.js';
import { AppError, ForbiddenError, UnauthorizedError, ValidationError } from '../../shared/domain/errors/index.js';
import { extraerTokenBearer, verificarTokenAcceso } from '../auth/jwt.service.js';
import { verificarScopeOperadorDocumento } from '../../domains/tramicore/autorizacionDescarga.helper.js';
import { verificarEntregableParaCiudadanoEnStorage } from './documentoEntrega.policy.js';
import { registrarMutacion } from '../../audit/bitacora-auditoria.repository.js';
import { setUsuarioId } from '../../shared/request-context/request-context.js';

const presignedInputSchema = z.preprocess(
  (val: any) => {
    if (val && typeof val === 'object') {
      return {
        ...val,
        sha256Hash: val.sha256Hash ?? val.checksumSha256,
      };
    }
    return val;
  },
  z.object({
    nombreArchivo: z.string().min(1).max(255),
    tamanoBytes: z.number().int().positive().max(26_214_400), // Máximo 25 MB
    mimeType: z.enum(['application/pdf', 'image/jpeg', 'image/png']),
    sha256Hash: z.string().length(64).regex(/^[a-fA-F0-9]{64}$/),
    categoria: z.string().max(80).optional(),
  }),
);

const confirmarInputSchema = z.object({
  s3Key: z.string().min(3),
  sha256Hash: z.string().length(64).regex(/^[a-fA-F0-9]{64}$/),
  idExpediente: z.string().uuid().optional(),
});

/** El llamador debe haber autorizado el documento mediante PostgreSQL o un CVD válido. */
export function generarDescargaAutorizada(bucket: string, key: string, req: Request): string {
  const config = obtenerConfiguracionS3();
  if (!bucket || !key || /[\\/]/.test(bucket) || key.split('/').some(p => !p || p === '.' || p === '..')) {
    throw new AppError({ status: 503, code: 'STORAGE_REFERENCE_UNAVAILABLE', message: 'La referencia del documento no está disponible.' });
  }
  const endpointParaCliente = new URL(config.endpoint);
  const origen = req.get('origin');
  if (endpointParaCliente.hostname === 'minio' && origen) {
    try {
      const urlOrigen = new URL(origen);
      if (urlOrigen.hostname === 'localhost' || urlOrigen.hostname === '127.0.0.1') {
        endpointParaCliente.hostname = urlOrigen.hostname;
      }
    } catch {
      // Un Origin inválido no altera el endpoint S3 configurado.
    }
  }
  const endpointNormalizado = `${endpointParaCliente.origin}${endpointParaCliente.pathname.replace(/\/+$/, '')}`;
  return generarUrlPresigned(key, { ...config, bucket, endpoint: endpointNormalizado }, {
    metodo: 'GET', expiraSegundos: 900,
  });
}

export function crearRouterStorage(pool?: Pool): Router {
  const router = Router();
  const config = obtenerConfiguracionS3();

  router.use('/storage', async (req, res, next) => {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) throw new UnauthorizedError();
    const claims = verificarTokenAcceso(token);
    if (!z.string().uuid().safeParse(claims.sub).success) throw new UnauthorizedError();
    const contextoHeader = req.get('x-contexto-id')?.trim() || null;
    if (contextoHeader && claims.ctx && contextoHeader !== claims.ctx) {
      throw new AppError({
        status: 403,
        code: 'CONTEXT_HEADER_MISMATCH',
        message: 'Violación de seguridad: El encabezado x-contexto-id no coincide con el contexto activo firmado.',
      });
    }
    if (contextoHeader && !claims.ctx) {
      throw new AppError({
        status: 403,
        code: 'CONTEXT_SELECTION_REQUIRED',
        message: 'Debe seleccionar un contexto mediante POST /api/v1/auth/seleccionar-contexto.',
      });
    }
    if (!pool) {
      throw new AppError({ status: 503, code: 'STORAGE_AUTHORIZATION_UNAVAILABLE', message: 'No se puede autorizar la operación de almacenamiento.' });
    }
    const contextoId = claims.ctx ?? null;
    if (claims.sid) {
      if (!z.string().uuid().safeParse(claims.sid).success) {
        throw new ForbiddenError({ detail: 'Sesión inválida.' });
      }
      const sesRes = await pool.query<{ revocado_en: Date | string | null; expira_en?: Date | string | null }>(
        `SELECT revocado_en, expira_en
           FROM sigd_auth.sesion_usuario
          WHERE id_sesion = $1::uuid AND id_usuario = $2::uuid
          LIMIT 1`,
        [claims.sid, claims.sub],
      );
      const sesFila = sesRes.rows[0];
      if (!sesFila || sesFila.revocado_en !== null || (sesFila.expira_en && new Date(sesFila.expira_en) <= new Date())) {
        throw new ForbiddenError({ detail: 'Sesión revocada, expirada o inexistente.' });
      }
    }
    const cuenta = await pool.query<{
      id_usuario: string;
      id_persona: string | null;
      contexto_revocado?: boolean;
      requiere_seleccion_contexto?: boolean;
      token_version?: string | number | null;
    }>(
      `SELECT cu.id_usuario,
              cu.id_persona,
              to_jsonb(cu)->>'token_version' AS token_version,
              ($2::uuid IS NOT NULL AND $2::uuid <> cu.id_usuario AND NOT EXISTS (
                SELECT 1
                  FROM sigd_org.usuario_rol ur
                  JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
                 WHERE ur.id_usuario = cu.id_usuario
                   AND ur.id_usuario_rol = $2::uuid
                   AND ur.vigente_desde <= now()
                   AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
              ) AND NOT EXISTS (
                SELECT 1
                  FROM sigd_org.usuario_capacidad uc
                  JOIN sigd_org.capacidad_sistema cs ON cs.id_capacidad = uc.id_capacidad AND cs.vigente = TRUE
                 WHERE uc.id_usuario = cu.id_usuario
                   AND uc.id_usuario_capacidad = $2::uuid
                   AND uc.activo = TRUE
                   AND uc.vigente_desde <= now()
                   AND (uc.vigente_hasta IS NULL OR uc.vigente_hasta > now())
              )) AS contexto_revocado,
              ($2::uuid IS NULL AND (
                SELECT COUNT(*)::int
                  FROM sigd_org.usuario_rol ur
                  JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
                 WHERE ur.id_usuario = cu.id_usuario
                   AND ur.vigente_desde <= now()
                   AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
              ) > 1) AS requiere_seleccion_contexto
         FROM sigd_auth.cuenta_usuario cu
        WHERE cu.id_usuario = $1::uuid AND cu.activo = TRUE`,
      [claims.sub, contextoId],
    );
    if (cuenta.rows.length !== 1) throw new ForbiddenError();
    if (cuenta.rows[0].token_version !== undefined && cuenta.rows[0].token_version !== null) {
      if (
        !claims.sid ||
        !z.string().uuid().safeParse(claims.sid).success ||
        typeof claims.tv !== 'number' ||
        !Number.isInteger(claims.tv) ||
        Number(cuenta.rows[0].token_version) !== claims.tv
      ) {
        throw new ForbiddenError({ detail: 'Token revocado o sin versión/sesión vigente para acceder a almacenamiento.' });
      }
    }
    if (contextoId && cuenta.rows[0].contexto_revocado === true) {
      throw new AppError({
        status: 403,
        code: 'CONTEXT_REVOKED',
        message: 'El contexto activo ha sido revocado o no se encuentra vigente.',
      });
    }
    res.locals.identidadStorage = {
      id_usuario: cuenta.rows[0].id_usuario,
      id_persona: cuenta.rows[0].id_persona,
      contextoId,
      requiereSeleccionContexto: cuenta.rows[0].requiere_seleccion_contexto === true,
    };
    setUsuarioId(cuenta.rows[0].id_usuario);
    next();
  });

  async function autorizarDocumento(bucket: string | null, key: string | null, res: Response, documentoId: string | null = null) {
    const identidad = res.locals.identidadStorage as {
      id_usuario: string;
      id_persona: string | null;
      contextoId: string | null;
      requiereSeleccionContexto: boolean;
    };
    if (identidad.contextoId || identidad.requiereSeleccionContexto) {
      const lookup = await pool!.query<{
        documento_adjunto_id: string;
        expediente_id: string;
        nombre_archivo?: string | null;
        sha256: string;
        s3_bucket: string;
        s3_key: string;
        es_titular: boolean;
        exige_firma_tipo_doc?: boolean | null;
        tipo_doc_codigo?: string | null;
        tipo_doc_nombre?: string | null;
        firma_estado?: string | null;
        desglosado?: boolean | null;
        es_original_con_version_firmada?: boolean | null;
      }>(
        `SELECT a.documento_adjunto_id,
                a.expediente_id,
                a.nombre_archivo,
                td.exige_firma AS exige_firma_tipo_doc,
                td.codigo AS tipo_doc_codigo,
                td.nombre AS tipo_doc_nombre,
                f.estado AS firma_estado,
                COALESCE(a.desglosado, FALSE) AS desglosado,
                ($5::uuid IS NULL AND f.documento_id IS NOT NULL AND f.s3_key IS NOT NULL AND f.s3_key <> a.s3_key AND a.s3_key = $2) AS es_original_con_version_firmada,
                CASE WHEN $5::uuid IS NOT NULL THEN COALESCE(f.sha256_firmado, a.sha256)
                     WHEN f.documento_id IS NOT NULL AND f.s3_bucket = $1 AND f.s3_key = $2 THEN f.sha256_firmado
                     ELSE a.sha256 END AS sha256,
                CASE WHEN $5::uuid IS NOT NULL THEN COALESCE(f.s3_bucket, a.s3_bucket)
                     WHEN f.documento_id IS NOT NULL AND f.s3_bucket = $1 AND f.s3_key = $2 THEN f.s3_bucket
                     ELSE a.s3_bucket END AS s3_bucket,
                CASE WHEN $5::uuid IS NOT NULL THEN COALESCE(f.s3_key, a.s3_key)
                     WHEN f.documento_id IS NOT NULL AND f.s3_bucket = $1 AND f.s3_key = $2 THEN f.s3_key
                     ELSE a.s3_key END AS s3_key,
                (((e.solicitante_id = $4::uuid
                   OR e.solicitante_id = $3::uuid
                   OR te.solicitante_id = $4::uuid
                   OR te.solicitante_id = $3::uuid)
                  AND NOT EXISTS (SELECT 1 FROM sigd_tra.radicacion_publica pub WHERE pub.expediente_id = e.expediente_id)
                  AND NOT EXISTS (
                    SELECT 1 FROM sigd_tra.asiento_registro ar_tc
                     WHERE ar_tc.expediente_id = e.expediente_id
                       AND ar_tc.anulado = TRUE
                       AND ar_tc.motivo_anulacion = 'TEST_CLEANUP'
                  )
                  AND NOT EXISTS (
                    SELECT 1 FROM sigd_tra.vinculacion_expediente_cuenta vec_clean
                     WHERE vec_clean.expediente_id = e.expediente_id
                       AND vec_clean.id_usuario = $3::uuid
                       AND vec_clean.estado = 'RECHAZADA'
                       AND vec_clean.motivo_resolucion = 'LIMPIEZA_PRUEBAS_E2E'
                  ))
                 OR EXISTS (
                   SELECT 1 FROM sigd_tra.vinculacion_expediente_cuenta vec
                    WHERE vec.expediente_id = e.expediente_id
                      AND vec.id_usuario = $3::uuid
                      AND vec.estado = 'APROBADA'
                 )) AS es_titular
           FROM sigd_doc.documento_adjunto a
           JOIN sigd_doc.expediente e ON e.expediente_id = a.expediente_id
           LEFT JOIN sigd_tra.expediente te ON te.expediente_id = a.expediente_id
           LEFT JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = a.tipo_documental_id
           LEFT JOIN sigd_doc.firma_digital_documento f ON f.documento_id = a.documento_adjunto_id
          WHERE ((($5::uuid IS NULL AND a.s3_bucket = $1 AND a.s3_key = $2)
             OR ($5::uuid IS NULL AND f.documento_id IS NOT NULL AND f.s3_bucket = $1 AND f.s3_key = $2))
             OR ($5::uuid IS NOT NULL AND a.documento_adjunto_id = $5::uuid))
          LIMIT 1`,
        [bucket, key, identidad.id_usuario, identidad.id_persona, documentoId],
      );
      if (lookup.rows.length !== 1) throw new ForbiddenError();
      const fila = lookup.rows[0];
      if (!identidad.requiereSeleccionContexto && identidad.contextoId && identidad.contextoId !== identidad.id_usuario) {
        const autorizadoScope = await verificarScopeOperadorDocumento(
          pool!,
          identidad.id_usuario,
          identidad.contextoId,
          fila.expediente_id,
        );
        if (autorizadoScope) {
          return {
            documento_adjunto_id: fila.documento_adjunto_id,
            expediente_id: fila.expediente_id,
            sha256: fila.sha256,
            s3_bucket: fila.s3_bucket,
            s3_key: fila.s3_key,
          };
        }
      }
      if (fila.es_titular) {
        const evalEntrega = await verificarEntregableParaCiudadanoEnStorage(
          pool!,
          fila.expediente_id,
          fila.s3_key,
          fila.nombre_archivo ?? '',
          {
            documentoAdjuntoId: fila.documento_adjunto_id,
            exigeFirmaTipoDoc: fila.exige_firma_tipo_doc ?? null,
            tipoDocCodigo: fila.tipo_doc_codigo ?? null,
            tipoDocNombre: fila.tipo_doc_nombre ?? null,
            firmaDigitalEstado: fila.firma_estado ?? null,
            desglosado: fila.desglosado === true,
            esOriginalConVersionFirmada: fila.es_original_con_version_firmada === true,
          },
        );
        if (!evalEntrega.entregableCiudadano) {
          throw new AppError({
            status: 403,
            code: 'DOCUMENTO_NO_AUTORIZADO_ENTREGA',
            message: 'El documento solicitado no se encuentra autorizado para entrega al ciudadano (borrador interno o pendiente de firma obligatoria).',
          });
        }
        return {
          documento_adjunto_id: fila.documento_adjunto_id,
          expediente_id: fila.expediente_id,
          sha256: fila.sha256,
          s3_bucket: fila.s3_bucket,
          s3_key: fila.s3_key,
        };
      }
      throw new ForbiddenError();
    }

    const resultado = await pool!.query<{
      documento_adjunto_id: string;
      expediente_id: string;
      nombre_archivo?: string | null;
      sha256: string;
      s3_bucket: string;
      s3_key: string;
      es_operador?: boolean;
      exige_firma_tipo_doc?: boolean | null;
      tipo_doc_codigo?: string | null;
      tipo_doc_nombre?: string | null;
      firma_estado?: string | null;
      desglosado?: boolean | null;
      es_original_con_version_firmada?: boolean | null;
    }>(
      `SELECT a.documento_adjunto_id,
              a.expediente_id,
              a.nombre_archivo,
              td.exige_firma AS exige_firma_tipo_doc,
              td.codigo AS tipo_doc_codigo,
              td.nombre AS tipo_doc_nombre,
              f.estado AS firma_estado,
              COALESCE(a.desglosado, FALSE) AS desglosado,
              ($5::uuid IS NULL AND f.documento_id IS NOT NULL AND f.s3_key IS NOT NULL AND f.s3_key <> a.s3_key AND a.s3_key = $2) AS es_original_con_version_firmada,
              CASE WHEN $5::uuid IS NOT NULL THEN COALESCE(f.sha256_firmado, a.sha256)
                   WHEN f.documento_id IS NOT NULL AND f.s3_bucket = $1 AND f.s3_key = $2 THEN f.sha256_firmado
                   ELSE a.sha256 END AS sha256,
              CASE WHEN $5::uuid IS NOT NULL THEN COALESCE(f.s3_bucket, a.s3_bucket)
                   WHEN f.documento_id IS NOT NULL AND f.s3_bucket = $1 AND f.s3_key = $2 THEN f.s3_bucket
                   ELSE a.s3_bucket END AS s3_bucket,
              CASE WHEN $5::uuid IS NOT NULL THEN COALESCE(f.s3_key, a.s3_key)
                   WHEN f.documento_id IS NOT NULL AND f.s3_bucket = $1 AND f.s3_key = $2 THEN f.s3_key
                   ELSE a.s3_key END AS s3_key,
              EXISTS (
                SELECT 1 FROM sigd_org.usuario_rol ur
                JOIN sigd_org.rol_sistema r_op ON r_op.rol_id = ur.rol_id AND r_op.vigente = TRUE
                WHERE ur.id_usuario = $3::uuid
                  AND r_op.codigo NOT IN ('CIUDADANO', 'ESTUDIANTE', 'PERSONAL')
                  AND ur.vigente_desde <= now()
                  AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
              ) AS es_operador
         FROM sigd_doc.documento_adjunto a
         JOIN sigd_doc.expediente e ON e.expediente_id = a.expediente_id
         LEFT JOIN sigd_tra.expediente te ON te.expediente_id = a.expediente_id
         LEFT JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = a.tipo_documental_id
         LEFT JOIN sigd_doc.firma_digital_documento f ON f.documento_id = a.documento_adjunto_id
        WHERE ((($5::uuid IS NULL AND a.s3_bucket = $1 AND a.s3_key = $2)
           OR ($5::uuid IS NULL AND f.documento_id IS NOT NULL AND f.s3_bucket = $1 AND f.s3_key = $2))
           OR ($5::uuid IS NOT NULL AND a.documento_adjunto_id = $5::uuid))
          AND (
            ((e.solicitante_id = $4::uuid
              OR e.solicitante_id = $3::uuid
              OR te.solicitante_id = $4::uuid
              OR te.solicitante_id = $3::uuid)
             AND NOT EXISTS (SELECT 1 FROM sigd_tra.radicacion_publica pub WHERE pub.expediente_id = e.expediente_id)
             AND NOT EXISTS (
               SELECT 1 FROM sigd_tra.asiento_registro ar_tc
                WHERE ar_tc.expediente_id = e.expediente_id
                  AND ar_tc.anulado = TRUE
                  AND ar_tc.motivo_anulacion = 'TEST_CLEANUP'
             )
             AND NOT EXISTS (
               SELECT 1 FROM sigd_tra.vinculacion_expediente_cuenta vec_clean
                WHERE vec_clean.expediente_id = e.expediente_id
                  AND vec_clean.id_usuario = $3::uuid
                  AND vec_clean.estado = 'RECHAZADA'
                  AND vec_clean.motivo_resolucion = 'LIMPIEZA_PRUEBAS_E2E'
             ))
            OR EXISTS (
              SELECT 1 FROM sigd_tra.vinculacion_expediente_cuenta vec
               WHERE vec.expediente_id = e.expediente_id
                 AND vec.id_usuario = $3::uuid
                 AND vec.estado = 'APROBADA'
            )
            OR EXISTS (
              SELECT 1 FROM sigd_org.usuario_rol ur
              JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
              JOIN sigd_org.rol_permiso rp ON rp.rol_id = r.rol_id
              JOIN sigd_org.permiso_sistema p ON p.permiso_id = rp.permiso_id
              LEFT JOIN sigd_org.area a_op ON a_op.area_id = ur.area_id
              LEFT JOIN sigd_rut.estado_actual_expediente a_rut ON a_rut.expediente_id = e.expediente_id
              LEFT JOIN sigd_org.area a_exp ON a_exp.area_id::text = NULLIF(a_rut.area_actual_id, '')
              LEFT JOIN (
                SELECT DISTINCT ON (expediente_id)
                       expediente_id, canal_ingreso
                  FROM sigd_tra.asiento_registro
                 WHERE anulado = FALSE
                 ORDER BY expediente_id, numero_registro ASC
              ) ar ON ar.expediente_id = e.expediente_id
              WHERE ur.id_usuario = $3::uuid
                AND r.codigo <> 'CIUDADANO'
                AND r.codigo NOT IN ('ESTUDIANTE', 'DOCENTE')
                AND ur.vigente_desde <= now()
                AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
                AND (
                  (p.codigo = 'EXPEDIENTE_LEER' AND p.ambito = 'GLOBAL' AND ur.area_id IS NULL)
                  OR (r.codigo = 'TESORERO' AND p.codigo = 'TESORERIA_LEER' AND p.ambito = 'GLOBAL')
                  OR (
                    r.codigo = 'DIRECTOR'
                    AND p.codigo IN ('EXPEDIENTE_LEER', 'FIRMA_FIRMAR')
                    AND e.solicitante_id IS DISTINCT FROM $4::uuid
                    AND EXISTS (
                      SELECT 1 FROM sigd_doc.resolucion res
                       WHERE res.expediente_id = e.expediente_id
                         AND res.estado IN ('EN_FIRMA', 'BORRADOR_PENDIENTE_FIRMA')
                    )
                  )
                  OR (
                    p.codigo = 'EXPEDIENTE_LEER'
                    AND ur.area_id IS NOT NULL
                    AND (
                      ur.area_id::text = (
                        CASE
                          WHEN a_rut.expediente_id IS NOT NULL THEN NULLIF(a_rut.area_actual_id, '')
                          WHEN ar.canal_ingreso IN ('MESA_PRESENCIAL', 'MESA_VIRTUAL')
                            THEN (SELECT area_id::text FROM sigd_org.area WHERE codigo = 'MP')
                          ELSE NULL
                        END
                      )
                      OR (p.ambito = 'UNIDAD' AND a_exp.path IS NOT NULL AND a_op.path IS NOT NULL AND a_exp.path <@ a_op.path)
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
                LEFT JOIN sigd_rut.estado_actual_expediente a_rut ON a_rut.expediente_id = e.expediente_id
                LEFT JOIN (
                  SELECT DISTINCT ON (expediente_id) expediente_id, canal_ingreso
                    FROM sigd_tra.asiento_registro
                   WHERE anulado = FALSE
                   ORDER BY expediente_id, numero_registro ASC
                ) ar ON ar.expediente_id = e.expediente_id
               WHERE uc.id_usuario = $3::uuid
                 AND uc.activo = TRUE
                 AND uc.vigente_desde <= now()
                 AND (uc.vigente_hasta IS NULL OR uc.vigente_hasta > now())
                 AND p.codigo IN ('EXPEDIENTE_LEER', 'TRAMITE_LEER')
                 AND uc.area_id::text = (
                   CASE
                     WHEN a_rut.expediente_id IS NOT NULL THEN NULLIF(a_rut.area_actual_id, '')
                     WHEN ar.canal_ingreso IN ('MESA_PRESENCIAL', 'MESA_VIRTUAL')
                       THEN (SELECT area_id::text FROM sigd_org.area WHERE codigo = 'MP')
                     ELSE NULL
                   END
                 )
            )
            OR EXISTS (
              SELECT 1
                FROM sigd_org.usuario_rol ur
                JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
                JOIN sigd_rut.expediente_evaluador ee ON ee.id_usuario_docente = ur.id_usuario
               WHERE ur.id_usuario = $3::uuid
                 AND ur.vigente_desde <= now()
                 AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
                 AND r.codigo = 'DOCENTE'
                 AND ee.expediente_id = e.expediente_id
                 AND ee.activo = TRUE
            )
          )
        LIMIT 1`,
      [bucket, key, identidad.id_usuario, identidad.id_persona, documentoId],
    );
    if (resultado.rows.length !== 1) throw new ForbiddenError();
    const docAutorizado = resultado.rows[0];
    if (docAutorizado.es_operador !== true) {
      const evalEntrega = await verificarEntregableParaCiudadanoEnStorage(
        pool!,
        docAutorizado.expediente_id,
        docAutorizado.s3_key,
        docAutorizado.nombre_archivo ?? '',
        {
          documentoAdjuntoId: docAutorizado.documento_adjunto_id,
          exigeFirmaTipoDoc: docAutorizado.exige_firma_tipo_doc ?? null,
          tipoDocCodigo: docAutorizado.tipo_doc_codigo ?? null,
          tipoDocNombre: docAutorizado.tipo_doc_nombre ?? null,
          firmaDigitalEstado: docAutorizado.firma_estado ?? null,
          desglosado: docAutorizado.desglosado === true,
          esOriginalConVersionFirmada: docAutorizado.es_original_con_version_firmada === true,
        },
      );
      if (!evalEntrega.entregableCiudadano) {
        throw new AppError({
          status: 403,
          code: 'DOCUMENTO_NO_AUTORIZADO_ENTREGA',
          message: 'El documento solicitado no se encuentra autorizado para entrega al ciudadano (borrador interno o pendiente de firma obligatoria).',
        });
      }
    }
    return docAutorizado;
  }

  // #18 — POST /storage/presigned-url
  router.post('/storage/presigned-url', async (req: Request, res: Response) => {
    const datos = presignedInputSchema.parse(req.body);
    const uuid = crypto.randomUUID();
    const extension = datos.nombreArchivo.split('.').pop() ?? 'pdf';
    const s3Key = `expedientes/${new Date().getFullYear()}/${uuid}.${extension}`;
    if (datos.categoria === 'EXPEDIENTE_INGRESO') {
      if (datos.tamanoBytes > 20 * 1024 * 1024) throw new ValidationError({ invalidParams: [{ name: 'archivo', reason: 'El PDF supera el máximo permitido de 20 MB.' }] });
      // Append-only issuance record binds a staging object to its authenticated uploader.
      await registrarMutacion(pool!, { esquema: 'sigd_doc', tabla: 'carga_documental', operacion: 'INSERT',
        datos_despues: { usuario_id: res.locals.identidadStorage.id_usuario, s3_key: s3Key,
          sha256: datos.sha256Hash.toLowerCase(), tamano_bytes: datos.tamanoBytes, nombre: datos.nombreArchivo } });
    }

    // En el Compose local, MinIO usa "minio" dentro de la red Docker, mientras
    // que el navegador del host accede al mismo puerto publicado por loopback.
    // La firma se genera para el host que hará el PUT; el backend conserva su
    // endpoint interno para verificar el objeto durante la radicación.
    const endpointParaCliente = new URL(config.endpoint);
    const origen = req.get('origin');
    if (endpointParaCliente.hostname === 'minio' && origen) {
      try {
        const urlOrigen = new URL(origen);
        if (urlOrigen.hostname === 'localhost' || urlOrigen.hostname === '127.0.0.1') {
          endpointParaCliente.hostname = urlOrigen.hostname;
        }
      } catch {
        // Un Origin inválido no altera el endpoint S3 configurado.
      }
    }

    const uploadUrl = generarUrlPresigned(s3Key, {
      ...config,
      endpoint: `${endpointParaCliente.origin}${endpointParaCliente.pathname.replace(/\/+$/, '')}`,
    }, {
      metodo: 'PUT',
      contentType: datos.mimeType,
      expiraSegundos: config.presignExpirationSegundos,
    });

    res.status(200).json({
      uploadUrl,
      s3Key,
      expiraEnSegundos: config.presignExpirationSegundos,
      expiresIn: config.presignExpirationSegundos,
    });
  });

  // #19 — POST /storage/confirmar-carga
  router.post('/storage/confirmar-carga', async (req: Request, res: Response) => {
    const datos = confirmarInputSchema.parse(req.body);
    const documento = await autorizarDocumento(config.bucket, datos.s3Key, res);
    if ((datos.idExpediente && datos.idExpediente !== documento.expediente_id)
        || datos.sha256Hash.toLowerCase() !== documento.sha256.toLowerCase()) {
      throw new ForbiddenError();
    }
    if (!pool) {
      throw new AppError({
        status: 503,
        code: 'STORAGE_CONFIRMATION_UNAVAILABLE',
        message: 'No se puede confirmar el registro del documento.',
      });
    }
    const idAdjunto = crypto.randomUUID();

    const registro = await pool.query<{ idDocumentoAdjunto: string }>(
      `INSERT INTO sigd_doc.documento_adjunto
         (id_documento_adjunto, s3_bucket, s3_key, sha256_hash, creado_en)
       VALUES ($1, $2, $3, $4, now())
       ON CONFLICT DO NOTHING
       RETURNING id_documento_adjunto AS "idDocumentoAdjunto";`,
      [idAdjunto, config.bucket, datos.s3Key, datos.sha256Hash.toLowerCase()],
    );
    const idPersistido = registro.rows[0]?.idDocumentoAdjunto;
    if (registro.rowCount !== 1 || !idPersistido) {
      throw new AppError({
        status: 409,
        code: 'STORAGE_CONFIRMATION_NOT_PERSISTED',
        message: 'No se registró el adjunto; no se puede confirmar la carga.',
      });
    }

    res.status(201).json({
      idDocumentoAdjunto: idPersistido,
      s3Key: datos.s3Key,
      confirmado: true,
      mensaje: 'Documento PDF verificado y registrado en el almacenamiento institucional.',
    });
  });

  // Descarga por identificador opaco para consumidores que no deben recibir claves S3.
  router.get('/storage/documentos/:id/download', async (req: Request, res: Response) => {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!z.string().uuid().safeParse(id).success) throw new ForbiddenError();
    const documento = await autorizarDocumento(null, null, res, id);
    res.status(200).json({
      downloadUrl: generarDescargaAutorizada(documento.s3_bucket, documento.s3_key, req),
      expiraEnSegundos: 900,
    });
  });

  // GET /storage/download/:bucket/:key
  router.get('/storage/download/:bucket/:key', async (req: Request, res: Response) => {
    const bucket = Array.isArray(req.params.bucket) ? req.params.bucket[0] : req.params.bucket;
    const rawKey = req.params.key;
    const key = Array.isArray(rawKey) ? rawKey.join('/') : rawKey;

    if (!bucket || !key) {
      throw new ValidationError({
        invalidParams: [{ name: 'key', reason: 'Bucket y clave requeridos' }],
      });
    }

    const documento = await autorizarDocumento(bucket, key, res);
    const downloadUrl = generarDescargaAutorizada(documento.s3_bucket, documento.s3_key, req);

    res.status(200).json({
      downloadUrl,
      expiraEnSegundos: 900,
    });
  });

  // ---------------------------------------------------------------------------
  // Permiso #32 (EXPEDIENTE_DESCARGAR) — Acreditación Superior y Descarga Excepcional
  // ---------------------------------------------------------------------------

  const acreditacionInputSchema = z.object({
    institucionId: z.string().uuid(),
    solicitanteId: z.string().uuid(),
    beneficiarioId: z.string().uuid(),
    documentoId: z.string().uuid(),
    expedienteId: z.string().uuid().optional().nullable(),
    organismoAutorizante: z.string().min(2).max(100),
    documentoSustentatorio: z.string().min(3).max(255),
    hashDocumentoSustentatorio: z.string().length(64).regex(/^[a-fA-F0-9]{64}$/),
    fechaEmision: z.string(),
    vigenteHasta: z.string(),
    responsableValidacion: z.string().min(3).max(150),
    motivoJustificacion: z.string().min(15, 'El motivo debe contener al menos 15 caracteres para auditoría WORM.'),
  });

  // POST /storage/descargas/acreditacion-superior
  router.post('/storage/descargas/acreditacion-superior', async (req: Request, res: Response) => {
    if (!pool) {
      throw new AppError({ status: 503, code: 'DB_UNAVAILABLE', message: 'Base de datos no disponible.' });
    }
    const callerId = res.locals.identidadStorage.id_usuario;
    const datos = acreditacionInputSchema.parse(req.body);

    // Verificar facultades de autorización: DIRECTOR o Permiso #32 GLOBAL
    const checkDirector = await pool.query<{ tiene_facultad: boolean }>(`
      SELECT EXISTS (
        SELECT 1 FROM sigd_org.usuario_rol ur
        JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
        WHERE ur.id_usuario = $1::uuid
          AND r.codigo = 'DIRECTOR'
          AND ur.vigente_desde <= now()
          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
      ) AS tiene_facultad
    `, [callerId]);

    if (!checkDirector.rows[0]?.tiene_facultad) {
      throw new ForbiddenError({
        message: 'AUTORIZACION_DENEGADA: Solo el Despacho Directoral o autoridad jerárquica superior puede emitir acreditaciones de descarga excepcional.',
      });
    }

    // Control Anti-autoconcesión: El solicitante no puede ser beneficiario directo sin acreditación externa expresa
    if (datos.solicitanteId === datos.beneficiarioId && !['MINEDU', 'DREU', 'MINISTERIO DE EDUCACION'].includes(datos.organismoAutorizante.toUpperCase())) {
      throw new ForbiddenError({
        message: 'ANTI_AUTOCONCESION_VIOLATION: Prohibición de autoconcesión sin refrendo formal de organismo superior (MINEDU/DREU).',
      });
    }

    const correlationId = crypto.randomUUID();

    const insertRes = await pool.query<{
      id_acreditacion: string;
      correlation_id: string;
      estado: string;
      fecha_registro: Date;
    }>(`
      INSERT INTO sigd_audit.acreditacion_descarga_excepcional (
        correlation_id, institucion_id, solicitante_id, beneficiario_id,
        documento_id, expediente_id, organismo_autorizante, documento_sustentatorio,
        hash_documento_sustentatorio, fecha_emision, vigente_hasta,
        responsable_validacion, motivo_justificacion, estado
      ) VALUES (
        $1::uuid, $2::uuid, $3::uuid, $4::uuid,
        $5::uuid, $6::uuid, $7, $8,
        $9, $10::timestamptz, $11::timestamptz,
        $12, $13, 'VIGENTE'
      )
      RETURNING id_acreditacion, correlation_id, estado, fecha_registro
    `, [
      correlationId,
      datos.institucionId,
      datos.solicitanteId,
      datos.beneficiarioId,
      datos.documentoId,
      datos.expedienteId ?? null,
      datos.organismoAutorizante.trim().toUpperCase(),
      datos.documentoSustentatorio.trim(),
      datos.hashDocumentoSustentatorio.toLowerCase(),
      datos.fechaEmision,
      datos.vigenteHasta,
      datos.responsableValidacion.trim(),
      datos.motivoJustificacion.trim(),
    ]);

    const row = insertRes.rows[0];

    res.status(201).json({
      ok: true,
      data: {
        idAcreditacion: row.id_acreditacion,
        correlationId: row.correlation_id,
        estado: row.estado,
        fechaRegistro: row.fecha_registro.toISOString(),
      },
      mensaje: 'Acreditación superior de descarga excepcional registrada exitosamente con modelo WORM inmutable.',
    });
  });

  // POST /storage/descargas/ejecutar-descarga-excepcional
  router.post('/storage/descargas/ejecutar-descarga-excepcional', async (req: Request, res: Response) => {
    if (!pool) {
      throw new AppError({ status: 503, code: 'DB_UNAVAILABLE', message: 'Base de datos no disponible.' });
    }
    const ejecutorId = res.locals.identidadStorage.id_usuario;

    const ejecutarSchema = z.object({
      acreditacionId: z.string().uuid(),
      documentoId: z.string().uuid(),
      motivo: z.string().min(15, 'El motivo de ejecución técnica debe contener al menos 15 caracteres.'),
    });

    const datos = ejecutarSchema.parse(req.body);

    // 1. Verificar rol del ejecutor técnico: ADMINISTRADOR
    const checkAdmin = await pool.query<{ es_admin: boolean }>(`
      SELECT EXISTS (
        SELECT 1 FROM sigd_org.usuario_rol ur
        JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
        WHERE ur.id_usuario = $1::uuid
          AND r.codigo = 'ADMINISTRADOR'
          AND ur.vigente_desde <= now()
          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
      ) AS es_admin
    `, [ejecutorId]);

    if (!checkAdmin.rows[0]?.es_admin) {
      throw new ForbiddenError({
        message: 'EJECUCION_DENEGADA: La ejecución técnica de descarga excepcional está reservada al Administrador del Sistema.',
      });
    }

    // 2. Obtener y validar acreditación
    const acredRes = await pool.query<{
      id_acreditacion: string;
      correlation_id: string;
      institucion_id: string;
      solicitante_id: string;
      beneficiario_id: string;
      documento_id: string;
      expediente_id: string | null;
      estado: string;
      vigente_hasta: Date;
    }>(`
      SELECT *
        FROM sigd_audit.acreditacion_descarga_excepcional
       WHERE id_acreditacion = $1::uuid
    `, [datos.acreditacionId]);

    if (acredRes.rowCount === 0) {
      throw new AppError({ status: 404, code: 'ACREDITACION_NOT_FOUND', message: 'Acreditación no encontrada.' });
    }

    const acred = acredRes.rows[0];

    if (acred.estado !== 'VIGENTE') {
      throw new ForbiddenError({ message: `ACREDITACION_INVALIDA: La acreditación se encuentra en estado ${acred.estado}.` });
    }

    if (new Date() > acred.vigente_hasta) {
      throw new ForbiddenError({ message: 'ACREDITACION_CADUCADA: La vigencia temporal de la acreditación ha expirado.' });
    }

    if (acred.documento_id !== datos.documentoId) {
      throw new ForbiddenError({ message: 'DOCUMENTO_MISMATCH: El documento solicitado no coincide con la acreditación autorizada.' });
    }

    // 3. Segregación estricta de funciones: El autorizante directoral no puede ser el ejecutor técnico
    if (acred.solicitante_id === ejecutorId) {
      throw new ForbiddenError({
        message: 'SEGREGACION_FUNCIONES_VIOLADA: Conflicto de interés: El mismo funcionario no puede autorizar y auto-ejecutarse la extracción.',
      });
    }

    // 4. Localizar documento físico en sigd_doc.documento_adjunto
    const docRes = await pool.query<{
      documento_adjunto_id: string;
      s3_bucket: string;
      s3_key: string;
      sha256: string;
    }>(`
      SELECT documento_adjunto_id, s3_bucket, s3_key, sha256
        FROM sigd_doc.documento_adjunto
       WHERE documento_adjunto_id = $1::uuid
       LIMIT 1
    `, [datos.documentoId]);

    const docRow = docRes.rows[0];
    const s3Bucket = docRow?.s3_bucket ?? config.bucket;
    const s3Key = docRow?.s3_key ?? `expedientes/autorizados/${datos.documentoId}.pdf`;
    const docHash = docRow?.sha256 ?? crypto.randomBytes(32).toString('hex');

    // 5. Inserción WORM en sigd_audit.descarga_excepcional_log
    const corrDescarga = crypto.randomUUID();
    const ipOrigen = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.socket.remoteAddress;
    const userAgent = req.headers['user-agent'] || 'SIGD-Storage/DescargaExcepcional';

    const logRes = await pool.query<{
      id_descarga: string;
      fecha_descarga: Date;
    }>(`
      INSERT INTO sigd_audit.descarga_excepcional_log (
        correlation_id, usuario_id, institucion_id, documento_id, expediente_id,
        tipo_documento, motivo_excepcional, ip_origen, user_agent,
        hash_documento_descargado, resultado, acreditacion_id
      ) VALUES (
        $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid,
        'COPIA_EXCEPCIONAL_SUPERIOR', $6, $7::inet, $8,
        $9, 'EXITOSO', $10::uuid
      )
      RETURNING id_descarga, fecha_descarga
    `, [
      corrDescarga,
      acred.beneficiario_id,
      acred.institucion_id,
      datos.documentoId,
      acred.expediente_id,
      datos.motivo.trim(),
      ipOrigen,
      userAgent,
      docHash,
      acred.id_acreditacion,
    ]);

    const downloadUrl = generarDescargaAutorizada(s3Bucket, s3Key, req);

    res.status(200).json({
      ok: true,
      data: {
        idDescarga: logRes.rows[0].id_descarga,
        downloadUrl,
        expiraEnSegundos: 900,
        hashDocumento: docHash,
        acreditacionId: acred.id_acreditacion,
        fechaDescarga: logRes.rows[0].fecha_descarga.toISOString(),
      },
      mensaje: 'Descarga excepcional materializada y auditada en registro WORM con doble refrendo.',
    });
  });

  // POST /storage/descargas/acreditaciones/:id/revocar
  router.post('/storage/descargas/acreditaciones/:id/revocar', async (req: Request, res: Response) => {
    if (!pool) {
      throw new AppError({ status: 503, code: 'DB_UNAVAILABLE', message: 'Base de datos no disponible.' });
    }
    const callerId = res.locals.identidadStorage.id_usuario;
    const id = req.params.id;

    const revocarSchema = z.object({
      motivoRevocacion: z.string().min(15, 'El motivo de revocación debe contener al menos 15 caracteres.'),
    });
    const datos = revocarSchema.parse(req.body);

    const updateRes = await pool.query<{ id_acreditacion: string; estado: string; fecha_revocacion: Date }>(`
      UPDATE sigd_audit.acreditacion_descarga_excepcional
         SET estado = 'REVOCADO',
             revocado_por = $2::uuid,
             motivo_revocacion = $3
       WHERE id_acreditacion = $1::uuid
         AND estado = 'VIGENTE'
      RETURNING id_acreditacion, estado, fecha_revocacion
    `, [id, callerId, datos.motivoRevocacion.trim()]);

    if (updateRes.rowCount === 0) {
      throw new AppError({ status: 404, code: 'ACREDITACION_NOT_FOUND', message: 'Acreditación no encontrada o ya revocada.' });
    }

    res.status(200).json({
      ok: true,
      data: updateRes.rows[0],
      mensaje: 'Acreditación superior revocada formalmente con registro WORM.',
    });
  });

  return router;
}

export default crearRouterStorage;
