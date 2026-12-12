import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { registrarMutacion } from '../../audit/bitacora-auditoria.repository.js';
import { ConflictError, ForbiddenError, ValidationError } from '../../shared/domain/errors/index.js';

export type ModalidadCertificadoDocumento = 'FISICO_DIGITALIZADO' | 'ELECTRONICO_PADES_HISTORICO';
export type ConexionSqlCertificado = Pick<Pool | PoolClient, 'query'>;

export interface DocumentoDigitalizadoCertificadoDTO {
  documentoAdjuntoId: string;
  nombreArchivo: string;
  modalidadOrigen: string;
  categoriaFisica: string;
  procedencia: string;
  paginas: number;
  folioInicio: number | null;
  folioFin: number | null;
  sha256: string;
  tamanoBytes: number;
  incorporadoPorId: string;
  incorporadoPorNombre: string;
  fechaIncorporacion: string;
  contieneFirmaManuscritaFisica: boolean;
  estadoRevision: 'PENDIENTE_VERIFICACION' | 'CONFORME' | 'OBSERVADO' | 'SUBSANADO';
  revisadoPorNombre: string | null;
  revisadoEn: string | null;
  observacionRevision: string | null;
  documentoSubsanacionDeId: string | null;
}

export function toIsoStringCertOrNull(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString();
  const parsed = Date.parse(String(val));
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : String(val);
}

export async function querySeguraCertificado<T extends Record<string, unknown>>(
  conexion: ConexionSqlCertificado,
  spName: string,
  sql: string,
  params: unknown[],
): Promise<T[]> {
  const enTx = 'release' in conexion;
  if (enTx) await conexion.query(`SAVEPOINT ${spName}`).catch(() => undefined);
  try {
    const r = await conexion.query<T>(sql, params);
    if (enTx) await conexion.query(`RELEASE SAVEPOINT ${spName}`).catch(() => undefined);
    return r.rows;
  } catch {
    if (enTx) {
      await conexion.query(`ROLLBACK TO SAVEPOINT ${spName}`).catch(() => undefined);
      await conexion.query(`RELEASE SAVEPOINT ${spName}`).catch(() => undefined);
    }
    return [];
  }
}

export async function resolverModalidadCertificadoTabla(
  conexion: ConexionSqlCertificado,
  expedienteId: string,
  tablaCertificado: 'sigd_doc.certificado_estudios_superiores' | 'sigd_doc.certificado_ingles',
  tablaVerificacion: 'sigd_doc.verificacion_academica_estudios' | 'sigd_doc.verificacion_academica_ingles',
): Promise<ModalidadCertificadoDocumento> {
  let certRows = await querySeguraCertificado<{
    certificado_id: string;
    estado: string;
    modalidad_documento?: string | null;
  }>(
    conexion,
    'sp_mod_cert_row',
    `SELECT certificado_id::text, estado, modalidad_documento
       FROM ${tablaCertificado}
      WHERE expediente_id = $1::uuid
      ORDER BY (estado <> 'ANULADO') DESC, creado_en DESC
      LIMIT 1`,
    [expedienteId],
  );
  if (certRows.length === 0) {
    certRows = await querySeguraCertificado<{ certificado_id: string; estado: string }>(
      conexion,
      'sp_mod_cert_row_leg',
      `SELECT certificado_id::text, estado
         FROM ${tablaCertificado}
        WHERE expediente_id = $1::uuid
        ORDER BY (estado <> 'ANULADO') DESC, creado_en DESC
        LIMIT 1`,
      [expedienteId],
    );
  }
  const certRow = certRows[0];
  if (certRow) {
    if (certRow.modalidad_documento === 'ELECTRONICO_PADES_HISTORICO') {
      return 'ELECTRONICO_PADES_HISTORICO';
    }
    if (certRow.modalidad_documento === 'FISICO_DIGITALIZADO' || String(certRow.estado ?? '').startsWith('DIGITALIZADO_')) {
      return 'FISICO_DIGITALIZADO';
    }
    return 'ELECTRONICO_PADES_HISTORICO';
  }

  const traRows = await querySeguraCertificado<{ modalidad_certificado: string | null }>(
    conexion,
    'sp_mod_tra_exp',
    `SELECT modalidad_certificado
       FROM sigd_tra.expediente
      WHERE expediente_id = $1::uuid
      LIMIT 1`,
    [expedienteId],
  );
  const modTra = traRows[0]?.modalidad_certificado;
  if (modTra === 'ELECTRONICO_PADES_HISTORICO') return 'ELECTRONICO_PADES_HISTORICO';
  if (modTra === 'FISICO_DIGITALIZADO') return 'FISICO_DIGITALIZADO';

  const verifRows = await querySeguraCertificado<{ existe: boolean }>(
    conexion,
    'sp_mod_verif_hist',
    `SELECT EXISTS (
       SELECT 1 FROM ${tablaVerificacion} WHERE expediente_id = $1::uuid
     ) AS existe`,
    [expedienteId],
  );
  if (verifRows[0]?.existe === true) {
    return 'ELECTRONICO_PADES_HISTORICO';
  }

  if (traRows.length === 1 && modTra === null) {
    await querySeguraCertificado(
      conexion,
      'sp_mod_tra_persist',
      `UPDATE sigd_tra.expediente
          SET modalidad_certificado = 'FISICO_DIGITALIZADO'
        WHERE expediente_id = $1::uuid
          AND modalidad_certificado IS NULL`,
      [expedienteId],
    );
  }
  return 'FISICO_DIGITALIZADO';
}

export async function consultarDigitalizadosCertificado(
  conexion: ConexionSqlCertificado,
  expedienteId: string,
): Promise<DocumentoDigitalizadoCertificadoDTO[]> {
  const rows = await querySeguraCertificado<{
    documento_adjunto_id: string;
    nombre_archivo: string;
    modalidad_origen: string;
    categoria_fisica: string;
    procedencia: string;
    paginas: number;
    folio_inicio: number | null;
    folio_fin: number | null;
    sha256: string;
    tamano_bytes: number;
    incorporado_por_usuario_id: string;
    incorporado_por_nombre: string;
    creado_en: Date | string;
    contiene_firma_manuscrita_fisica: boolean;
    estado_revision: 'PENDIENTE_VERIFICACION' | 'CONFORME' | 'OBSERVADO' | 'SUBSANADO';
    revisado_por_nombre: string | null;
    revisado_en: Date | string | null;
    observacion_revision: string | null;
    documento_subsanacion_de_id: string | null;
  }>(
    conexion,
    'sp_dig_cert_lista',
    `SELECT dm.documento_adjunto_id::text,
            da.nombre_archivo,
            dm.modalidad_origen,
            dm.categoria_fisica,
            dm.procedencia,
            dm.paginas,
            f.folio_inicio,
            f.folio_fin,
            da.sha256,
            da.tamano_bytes,
            dm.incorporado_por_usuario_id::text,
            dm.incorporado_por_nombre,
            dm.creado_en,
            dm.contiene_firma_manuscrita_fisica,
            dm.estado_revision,
            dm.revisado_por_nombre,
            dm.revisado_en,
            dm.observacion_revision,
            dm.documento_subsanacion_de_id::text
       FROM sigd_doc.documento_digitalizado_meta dm
       JOIN sigd_doc.documento_adjunto da ON da.documento_adjunto_id = dm.documento_adjunto_id
       LEFT JOIN sigd_tra.expediente_documento_folio f
         ON f.expediente_id = dm.expediente_id AND f.id_documento = dm.documento_adjunto_id
      WHERE dm.expediente_id = $1::uuid
        AND dm.modalidad_origen IN ('FISICO_DIGITALIZADO', 'COPIA_DIGITALIZADA')
      ORDER BY dm.creado_en DESC`,
    [expedienteId],
  );
  return rows.map((r) => ({
    documentoAdjuntoId: r.documento_adjunto_id,
    nombreArchivo: r.nombre_archivo,
    modalidadOrigen: r.modalidad_origen,
    categoriaFisica: r.categoria_fisica,
    procedencia: r.procedencia,
    paginas: Number(r.paginas ?? 1),
    folioInicio: r.folio_inicio ?? null,
    folioFin: r.folio_fin ?? null,
    sha256: r.sha256,
    tamanoBytes: Number(r.tamano_bytes ?? 0),
    incorporadoPorId: r.incorporado_por_usuario_id,
    incorporadoPorNombre: r.incorporado_por_nombre,
    fechaIncorporacion: toIsoStringCertOrNull(r.creado_en) ?? '',
    contieneFirmaManuscritaFisica: Boolean(r.contiene_firma_manuscrita_fisica),
    estadoRevision: r.estado_revision,
    revisadoPorNombre: r.revisado_por_nombre ?? null,
    revisadoEn: toIsoStringCertOrNull(r.revisado_en),
    observacionRevision: r.observacion_revision ?? null,
    documentoSubsanacionDeId: r.documento_subsanacion_de_id ?? null,
  }));
}

export async function verificarPertenenciaUsuarioEnAreaActual(
  cliente: PoolClient,
  usuarioId: string,
  areaActualId: string,
  areaActivaId?: string | null,
): Promise<void> {
  if (areaActivaId && areaActivaId !== areaActualId) {
    throw new ForbiddenError({
      detail: 'Su contexto activo no corresponde al área en custodia del expediente.',
    });
  }
  const pertRes = await cliente.query<{ ok: boolean }>(
    `SELECT (
       EXISTS (
         SELECT 1 FROM sigd_org.usuario_rol ur
          WHERE ur.id_usuario = $1::uuid
            AND ur.area_id = $2::uuid
            AND ur.vigente_desde <= NOW()
            AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > NOW())
       ) OR EXISTS (
         SELECT 1 FROM sigd_org.unidad_responsable ures
          WHERE ures.id_usuario = $1::uuid
            AND ures.area_id = $2::uuid
            AND ures.vigente_hasta IS NULL
            AND ures.revocado_en IS NULL
       )
     ) AS ok`,
    [usuarioId, areaActualId],
  );
  if (!pertRes.rows[0]?.ok) {
    throw new ForbiddenError({
      detail: 'El usuario no cuenta con asignación vigente en el área en custodia del expediente.',
    });
  }
}

export async function validarDocumentoAdjuntoDigitalizadoParaVinculo(
  cliente: PoolClient,
  expedienteId: string,
  documentoAdjuntoId: string,
): Promise<{
  documentoAdjuntoId: string;
  nombreArchivo: string;
  sha256: string;
  estadoRevision: 'PENDIENTE_VERIFICACION' | 'CONFORME' | 'OBSERVADO' | 'SUBSANADO';
}> {
  const docDigRes = await cliente.query<{
    documento_adjunto_id: string;
    expediente_id: string;
    nombre_archivo: string;
    mime_type: string;
    sha256: string;
    modalidad_origen: string;
    es_firma_digital_criptografica: boolean;
    estado_revision: 'PENDIENTE_VERIFICACION' | 'CONFORME' | 'OBSERVADO' | 'SUBSANADO';
  }>(
    `SELECT da.documento_adjunto_id::text,
            da.expediente_id::text,
            da.nombre_archivo,
            da.mime_type,
            da.sha256,
            dm.modalidad_origen,
            dm.es_firma_digital_criptografica,
            dm.estado_revision
       FROM sigd_doc.documento_adjunto da
       JOIN sigd_doc.documento_digitalizado_meta dm ON dm.documento_adjunto_id = da.documento_adjunto_id
      WHERE da.documento_adjunto_id = $1::uuid
      LIMIT 1`,
    [documentoAdjuntoId],
  );
  if (docDigRes.rowCount !== 1) {
    throw new ValidationError({
      invalidParams: [{
        name: 'documentoAdjuntoId',
        reason: 'El archivo seleccionado no corresponde a un documento físico digitalizado válido en el sistema.',
      }],
    });
  }
  const dig = docDigRes.rows[0];
  if (dig.expediente_id !== expedienteId) {
    throw new ForbiddenError({
      detail: 'El documento PDF seleccionado pertenece a otro expediente y no puede vincularse.',
    });
  }
  if (dig.mime_type !== 'application/pdf' || !/^[a-f0-9]{64}$/i.test(dig.sha256)) {
    throw new ValidationError({
      invalidParams: [{
        name: 'documentoAdjuntoId',
        reason: 'El documento digitalizado no posee formato PDF íntegro con SHA-256 verificable.',
      }],
    });
  }
  if (!['FISICO_DIGITALIZADO', 'COPIA_DIGITALIZADA'].includes(dig.modalidad_origen) || dig.es_firma_digital_criptografica) {
    throw new ConflictError({
      code: 'DOCUMENTO_NO_ES_FISICO_DIGITALIZADO',
      detail: 'Solo se permite vincular un certificado físico escaneado en modalidad digitalizada.',
    });
  }
  if (dig.estado_revision === 'OBSERVADO' || dig.estado_revision === 'SUBSANADO') {
    throw new ConflictError({
      code: 'DOCUMENTO_DIGITALIZADO_OBSERVADO',
      detail: `El documento PDF '${dig.nombre_archivo}' se encuentra en estado ${dig.estado_revision}; incorpore un nuevo PDF subsanado.`,
    });
  }
  return {
    documentoAdjuntoId: dig.documento_adjunto_id,
    nombreArchivo: dig.nombre_archivo,
    sha256: dig.sha256,
    estadoRevision: dig.estado_revision,
  };
}

export async function validarArchivoDigitalizadoListoParaEntregaSec(
  cliente: PoolClient,
  expedienteId: string,
  documentoAdjuntoId: string | null,
  cvd: string | null,
  pagoVerificado: boolean,
  mensajePagoRequerido: string,
): Promise<{ s3Bucket: string; s3Key: string; sha256: string; nombreArchivo: string }> {
  const expSecRows = await querySeguraCertificado<{ area_codigo: string | null }>(
    cliente,
    'sp_ent_sec_cust_shared',
    `SELECT a.codigo AS area_codigo
       FROM sigd_doc.expediente e
       LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id::text = e.expediente_id::text
       LEFT JOIN sigd_org.area a ON a.area_id::text = COALESCE(ultimo.area_actual_id::text, e.area_actual_id::text)
      WHERE e.expediente_id = $1::uuid
      LIMIT 1`,
    [expedienteId],
  );
  if (expSecRows.length === 1 && expSecRows[0].area_codigo !== 'SEC') {
    throw new ConflictError({
      code: 'EXPEDIENTE_NO_EN_SECRETARIA_ACADEMICA',
      detail: `El expediente se encuentra en '${expSecRows[0].area_codigo ?? 'SIN_AREA'}'. Debe encontrarse en Secretaría Académica (SEC) para entregar al solicitante.`,
    });
  }

  if (!pagoVerificado) {
    throw new ConflictError({ code: 'PAGO_TESORERIA_REQUERIDO', detail: mensajePagoRequerido });
  }

  const obsPendRes = await cliente.query<{ total: string }>(
    `SELECT COUNT(*)::text AS total FROM sigd_rut.expediente_observacion WHERE expediente_id = $1::uuid AND estado = 'PENDIENTE'`,
    [expedienteId],
  );
  if (Number(obsPendRes.rows[0]?.total ?? '0') > 0) {
    throw new ConflictError({
      code: 'OBSERVACIONES_PENDIENTES',
      detail: 'No se puede entregar el certificado mientras existan observaciones pendientes en el expediente.',
    });
  }

  const checkRows = await querySeguraCertificado<{ pendientes: number }>(
    cliente,
    'sp_ent_checklist_shared',
    `SELECT COUNT(*)::int AS pendientes
       FROM sigd_doc.requisito r
       JOIN sigd_doc.expediente e ON e.tipo_tramite_id = r.tipo_tramite_id
       LEFT JOIN sigd_doc.expediente_requisito er
         ON er.expediente_id = e.expediente_id AND er.requisito_id = r.requisito_id
      WHERE e.expediente_id = $1::uuid
        AND r.obligatorio = TRUE
        AND r.codigo <> 'COMPROBANTE_PAGO'
        AND COALESCE(er.cumplido, FALSE) = FALSE`,
    [expedienteId],
  );
  if ((checkRows[0]?.pendientes ?? 0) > 0) {
    throw new ConflictError({
      code: 'CHECKLIST_INCOMPLETO',
      detail: 'Debe completar la verificación de requisitos TUPA obligatorios antes de autorizar la entrega.',
    });
  }

  if (!documentoAdjuntoId || !cvd) {
    throw new ConflictError({
      code: 'CERTIFICADO_DIGITALIZADO_INCOMPLETO',
      detail: 'Debe incorporar y vincular el certificado físico digitalizado en PDF antes de entregar.',
    });
  }

  const digArchRes = await cliente.query<{
    expediente_id: string;
    nombre_archivo: string;
    s3_bucket: string;
    s3_key: string;
    sha256: string;
    mime_type: string;
    es_firma_digital_criptografica: boolean;
    estado_revision: string;
  }>(
    `SELECT da.expediente_id::text, da.nombre_archivo, da.s3_bucket, da.s3_key,
            da.sha256, da.mime_type, dm.es_firma_digital_criptografica, dm.estado_revision
       FROM sigd_doc.documento_adjunto da
       JOIN sigd_doc.documento_digitalizado_meta dm ON dm.documento_adjunto_id = da.documento_adjunto_id
      WHERE da.documento_adjunto_id = $1::uuid
      LIMIT 1`,
    [documentoAdjuntoId],
  );
  if (digArchRes.rowCount !== 1) {
    throw new ConflictError({
      code: 'DOCUMENTO_DIGITALIZADO_NO_ENCONTRADO',
      detail: 'No se encontró el archivo físico digitalizado vinculado al certificado.',
    });
  }
  const digArch = digArchRes.rows[0];
  if (digArch.expediente_id !== expedienteId || digArch.mime_type !== 'application/pdf' || !/^[a-f0-9]{64}$/i.test(digArch.sha256)) {
    throw new ConflictError({
      code: 'DOCUMENTO_DIGITALIZADO_INTEGRIDAD_INVALIDA',
      detail: 'El archivo digitalizado vinculado no acredita integridad PDF/SHA-256 en este expediente.',
    });
  }
  if (digArch.es_firma_digital_criptografica) {
    throw new ConflictError({
      code: 'DOCUMENTO_NO_ES_FISICO_DIGITALIZADO',
      detail: 'El documento físico digitalizado no debe declararse con firma digital criptográfica.',
    });
  }
  if (digArch.estado_revision === 'OBSERVADO') {
    throw new ConflictError({
      code: 'DOCUMENTO_FISICO_OBSERVADO_SIN_SUBSANAR',
      detail: `El certificado físico '${digArch.nombre_archivo}' fue OBSERVADO y requiere subsanación y conformidad antes de entregarse.`,
    });
  }
  if (digArch.estado_revision !== 'CONFORME') {
    throw new ConflictError({
      code: 'CONFORMIDAD_DOCUMENTO_FISICO_PENDIENTE',
      detail: `Secretaría Académica debe registrar conformidad expresa sobre el certificado digitalizado antes de entregar (estado actual: ${digArch.estado_revision}).`,
    });
  }

  return {
    s3Bucket: digArch.s3_bucket,
    s3Key: digArch.s3_key,
    sha256: digArch.sha256,
    nombreArchivo: digArch.nombre_archivo,
  };
}

export async function resolverDestinatarioTitularCertificado(
  cliente: ConexionSqlCertificado,
  expedienteId: string,
): Promise<{ usuario_id: string | null; cut: string | null; correo: string | null }> {
  const titularRes = await cliente.query<{ usuario_id: string | null; cut: string; correo: string | null }>(
    `SELECT cu.id_usuario::text AS usuario_id, e.codigo_expediente AS cut, cu.correo
       FROM sigd_doc.expediente e
       LEFT JOIN sigd_auth.cuenta_usuario cu
         ON cu.id_persona = e.solicitante_id AND cu.activo = TRUE
      WHERE e.expediente_id = $1::uuid
      LIMIT 1`,
    [expedienteId],
  );
  const row = titularRes.rows[0];
  let correo = row?.correo?.trim() || null;

  if (!correo) {
    const fallbackRows = await querySeguraCertificado<{ correo: string | null }>(
      cliente,
      'sp_dest_correo_fallback',
      `SELECT COALESCE(
                NULLIF(TRIM(op.solicitante_declarado->>'correo'), ''),
                NULLIF(TRIM(op.solicitante_declarado->>'correoElectronico'), ''),
                NULLIF(TRIM(op.solicitante_declarado->>'email'), '')
              ) AS correo
         FROM sigd_tes.orden_pago op
         LEFT JOIN sigd_tes.aplicacion_pago ap ON ap.orden_id = op.id
        WHERE ap.expediente_id = $1::uuid
           OR op.clave_solicitud = $1::uuid
        ORDER BY op.creado_en DESC
        LIMIT 1`,
      [expedienteId],
    );
    correo = fallbackRows[0]?.correo?.trim() || null;
  }

  return {
    usuario_id: row?.usuario_id ?? null,
    cut: row?.cut ?? null,
    correo,
  };
}

export async function encolarYConcluirExpedienteCertificadoDigitalizado(
  cliente: PoolClient,
  params: {
    expedienteId: string;
    certificadoId: string;
    documentoAdjuntoId: string;
    tablaCertificado: 'certificado_estudios_superiores' | 'certificado_ingles';
    agregadoOutbox: 'certificado_estudios' | 'certificado_ingles';
    accionAuditoria: string;
    numeroFinal: string;
    refFisica: string;
    cvd: string;
    sha256: string;
    s3Bucket: string;
    s3Key: string;
    usuarioId: string;
    estadoAnteriorCert: string;
    asuntoNotificacion: (cut: string) => string;
    observacionEntrega: string;
  },
): Promise<{ correoDestinatario: string | null; notificacionEncolada: boolean }> {
  const titular = await resolverDestinatarioTitularCertificado(cliente, params.expedienteId);
  const correlationId = randomUUID();
  const cut = titular?.cut ?? params.expedienteId;

  const existeOutbox = await cliente.query<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM sigd_audit.evento_outbox
        WHERE agregado = $1
          AND tipo_evento = 'certificado_emitido'
          AND payload->>'certificado_id' = $2
     ) AS ok`,
    [params.agregadoOutbox, params.certificadoId],
  );
  let notificacionEncolada = false;
  if (!existeOutbox.rows[0]?.ok) {
    await cliente.query(
      `INSERT INTO sigd_audit.evento_outbox
         (correlation_id, agregado, tipo_evento, payload, estado)
       VALUES ($1::uuid, $2, 'certificado_emitido', $3::jsonb, 'PENDIENTE')`,
      [
        correlationId,
        params.agregadoOutbox,
        JSON.stringify({
          documento_id: params.documentoAdjuntoId,
          certificado_id: params.certificadoId,
          expediente_id: params.expedienteId,
          modalidad_documento: 'FISICO_DIGITALIZADO',
          es_firma_digital_criptografica: false,
          numero_certificado: params.numeroFinal,
          referencia_certificado_fisico: params.refFisica,
          cvd: params.cvd,
          sha256_firmado: params.sha256,
          sha256_archivo: params.sha256,
          s3_bucket: params.s3Bucket,
          s3_key: params.s3Key,
          usuario_id: titular?.usuario_id ?? null,
          cut: titular?.cut ?? null,
          asunto: params.asuntoNotificacion(cut),
          correo_destinatario: titular?.correo ?? null,
          tipo_acto: 'certificado_fisico_digitalizado',
          codigo_procedimiento: params.agregadoOutbox === 'certificado_ingles' ? 'SUZ26-006' : 'SUZ26-035',
          numero_documento: params.refFisica,
          observacion_entrega: params.observacionEntrega,
        }),
      ],
    );
    notificacionEncolada = true;
  }

  const resExpEst = await cliente.query<{ estado_actual: string; area_actual_id: string | null }>(
    `SELECT COALESCE(ultimo.estado_nuevo, e.estado, 'EN_REVISION') AS estado_actual,
            ultimo.area_actual_id::text
       FROM sigd_tra.expediente e
       LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
      WHERE e.expediente_id = $1::uuid
      FOR UPDATE OF e`,
    [params.expedienteId],
  );
  const estExpActual = resExpEst.rows[0]?.estado_actual ?? 'EN_REVISION';
  if (estExpActual !== 'RESUELTO' && estExpActual !== 'ARCHIVADO') {
    let operadorParam = 990000001n;
    const opRows = await querySeguraCertificado<{ operador_id: string }>(
      cliente,
      'sp_op_ent_dig_shared',
      `SELECT operador_id::text FROM sigd_auth.operador_identidad WHERE id_usuario = $1::uuid LIMIT 1`,
      [params.usuarioId],
    );
    if (opRows[0]?.operador_id) operadorParam = BigInt(opRows[0].operador_id);

    const claveCierre = `ENTREGA-CIERRE-CERT-${params.certificadoId}`;
    const existeMovCierre = await cliente.query<{ ok: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM sigd_rut.movimiento_tramite WHERE clave_idempotencia = $1) AS ok`,
      [claveCierre],
    );
    if (!existeMovCierre.rows[0]?.ok) {
      await cliente.query(
        `INSERT INTO sigd_rut.movimiento_tramite (
           expediente_id, estado_anterior, evento, estado_nuevo,
           usuario_operador_id, correlation_id, clave_idempotencia, datos
         ) VALUES (
           $1::uuid, $2, 'RESOLUCION_AREA', 'RESUELTO',
           $3, $4::uuid, $5, $6::jsonb
         )`,
        [
          params.expedienteId,
          estExpActual,
          operadorParam,
          correlationId,
          claveCierre,
          JSON.stringify({
            areaId: resExpEst.rows[0]?.area_actual_id || null,
            certificado_id: params.certificadoId,
            modalidad_documento: 'FISICO_DIGITALIZADO',
            numero_certificado: params.numeroFinal,
            referencia_certificado_fisico: params.refFisica,
            cvd: params.cvd,
            sha256_archivo: params.sha256,
            observacion_entrega: params.observacionEntrega,
            correo_destinatario: titular?.correo ?? null,
            resolucionDirectaArea: true,
            modalidad_academica: true,
          }),
        ],
      );
    }
    await cliente.query(`UPDATE sigd_tra.expediente SET estado = 'RESUELTO' WHERE expediente_id = $1::uuid`, [params.expedienteId]);
    await cliente.query(`UPDATE sigd_doc.expediente SET estado = 'RESUELTO' WHERE expediente_id = $1::uuid`, [params.expedienteId]);
  }

  await registrarMutacion(cliente, {
    esquema: 'sigd_doc',
    tabla: params.tablaCertificado,
    operacion: 'UPDATE',
    usuario_id: params.usuarioId,
    datos_antes: { estado: params.estadoAnteriorCert },
    datos_despues: {
      accion: params.accionAuditoria,
      certificadoId: params.certificadoId,
      numeroCertificado: params.numeroFinal,
      referenciaFisica: params.refFisica,
      cvd: params.cvd,
      sha256: params.sha256,
    },
  });

  return {
    correoDestinatario: titular?.correo ?? null,
    notificacionEncolada,
  };
}
