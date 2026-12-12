import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { generarUrlPresigned, validarMagicBytes } from '../../core/storage/s3-storage.service.js';
import { registrarMutacion } from '../../audit/bitacora-auditoria.repository.js';
import { insertarEvento } from '../../audit/evento-outbox.repository.js';
import { a4GeneratorService } from './a4Generator.service.js';
import type { ContenidoResolucion } from './types.js';
import { cargarInsigniaSuizaPng } from '../tramicore/futPdf.service.js';
import { exigirNoAutoActuacionSobreExpedientePropio } from '../identicore/identidadInstitucional.service.js';
import { generarCvdUnicoSeguro } from './cvdGenerator.service.js';
import {
  consultarDigitalizadosCertificado,
  encolarYConcluirExpedienteCertificadoDigitalizado,
  querySeguraCertificado,
  resolverDestinatarioTitularCertificado,
  resolverModalidadCertificadoTabla,
  validarArchivoDigitalizadoListoParaEntregaSec,
  validarDocumentoAdjuntoDigitalizadoParaVinculo,
  verificarPertenenciaUsuarioEnAreaActual,
  type DocumentoDigitalizadoCertificadoDTO,
  type ModalidadCertificadoDocumento,
} from './certificadoDigitalizado.shared.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';

export const CODIGO_PROCEDIMIENTO_CERTIFICADO_INGLES = 'SUZ26-006';

export interface ModuloInglesAcreditado {
  modulo: string;
  periodo: string;
  horas: number;
  nota: number;
  estado: string;
}

export interface RegistroEstudiosInglesDTO {
  registroEstudioId: string;
  tipoDocumentoIdentidad: string;
  numeroDocumentoIdentidad: string;
  personaId: string | null;
  apellidosNombres: string;
  codigoMatricula: string | null;
  programaEstudios: string;
  modalidadEstudio: string;
  nivelAlcanzado: string;
  ciclosModulosAprobados: ModuloInglesAcreditado[];
  horasAcademicasTotales: number;
  creditosTotales: number | null;
  promedioFinal: number;
  notaMinimaAprobatoria: number;
  fechaInicio: string;
  fechaTermino: string | null;
  culminado: boolean;
  aprobado: boolean;
  numeroActaFinal: string | null;
  estadoAcademico: 'CULMINADO_APROBADO' | 'INCOMPLETO' | 'DESAPROBADO' | 'ANULADO';
  observaciones: string | null;
}

export interface ResumenPagoTesoreriaCertificado {
  estado: 'VERIFICADO' | 'PENDIENTE_PAGO' | 'SIN_ORDEN';
  ordenId: string | null;
  ordenCodigo: string | null;
  importe: string | null;
  moneda: string | null;
  numeroRecibo: string | null;
  verificadoEn: string | null;
}

export interface VerificacionAcademicaInglesDTO {
  verificacionId: string;
  expedienteId: string;
  registroEstudioId: string | null;
  dniVerificado: string;
  culminadoVerificado: boolean;
  aprobadoVerificado: boolean;
  pagoTesoreriaVerificado: boolean;
  numeroReciboTesoreria: string | null;
  numeroActaReferencia: string | null;
  nivelAcreditado: string | null;
  horasAcademicas: number | null;
  promedioFinal: number | null;
  detalleModulosVerificados: ModuloInglesAcreditado[];
  resultado: 'FAVORABLE' | 'OBSERVADO' | 'IMPROCEDENTE';
  observacionesAcademicas: string;
  verificadoPor: string;
  verificadorNombre: string | null;
  verificadoEn: string;
}

export type EstadoCertificadoIngles =
  | 'BORRADOR_PENDIENTE_FIRMA'
  | 'EN_FIRMA'
  | 'EMITIDO_FIRMADO'
  | 'DIGITALIZADO_PENDIENTE_REVISION'
  | 'DIGITALIZADO_OBSERVADO'
  | 'DIGITALIZADO_CONFORME'
  | 'NOTIFICADO'
  | 'ANULADO';

export interface CertificadoInglesDTO {
  certificadoId: string;
  expedienteId: string;
  modalidadDocumento: ModalidadCertificadoDocumento;
  verificacionId: string | null;
  numeroBorrador: string;
  numeroCertificado: string | null;
  referenciaCertificadoFisico?: string | null;
  fechaEmisionFisica?: string | null;
  titularNombre: string;
  titularDocumento: string;
  programaOCentro: string;
  nivelEstudios: string | null;
  modulosAcreditados: ModuloInglesAcreditado[];
  horasAcademicas: number | null;
  promedioFinal: number | null;
  periodoEstudios: string | null;
  numeroActa: string | null;
  asunto: string;
  estado: EstadoCertificadoIngles;
  documentoAdjuntoId: string | null;
  fechaProyeccion: string;
  firmadoPor: string | null;
  firmanteNombre: string | null;
  firmadoEn: string | null;
  revisadoPorNombre?: string | null;
  revisadoEn?: string | null;
  entregadoPorNombre?: string | null;
  entregadoEn?: string | null;
  hashPades: string | null;
  cvd: string | null;
  archivoDigitalizado?: DocumentoDigitalizadoCertificadoDTO | null;
}

export interface EstadoCertificadoInglesExpediente {
  esCertificadoIngles: boolean;
  modalidadDocumento?: ModalidadCertificadoDocumento;
  codigoProcedimiento: string | null;
  procedimientoNombre: string | null;
  expediente: {
    expedienteId: string;
    cut: string;
    estadoActual: string;
    areaActualId: string | null;
    areaActualCodigo: string | null;
    solicitanteId: string;
    solicitanteNombre: string;
    solicitanteDocumento: string | null;
  };
  pagoTesoreria: ResumenPagoTesoreriaCertificado;
  checklistObligatorioCompleto: boolean;
  observacionesPendientes: number;
  registrosAcademicosDisponibles: RegistroEstudiosInglesDTO[];
  verificacionAcademica: VerificacionAcademicaInglesDTO | null;
  certificado: CertificadoInglesDTO | null;
  digitalizadosDisponibles?: DocumentoDigitalizadoCertificadoDTO[];
  rutasSimplificadas?: {
    areaSecId: string | null;
    areaCiId: string | null;
  };
}

type ConexionSql = Pick<Pool | PoolClient, 'query'>;

function toIsoStringOrNull(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString();
  const parsed = Date.parse(String(val));
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : String(val);
}

function normalizarModulos(raw: unknown): ModuloInglesAcreditado[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    const obj = (item ?? {}) as Record<string, unknown>;
    return {
      modulo: String(obj.modulo ?? 'Módulo de Inglés'),
      periodo: String(obj.periodo ?? ''),
      horas: Number(obj.horas ?? 0),
      nota: Number(obj.nota ?? 0),
      estado: String(obj.estado ?? ''),
    };
  });
}

function formatearFechaLargaEspanol(fecha: Date): string {
  const meses = [
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'setiembre', 'octubre', 'noviembre', 'diciembre',
  ];
  const limaStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(fecha);
  const [anio, mes, dia] = limaStr.split('-').map((n) => parseInt(n, 10));
  return `${dia} de ${meses[(mes || 1) - 1]} de ${anio}`;
}

async function subirPdfCertificadoS3(s3Key: string, pdfBytes: Uint8Array): Promise<{ bucket: string; key: string; sha256: string; tamanoBytes: number }> {
  const buffer = Buffer.from(pdfBytes);
  if (!validarMagicBytes(buffer, 'PDF')) {
    throw new Error('El generador A4 no produjo un PDF válido (%PDF-).');
  }
  const config = obtenerConfiguracionS3();
  const sha256 = createHash('sha256').update(buffer).digest('hex');
  const putUrl = generarUrlPresigned(s3Key, config, {
    metodo: 'PUT',
    contentType: 'application/pdf',
    expiraSegundos: 120,
  });

  const respuesta = await fetch(putUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/pdf' },
    body: new Uint8Array(buffer),
    signal: AbortSignal.timeout(15000),
  });

  if (!respuesta.ok) {
    const errText = await respuesta.text().catch(() => '');
    throw new Error(`No se pudo almacenar el Certificado de Inglés en MinIO/S3 (HTTP ${respuesta.status}): ${errText}`);
  }

  return {
    bucket: config.bucket,
    key: s3Key,
    sha256,
    tamanoBytes: buffer.byteLength,
  };
}

export async function obtenerResumenPagoTesoreria(
  conexion: ConexionSql,
  expedienteId: string,
): Promise<ResumenPagoTesoreriaCertificado> {
  const res = await conexion.query<{
    orden_id: string | null;
    orden_codigo: string | null;
    importe: string | null;
    moneda: string | null;
    pago_estado: string | null;
    numero_recibo: string | null;
    verificado_en: Date | string | null;
    devolucion_activa: boolean;
  }>(
    `SELECT o.id::text AS orden_id,
            o.codigo AS orden_codigo,
            o.importe::text,
            o.moneda::text,
            p.estado AS pago_estado,
            p.numero_recibo::text AS numero_recibo,
            p.verificado_en,
            EXISTS (
              SELECT 1 FROM sigd_tes.devolucion d
               WHERE d.pago_id = p.id AND d.estado <> 'RECHAZADA'
            ) AS devolucion_activa
       FROM sigd_tes.aplicacion_pago a
       JOIN sigd_tes.orden_pago o ON o.id = a.orden_id
       LEFT JOIN sigd_tes.pago p ON p.orden_id = o.id
      WHERE a.expediente_id = $1::uuid
      ORDER BY (p.estado = 'VERIFICADO') DESC NULLS LAST, p.verificado_en DESC NULLS LAST, o.creado_en DESC
      LIMIT 1`,
    [expedienteId],
  );

  if (res.rowCount === 0) {
    return {
      estado: 'SIN_ORDEN',
      ordenId: null,
      ordenCodigo: null,
      importe: null,
      moneda: null,
      numeroRecibo: null,
      verificadoEn: null,
    };
  }

  const row = res.rows[0];
  const verificado = row.pago_estado === 'VERIFICADO' && !row.devolucion_activa;
  return {
    estado: verificado ? 'VERIFICADO' : 'PENDIENTE_PAGO',
    ordenId: row.orden_id,
    ordenCodigo: row.orden_codigo,
    importe: row.importe,
    moneda: row.moneda,
    numeroRecibo: row.numero_recibo,
    verificadoEn: toIsoStringOrNull(row.verificado_en),
  };
}

export async function obtenerEstadoCertificadoInglesExpediente(
  conexion: ConexionSql,
  expedienteId: string,
): Promise<EstadoCertificadoInglesExpediente | null> {
  const expRes = await conexion.query<{
    expediente_id: string;
    cut: string;
    estado_actual: string;
    area_actual_id: string | null;
    area_actual_codigo: string | null;
    solicitante_id: string;
    solicitante_nombre: string;
    solicitante_dni: string | null;
    codigo_tramite: string | null;
    denominacion_tramite: string | null;
  }>(
    `SELECT e.expediente_id::text,
            e.codigo_expediente AS cut,
            COALESCE(ultimo.estado_nuevo, e.estado, 'REGISTRADO') AS estado_actual,
            COALESCE(NULLIF(ultimo.area_actual_id, ''), e.area_destino_id::text) AS area_actual_id,
            area_act.codigo AS area_actual_codigo,
            e.solicitante_id::text,
            COALESCE(pn.nombre_completo, TRIM(COALESCE(pn.nombres, '') || ' ' || COALESCE(pn.apellidos, '')), 'Administrado') AS solicitante_nombre,
            COALESCE(NULLIF(p.id_documento, ''), e.dni_solicitante) AS solicitante_dni,
            tt.codigo AS codigo_tramite,
            tt.denominacion AS denominacion_tramite
       FROM sigd_tra.expediente e
       LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
       LEFT JOIN sigd_org.area area_act ON area_act.area_id::text = COALESCE(NULLIF(ultimo.area_actual_id, ''), e.area_destino_id::text)
       LEFT JOIN sigd_doc.expediente doc_exp ON doc_exp.expediente_id = e.expediente_id
       LEFT JOIN sigd_doc.tipo_tramite_tupa tt ON tt.tipo_tramite_id = doc_exp.tipo_tramite_id
       LEFT JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
       LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = e.solicitante_id
      WHERE e.expediente_id = $1::uuid`,
    [expedienteId],
  );

  if (expRes.rowCount !== 1) {
    return null;
  }

  const exp = expRes.rows[0];
  const esCertificadoIngles = exp.codigo_tramite === CODIGO_PROCEDIMIENTO_CERTIFICADO_INGLES;
  const pagoTesoreria = await obtenerResumenPagoTesoreria(conexion, expedienteId);

  if (!esCertificadoIngles) {
    return {
      esCertificadoIngles: false,
      codigoProcedimiento: exp.codigo_tramite,
      procedimientoNombre: exp.denominacion_tramite,
      expediente: {
        expedienteId: exp.expediente_id,
        cut: exp.cut,
        estadoActual: exp.estado_actual,
        areaActualId: exp.area_actual_id,
        areaActualCodigo: exp.area_actual_codigo,
        solicitanteId: exp.solicitante_id,
        solicitanteNombre: exp.solicitante_nombre,
        solicitanteDocumento: exp.solicitante_dni,
      },
      pagoTesoreria,
      checklistObligatorioCompleto: false,
      observacionesPendientes: 0,
      registrosAcademicosDisponibles: [],
      verificacionAcademica: null,
      certificado: null,
    };
  }

  const checklistRes = await conexion.query<{ faltantes: string; obs_pendientes: string }>(
    `SELECT (
              SELECT COUNT(*)::text
                FROM sigd_doc.expediente doc_exp
                JOIN sigd_doc.requisito r ON r.tipo_tramite_id = doc_exp.tipo_tramite_id AND r.obligatorio = TRUE AND r.codigo <> 'COMPROBANTE_PAGO'
                LEFT JOIN sigd_doc.expediente_requisito er
                  ON er.expediente_id = doc_exp.expediente_id AND er.requisito_id = r.requisito_id
               WHERE doc_exp.expediente_id = $1::uuid
                 AND COALESCE(er.cumplido, FALSE) = FALSE
            ) AS faltantes,
            (
              SELECT COUNT(*)::text
                FROM sigd_rut.expediente_observacion o
               WHERE o.expediente_id = $1::uuid AND o.estado = 'PENDIENTE'
            ) AS obs_pendientes`,
    [expedienteId],
  );

  const checklistObligatorioCompleto = Number(checklistRes.rows[0]?.faltantes ?? '0') === 0;
  const observacionesPendientes = Number(checklistRes.rows[0]?.obs_pendientes ?? '0');

  const modalidadDocumento = await resolverModalidadCertificadoTabla(
    conexion,
    expedienteId,
    'sigd_doc.certificado_ingles',
    'sigd_doc.verificacion_academica_ingles',
  );
  const digitalizadosDisponibles = await consultarDigitalizadosCertificado(conexion, expedienteId);
  const areasRows = await querySeguraCertificado<{ codigo: string; area_id: string }>(
    conexion,
    'sp_ci_sec_rutas',
    `SELECT UPPER(codigo) AS codigo, area_id::text FROM sigd_org.area WHERE UPPER(codigo) IN ('SEC', 'CI') AND vigente = TRUE`,
    [],
  );
  const rutasSimplificadas = {
    areaSecId: areasRows.find((a) => a.codigo === 'SEC')?.area_id ?? null,
    areaCiId: areasRows.find((a) => a.codigo === 'CI')?.area_id ?? null,
  };

  if (modalidadDocumento === 'FISICO_DIGITALIZADO') {
    const certDigRows = await querySeguraCertificado<{
      certificado_id: string;
      expediente_id: string;
      modalidad_documento: ModalidadCertificadoDocumento;
      numero_borrador: string;
      numero_certificado: string | null;
      referencia_certificado_fisico: string | null;
      fecha_emision_fisica: Date | string | null;
      titular_nombre: string;
      titular_documento: string;
      programa_o_centro: string;
      asunto: string;
      estado: EstadoCertificadoIngles;
      documento_adjunto_id: string | null;
      fecha_proyeccion: string;
      cvd: string | null;
      revisado_por_nombre: string | null;
      revisado_en: Date | string | null;
      entregado_por_nombre: string | null;
      entregado_en: Date | string | null;
    }>(
      conexion,
      'sp_cert_ing_dig',
      `SELECT c.certificado_id::text, c.expediente_id::text, c.modalidad_documento,
              c.numero_borrador, c.numero_certificado,
              c.referencia_certificado_fisico, c.fecha_emision_fisica::text,
              c.titular_nombre, c.titular_documento, c.programa_o_centro,
              c.asunto, c.estado, c.documento_adjunto_id::text, c.fecha_proyeccion::text, c.cvd,
              COALESCE(pn_rev.nombre_completo, cu_rev.usuario) AS revisado_por_nombre, c.revisado_en,
              COALESCE(pn_ent.nombre_completo, cu_ent.usuario) AS entregado_por_nombre, c.entregado_en
         FROM sigd_doc.certificado_ingles c
         LEFT JOIN sigd_auth.cuenta_usuario cu_rev ON cu_rev.id_usuario = c.revisado_por
         LEFT JOIN sigd_auth.persona_natural pn_rev ON pn_rev.id_persona = cu_rev.id_persona
         LEFT JOIN sigd_auth.cuenta_usuario cu_ent ON cu_ent.id_usuario = c.entregado_por
         LEFT JOIN sigd_auth.persona_natural pn_ent ON pn_ent.id_persona = cu_ent.id_persona
        WHERE c.expediente_id = $1::uuid AND c.estado <> 'ANULADO'
        ORDER BY c.creado_en DESC LIMIT 1`,
      [expedienteId],
    );
    const cd = certDigRows[0];
    const certificadoDig: CertificadoInglesDTO | null = cd
      ? {
          certificadoId: cd.certificado_id,
          expedienteId: cd.expediente_id,
          modalidadDocumento: 'FISICO_DIGITALIZADO',
          verificacionId: null,
          numeroBorrador: cd.numero_borrador,
          numeroCertificado: cd.numero_certificado,
          referenciaCertificadoFisico: cd.referencia_certificado_fisico,
          fechaEmisionFisica: cd.fecha_emision_fisica ? String(cd.fecha_emision_fisica).slice(0, 10) : null,
          titularNombre: cd.titular_nombre,
          titularDocumento: cd.titular_documento,
          programaOCentro: cd.programa_o_centro,
          nivelEstudios: null,
          modulosAcreditados: [],
          horasAcademicas: null,
          promedioFinal: null,
          periodoEstudios: null,
          numeroActa: null,
          asunto: cd.asunto,
          estado: cd.estado,
          documentoAdjuntoId: cd.documento_adjunto_id,
          fechaProyeccion: cd.fecha_proyeccion,
          firmadoPor: null,
          firmanteNombre: null,
          firmadoEn: null,
          revisadoPorNombre: cd.revisado_por_nombre ?? null,
          revisadoEn: toIsoStringOrNull(cd.revisado_en),
          entregadoPorNombre: cd.entregado_por_nombre ?? null,
          entregadoEn: toIsoStringOrNull(cd.entregado_en),
          hashPades: null,
          cvd: cd.cvd ?? null,
          archivoDigitalizado: cd.documento_adjunto_id
            ? digitalizadosDisponibles.find((d) => d.documentoAdjuntoId === cd.documento_adjunto_id) ?? null
            : null,
        }
      : null;

    return {
      esCertificadoIngles: true,
      modalidadDocumento: 'FISICO_DIGITALIZADO',
      codigoProcedimiento: exp.codigo_tramite,
      procedimientoNombre: exp.denominacion_tramite,
      expediente: {
        expedienteId: exp.expediente_id,
        cut: exp.cut,
        estadoActual: exp.estado_actual,
        areaActualId: exp.area_actual_id,
        areaActualCodigo: exp.area_actual_codigo,
        solicitanteId: exp.solicitante_id,
        solicitanteNombre: exp.solicitante_nombre,
        solicitanteDocumento: exp.solicitante_dni,
      },
      pagoTesoreria,
      checklistObligatorioCompleto,
      observacionesPendientes,
      registrosAcademicosDisponibles: [],
      verificacionAcademica: null,
      certificado: certificadoDig,
      digitalizadosDisponibles,
      rutasSimplificadas,
    };
  }

  const regRes = await conexion.query<{
    registro_estudio_id: string;
    tipo_documento_identidad: string;
    numero_documento_identidad: string;
    persona_id: string | null;
    apellidos_nombres: string;
    codigo_matricula: string | null;
    programa_estudios: string;
    modalidad_estudio: string;
    nivel_alcanzado: string;
    ciclos_modulos_aprobados: unknown;
    horas_academicas_totales: number;
    creditos_totales: string | null;
    promedio_final: string;
    nota_minima_aprobatoria: string;
    fecha_inicio: string;
    fecha_termino: string | null;
    culminado: boolean;
    aprobado: boolean;
    numero_acta_final: string | null;
    estado_academico: RegistroEstudiosInglesDTO['estadoAcademico'];
    observaciones: string | null;
  }>(
    `SELECT registro_estudio_id::text,
            tipo_documento_identidad,
            numero_documento_identidad,
            persona_id::text,
            apellidos_nombres,
            codigo_matricula,
            programa_estudios,
            modalidad_estudio,
            nivel_alcanzado,
            ciclos_modulos_aprobados,
            horas_academicas_totales,
            creditos_totales::text,
            promedio_final::text,
            nota_minima_aprobatoria::text,
            fecha_inicio::text,
            fecha_termino::text,
            culminado,
            aprobado,
            numero_acta_final,
            estado_academico,
            observaciones
       FROM sigd_doc.registro_estudios_ingles
      WHERE persona_id = $1::uuid
         OR ($2::text IS NOT NULL AND numero_documento_identidad = $2::text)
      ORDER BY (estado_academico = 'CULMINADO_APROBADO') DESC, fecha_inicio DESC`,
    [exp.solicitante_id, exp.solicitante_dni],
  );

  const registrosAcademicosDisponibles: RegistroEstudiosInglesDTO[] = regRes.rows.map((r) => ({
    registroEstudioId: r.registro_estudio_id,
    tipoDocumentoIdentidad: r.tipo_documento_identidad,
    numeroDocumentoIdentidad: r.numero_documento_identidad,
    personaId: r.persona_id,
    apellidosNombres: r.apellidos_nombres,
    codigoMatricula: r.codigo_matricula,
    programaEstudios: r.programa_estudios,
    modalidadEstudio: r.modalidad_estudio,
    nivelAlcanzado: r.nivel_alcanzado,
    ciclosModulosAprobados: normalizarModulos(r.ciclos_modulos_aprobados),
    horasAcademicasTotales: r.horas_academicas_totales,
    creditosTotales: r.creditos_totales ? Number(r.creditos_totales) : null,
    promedioFinal: Number(r.promedio_final),
    notaMinimaAprobatoria: Number(r.nota_minima_aprobatoria),
    fechaInicio: r.fecha_inicio,
    fechaTermino: r.fecha_termino,
    culminado: r.culminado,
    aprobado: r.aprobado,
    numeroActaFinal: r.numero_acta_final,
    estadoAcademico: r.estado_academico,
    observaciones: r.observaciones,
  }));

  const verifRes = await conexion.query<{
    verificacion_id: string;
    expediente_id: string;
    registro_estudio_id: string | null;
    dni_verificado: string;
    culminado_verificado: boolean;
    aprobado_verificado: boolean;
    pago_tesoreria_verificado: boolean;
    numero_recibo_tesoreria: string | null;
    numero_acta_referencia: string | null;
    nivel_acreditado: string | null;
    horas_academicas: number | null;
    promedio_final: string | null;
    detalle_modulos_verificados: unknown;
    resultado: VerificacionAcademicaInglesDTO['resultado'];
    observaciones_academicas: string;
    verificado_por: string;
    verificador_nombre: string | null;
    verificado_en: Date | string;
  }>(
    `SELECT v.verificacion_id::text,
            v.expediente_id::text,
            v.registro_estudio_id::text,
            v.dni_verificado,
            v.culminado_verificado,
            v.aprobado_verificado,
            v.pago_tesoreria_verificado,
            v.numero_recibo_tesoreria,
            v.numero_acta_referencia,
            v.nivel_acreditado,
            v.horas_academicas,
            v.promedio_final::text,
            v.detalle_modulos_verificados,
            v.resultado,
            v.observaciones_academicas,
            v.verificado_por::text,
            COALESCE(pn.nombre_completo, cu.usuario) AS verificador_nombre,
            v.verificado_en
       FROM sigd_doc.verificacion_academica_ingles v
       LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = v.verificado_por
       LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
      WHERE v.expediente_id = $1::uuid AND v.vigente = TRUE
      LIMIT 1`,
    [expedienteId],
  );

  const verificacionAcademica: VerificacionAcademicaInglesDTO | null =
    verifRes.rows.length === 1
      ? {
          verificacionId: verifRes.rows[0].verificacion_id,
          expedienteId: verifRes.rows[0].expediente_id,
          registroEstudioId: verifRes.rows[0].registro_estudio_id,
          dniVerificado: verifRes.rows[0].dni_verificado,
          culminadoVerificado: verifRes.rows[0].culminado_verificado,
          aprobadoVerificado: verifRes.rows[0].aprobado_verificado,
          pagoTesoreriaVerificado: verifRes.rows[0].pago_tesoreria_verificado,
          numeroReciboTesoreria: verifRes.rows[0].numero_recibo_tesoreria,
          numeroActaReferencia: verifRes.rows[0].numero_acta_referencia,
          nivelAcreditado: verifRes.rows[0].nivel_acreditado,
          horasAcademicas: verifRes.rows[0].horas_academicas,
          promedioFinal: verifRes.rows[0].promedio_final ? Number(verifRes.rows[0].promedio_final) : null,
          detalleModulosVerificados: normalizarModulos(verifRes.rows[0].detalle_modulos_verificados),
          resultado: verifRes.rows[0].resultado,
          observacionesAcademicas: verifRes.rows[0].observaciones_academicas,
          verificadoPor: verifRes.rows[0].verificado_por,
          verificadorNombre: verifRes.rows[0].verificador_nombre,
          verificadoEn: toIsoStringOrNull(verifRes.rows[0].verificado_en) ?? '',
        }
      : null;

  const certRes = await conexion.query<{
    certificado_id: string;
    expediente_id: string;
    verificacion_id: string;
    numero_borrador: string;
    numero_certificado: string | null;
    titular_nombre: string;
    titular_documento: string;
    programa_o_centro: string;
    nivel_estudios: string;
    modulos_acreditados: unknown;
    horas_academicas: number;
    promedio_final: string;
    periodo_estudios: string;
    numero_acta: string;
    asunto: string;
    estado: CertificadoInglesDTO['estado'];
    documento_adjunto_id: string | null;
    fecha_proyeccion: string;
    firmado_por: string | null;
    firmante_nombre: string | null;
    firmado_en: Date | string | null;
    hash_pades: string | null;
    cvd: string | null;
  }>(
    `SELECT c.certificado_id::text,
            c.expediente_id::text,
            c.verificacion_id::text,
            c.numero_borrador,
            c.numero_certificado,
            c.titular_nombre,
            c.titular_documento,
            c.programa_o_centro,
            c.nivel_estudios,
            c.modulos_acreditados,
            c.horas_academicas,
            c.promedio_final::text,
            c.periodo_estudios,
            c.numero_acta,
            c.asunto,
            c.estado,
            c.documento_adjunto_id::text,
            c.fecha_proyeccion::text,
            c.firmado_por::text,
            COALESCE(pn.nombre_completo, cu.usuario, fd.firmante) AS firmante_nombre,
            c.firmado_en,
            COALESCE(c.hash_pades, fd.sha256_firmado) AS hash_pades,
            COALESCE(c.cvd, fd.cvd) AS cvd
       FROM sigd_doc.certificado_ingles c
       LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = c.firmado_por
       LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
       LEFT JOIN sigd_doc.firma_digital_documento fd
         ON fd.documento_id = c.documento_adjunto_id
        AND fd.estado = 'FIRMADO_DIGITALMENTE'
      WHERE c.expediente_id = $1::uuid AND c.estado <> 'ANULADO'
      ORDER BY c.creado_en DESC
      LIMIT 1`,
    [expedienteId],
  );

  const certificado: CertificadoInglesDTO | null =
    certRes.rows.length === 1
      ? {
          certificadoId: certRes.rows[0].certificado_id,
          expedienteId: certRes.rows[0].expediente_id,
          modalidadDocumento: 'ELECTRONICO_PADES_HISTORICO',
          verificacionId: certRes.rows[0].verificacion_id,
          numeroBorrador: certRes.rows[0].numero_borrador,
          numeroCertificado: certRes.rows[0].numero_certificado,
          titularNombre: certRes.rows[0].titular_nombre,
          titularDocumento: certRes.rows[0].titular_documento,
          programaOCentro: certRes.rows[0].programa_o_centro,
          nivelEstudios: certRes.rows[0].nivel_estudios,
          modulosAcreditados: normalizarModulos(certRes.rows[0].modulos_acreditados),
          horasAcademicas: certRes.rows[0].horas_academicas,
          promedioFinal: Number(certRes.rows[0].promedio_final),
          periodoEstudios: certRes.rows[0].periodo_estudios,
          numeroActa: certRes.rows[0].numero_acta,
          asunto: certRes.rows[0].asunto,
          estado: certRes.rows[0].estado,
          documentoAdjuntoId: certRes.rows[0].documento_adjunto_id,
          fechaProyeccion: certRes.rows[0].fecha_proyeccion,
          firmadoPor: certRes.rows[0].firmado_por,
          firmanteNombre: certRes.rows[0].firmante_nombre,
          firmadoEn: toIsoStringOrNull(certRes.rows[0].firmado_en),
          hashPades: certRes.rows[0].hash_pades,
          cvd: certRes.rows[0].cvd,
        }
      : null;

  return {
    esCertificadoIngles: true,
    modalidadDocumento: 'ELECTRONICO_PADES_HISTORICO',
    codigoProcedimiento: exp.codigo_tramite,
    procedimientoNombre: exp.denominacion_tramite,
    expediente: {
      expedienteId: exp.expediente_id,
      cut: exp.cut,
      estadoActual: exp.estado_actual,
      areaActualId: exp.area_actual_id,
      areaActualCodigo: exp.area_actual_codigo,
      solicitanteId: exp.solicitante_id,
      solicitanteNombre: exp.solicitante_nombre,
      solicitanteDocumento: exp.solicitante_dni,
    },
    pagoTesoreria,
    checklistObligatorioCompleto,
    observacionesPendientes,
    registrosAcademicosDisponibles,
    verificacionAcademica,
    certificado,
    digitalizadosDisponibles,
    rutasSimplificadas,
  };
}

export interface RegistrarVerificacionAcademicaInput {
  registroEstudioId?: string | null;
  resultado: 'FAVORABLE' | 'OBSERVADO' | 'IMPROCEDENTE';
  observacionesAcademicas: string;
}

async function exigirOperadorVerificacionInglesEnCustodia(
  cliente: PoolClient,
  expedienteId: string,
  usuarioId: string,
  roles: readonly string[],
): Promise<{
  areaCustodiaId: string;
  areaCustodiaCodigo: 'CI' | 'SEC';
  estadoActual: string;
  cut: string;
  solicitanteId: string;
  dniSolicitante: string | null;
}> {
  const rolesPermitidos = new Set(['SECRETARIO', 'COORDINADOR_AREA', 'JEFE_UNIDAD_ACADEMICA']);
  if (!roles.some((r) => rolesPermitidos.has(r)) || roles.some((r) => r === 'ADMINISTRADOR' || r === 'CIUDADANO')) {
    throw new ForbiddenError({
      detail:
        'Solo el responsable autorizado de Centro de Idiomas (CI) o Secretaría Académica (SEC) puede ejecutar la verificación académica del Certificado de Inglés.',
    });
  }
  await exigirNoAutoActuacionSobreExpedientePropio(cliente, usuarioId, expedienteId, 'verificar antecedentes académicos de');

  const expRes = await cliente.query<{
    expediente_id: string;
    cut: string;
    estado_actual: string;
    area_actual_id: string | null;
    area_actual_codigo: string | null;
    solicitante_id: string;
    solicitante_dni: string | null;
    codigo_tramite: string | null;
  }>(
    `SELECT e.expediente_id::text,
            e.codigo_expediente AS cut,
            COALESCE(ultimo.estado_nuevo, e.estado, 'REGISTRADO') AS estado_actual,
            COALESCE(NULLIF(ultimo.area_actual_id, ''), e.area_destino_id::text) AS area_actual_id,
            area_act.codigo AS area_actual_codigo,
            e.solicitante_id::text,
            COALESCE(NULLIF(p.id_documento, ''), e.dni_solicitante) AS solicitante_dni,
            tt.codigo AS codigo_tramite
       FROM sigd_tra.expediente e
       LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
       LEFT JOIN sigd_org.area area_act ON area_act.area_id::text = COALESCE(NULLIF(ultimo.area_actual_id, ''), e.area_destino_id::text)
       LEFT JOIN sigd_doc.expediente doc_exp ON doc_exp.expediente_id = e.expediente_id
       LEFT JOIN sigd_doc.tipo_tramite_tupa tt ON tt.tipo_tramite_id = doc_exp.tipo_tramite_id
       LEFT JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
      WHERE e.expediente_id = $1::uuid
        FOR UPDATE OF e`,
    [expedienteId],
  );

  if (expRes.rowCount !== 1) {
    throw new NotFoundError({ detail: 'El expediente especificado no existe.' });
  }

  const exp = expRes.rows[0];
  if (exp.codigo_tramite !== CODIGO_PROCEDIMIENTO_CERTIFICADO_INGLES) {
    throw new ConflictError({
      code: 'PROCEDIMIENTO_NO_CORRESPONDE',
      detail: 'La verificación de estudios de inglés y emisión de certificado aplica exclusivamente al procedimiento TUPA SUZ26-006.',
    });
  }

  if (exp.estado_actual !== 'EN_REVISION') {
    throw new ConflictError({
      code: 'ESTADO_INCOMPATIBLE_VERIFICACION',
      detail: `El expediente debe estar formalmente recepcionado y EN_REVISION en Centro de Idiomas (CI) o Secretaría Académica (SEC). Estado actual: ${exp.estado_actual}.`,
    });
  }

  if ((exp.area_actual_codigo !== 'CI' && exp.area_actual_codigo !== 'SEC') || !exp.area_actual_id) {
    throw new ForbiddenError({
      detail: `El expediente no se encuentra bajo custodia de Centro de Idiomas (CI) ni Secretaría Académica (SEC). Área actual: ${exp.area_actual_codigo ?? 'Sin asignar'}.`,
    });
  }

  const areaCodigo: 'CI' | 'SEC' = exp.area_actual_codigo;
  const rolesArea = areaCodigo === 'SEC' ? ['SECRETARIO'] : ['COORDINADOR_AREA', 'JEFE_UNIDAD_ACADEMICA', 'SECRETARIO'];

  const adscripcion = await cliente.query<{ autorizado: boolean }>(
    `SELECT EXISTS (
       SELECT 1
         FROM sigd_org.usuario_rol ur
         JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id AND rs.vigente = TRUE
         JOIN sigd_org.rol_permiso rp ON rp.rol_id = rs.rol_id
         JOIN sigd_org.permiso_sistema ps ON ps.permiso_id = rp.permiso_id
        WHERE ur.id_usuario = $1::uuid
          AND rs.codigo = ANY($3::text[])
          AND ur.area_id = $2::uuid
          AND ur.vigente_desde <= now()
          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
          AND ps.codigo IN ('EXPEDIENTE_EVALUAR', 'EXPEDIENTE_RESOLVER', 'RESOLUCION_EMITIR')
     ) AS autorizado`,
    [usuarioId, exp.area_actual_id, rolesArea],
  );

  if (!adscripcion.rows[0]?.autorizado) {
    throw new ForbiddenError({
      detail:
        areaCodigo === 'CI'
          ? 'El usuario no cuenta con asignación vigente y permisos operativos sobre el área Centro de Idiomas (CI).'
          : 'El usuario no cuenta con asignación vigente de Secretaría Académica sobre el área SEC.',
    });
  }

  return {
    areaCustodiaId: exp.area_actual_id,
    areaCustodiaCodigo: areaCodigo,
    estadoActual: exp.estado_actual,
    cut: exp.cut,
    solicitanteId: exp.solicitante_id,
    dniSolicitante: exp.solicitante_dni,
  };
}

async function exigirSecretarioEnCustodiaSec(
  cliente: PoolClient,
  expedienteId: string,
  usuarioId: string,
  roles: readonly string[],
): Promise<{ areaSecId: string; estadoActual: string; cut: string; solicitanteId: string; dniSolicitante: string | null }> {
  if (!roles.includes('SECRETARIO') || roles.some((r) => r === 'ADMINISTRADOR' || r === 'CIUDADANO')) {
    throw new ForbiddenError({
      detail: 'Solo Secretaría Académica (SECRETARIO) puede proyectar el Certificado de Inglés bajo custodia de SEC.',
    });
  }
  await exigirNoAutoActuacionSobreExpedientePropio(cliente, usuarioId, expedienteId, 'verificar o proyectar Certificado de Inglés de');

  const expRes = await cliente.query<{
    expediente_id: string;
    cut: string;
    estado_actual: string;
    area_actual_id: string | null;
    area_actual_codigo: string | null;
    solicitante_id: string;
    solicitante_dni: string | null;
    codigo_tramite: string | null;
  }>(
    `SELECT e.expediente_id::text,
            e.codigo_expediente AS cut,
            COALESCE(ultimo.estado_nuevo, e.estado, 'REGISTRADO') AS estado_actual,
            COALESCE(NULLIF(ultimo.area_actual_id, ''), e.area_destino_id::text) AS area_actual_id,
            area_act.codigo AS area_actual_codigo,
            e.solicitante_id::text,
            COALESCE(NULLIF(p.id_documento, ''), e.dni_solicitante) AS solicitante_dni,
            tt.codigo AS codigo_tramite
       FROM sigd_tra.expediente e
       LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
       LEFT JOIN sigd_org.area area_act ON area_act.area_id::text = COALESCE(NULLIF(ultimo.area_actual_id, ''), e.area_destino_id::text)
       LEFT JOIN sigd_doc.expediente doc_exp ON doc_exp.expediente_id = e.expediente_id
       LEFT JOIN sigd_doc.tipo_tramite_tupa tt ON tt.tipo_tramite_id = doc_exp.tipo_tramite_id
       LEFT JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
      WHERE e.expediente_id = $1::uuid
        FOR UPDATE OF e`,
    [expedienteId],
  );

  if (expRes.rowCount !== 1) {
    throw new NotFoundError({ detail: 'El expediente especificado no existe.' });
  }

  const exp = expRes.rows[0];
  if (exp.codigo_tramite !== CODIGO_PROCEDIMIENTO_CERTIFICADO_INGLES) {
    throw new ConflictError({
      code: 'PROCEDIMIENTO_NO_CORRESPONDE',
      detail: 'La verificación de estudios de inglés y emisión de certificado aplica exclusivamente al procedimiento TUPA SUZ26-006.',
    });
  }

  if (exp.estado_actual !== 'EN_REVISION') {
    throw new ConflictError({
      code: 'ESTADO_INCOMPATIBLE_VERIFICACION',
      detail: `El expediente debe estar formalmente recepcionado y EN_REVISION en Secretaría Académica. Estado actual: ${exp.estado_actual}.`,
    });
  }

  if (exp.area_actual_codigo !== 'SEC' || !exp.area_actual_id) {
    throw new ForbiddenError({
      detail: `El expediente no se encuentra bajo custodia actual de Secretaría Académica (SEC). Área actual: ${exp.area_actual_codigo ?? 'Sin asignar'}.`,
    });
  }

  const adscripcion = await cliente.query<{ autorizado: boolean }>(
    `SELECT EXISTS (
       SELECT 1
         FROM sigd_org.usuario_rol ur
         JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id AND rs.vigente = TRUE
         JOIN sigd_org.rol_permiso rp ON rp.rol_id = rs.rol_id
         JOIN sigd_org.permiso_sistema ps ON ps.permiso_id = rp.permiso_id
        WHERE ur.id_usuario = $1::uuid
          AND rs.codigo = 'SECRETARIO'
          AND ur.area_id = $2::uuid
          AND ur.vigente_desde <= now()
          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
          AND ps.codigo IN ('EXPEDIENTE_EVALUAR', 'EXPEDIENTE_RESOLVER', 'RESOLUCION_EMITIR')
     ) AS autorizado`,
    [usuarioId, exp.area_actual_id],
  );

  if (!adscripcion.rows[0]?.autorizado) {
    throw new ForbiddenError({
      detail: 'El usuario no cuenta con asignación vigente de Secretaría Académica sobre el área SEC.',
    });
  }

  return {
    areaSecId: exp.area_actual_id,
    estadoActual: exp.estado_actual,
    cut: exp.cut,
    solicitanteId: exp.solicitante_id,
    dniSolicitante: exp.solicitante_dni,
  };
}

export async function registrarVerificacionAcademicaIngles(
  cliente: PoolClient,
  expedienteId: string,
  usuarioId: string,
  roles: readonly string[],
  datos: RegistrarVerificacionAcademicaInput,
): Promise<VerificacionAcademicaInglesDTO> {
  const modalidad = await resolverModalidadCertificadoTabla(
    cliente,
    expedienteId,
    'sigd_doc.certificado_ingles',
    'sigd_doc.verificacion_academica_ingles',
  );
  if (modalidad === 'FISICO_DIGITALIZADO') {
    throw new ConflictError({
      code: 'CERTIFICADO_INGLES_MODALIDAD_FISICO_DIGITALIZADO',
      detail: 'SUZ26-006 opera exclusivamente mediante certificado físico digitalizado en PDF; no se generan ni registran calificaciones o antecedentes internos.',
    });
  }
  if (!datos.observacionesAcademicas || datos.observacionesAcademicas.trim().length < 10) {
    throw new ValidationError({
      invalidParams: [{
        name: 'observacionesAcademicas',
        reason: 'Las observaciones de verificación académica deben tener al menos 10 caracteres.',
      }],
    });
  }

  const contextoVerif = await exigirOperadorVerificacionInglesEnCustodia(cliente, expedienteId, usuarioId, roles);
  const contextoSec = {
    areaSecId: contextoVerif.areaCustodiaId,
    areaCustodiaCodigo: contextoVerif.areaCustodiaCodigo,
    estadoActual: contextoVerif.estadoActual,
    cut: contextoVerif.cut,
    solicitanteId: contextoVerif.solicitanteId,
    dniSolicitante: contextoVerif.dniSolicitante,
  };
  const pagoTesoreria = await obtenerResumenPagoTesoreria(cliente, expedienteId);
  const pagoVerificado = pagoTesoreria.estado === 'VERIFICADO';

  let registro: RegistroEstudiosInglesDTO | null = null;
  if (datos.registroEstudioId) {
    const regRes = await cliente.query<{
      registro_estudio_id: string;
      tipo_documento_identidad: string;
      numero_documento_identidad: string;
      persona_id: string | null;
      apellidos_nombres: string;
      codigo_matricula: string | null;
      programa_estudios: string;
      modalidad_estudio: string;
      nivel_alcanzado: string;
      ciclos_modulos_aprobados: unknown;
      horas_academicas_totales: number;
      creditos_totales: string | null;
      promedio_final: string;
      nota_minima_aprobatoria: string;
      fecha_inicio: string;
      fecha_termino: string | null;
      culminado: boolean;
      aprobado: boolean;
      numero_acta_final: string | null;
      estado_academico: RegistroEstudiosInglesDTO['estadoAcademico'];
      observaciones: string | null;
    }>(
      `SELECT registro_estudio_id::text, tipo_documento_identidad, numero_documento_identidad,
              persona_id::text, apellidos_nombres, codigo_matricula, programa_estudios,
              modalidad_estudio, nivel_alcanzado, ciclos_modulos_aprobados,
              horas_academicas_totales, creditos_totales::text, promedio_final::text,
              nota_minima_aprobatoria::text, fecha_inicio::text, fecha_termino::text,
              culminado, aprobado, numero_acta_final, estado_academico, observaciones
         FROM sigd_doc.registro_estudios_ingles
        WHERE registro_estudio_id = $1::uuid`,
      [datos.registroEstudioId],
    );
    if (regRes.rowCount !== 1) {
      throw new NotFoundError({ detail: 'El registro de estudios de inglés seleccionado no existe.' });
    }
    const r = regRes.rows[0];
    const coincideSolicitante =
      (r.persona_id !== null && r.persona_id === contextoSec.solicitanteId) ||
      (contextoSec.dniSolicitante !== null && r.numero_documento_identidad === contextoSec.dniSolicitante);
    if (!coincideSolicitante) {
      throw new ForbiddenError({
        detail: 'El antecedente académico seleccionado no corresponde al titular del expediente.',
      });
    }
    registro = {
      registroEstudioId: r.registro_estudio_id,
      tipoDocumentoIdentidad: r.tipo_documento_identidad,
      numeroDocumentoIdentidad: r.numero_documento_identidad,
      personaId: r.persona_id,
      apellidosNombres: r.apellidos_nombres,
      codigoMatricula: r.codigo_matricula,
      programaEstudios: r.programa_estudios,
      modalidadEstudio: r.modalidad_estudio,
      nivelAlcanzado: r.nivel_alcanzado,
      ciclosModulosAprobados: normalizarModulos(r.ciclos_modulos_aprobados),
      horasAcademicasTotales: r.horas_academicas_totales,
      creditosTotales: r.creditos_totales ? Number(r.creditos_totales) : null,
      promedioFinal: Number(r.promedio_final),
      notaMinimaAprobatoria: Number(r.nota_minima_aprobatoria),
      fechaInicio: r.fecha_inicio,
      fechaTermino: r.fecha_termino,
      culminado: r.culminado,
      aprobado: r.aprobado,
      numeroActaFinal: r.numero_acta_final,
      estadoAcademico: r.estado_academico,
      observaciones: r.observaciones,
    };
  }

  const modulos = registro?.ciclosModulosAprobados ?? [];
  const modulosTodosAprobados = modulos.length > 0 && modulos.every((m) => m.estado.toUpperCase() === 'APROBADO');
  const promedioAprobado = registro !== null && registro.promedioFinal >= registro.notaMinimaAprobatoria;
  const culminadoVerificado = Boolean(registro?.culminado && registro.estadoAcademico === 'CULMINADO_APROBADO');
  const aprobadoVerificado = Boolean(registro?.aprobado && modulosTodosAprobados && promedioAprobado);

  if (datos.resultado === 'FAVORABLE') {
    if (!pagoVerificado) {
      throw new ConflictError({
        code: 'PAGO_TESORERIA_REQUERIDO',
        detail: 'No se puede emitir verificación favorable: el derecho de S/ 100.00 aún no figura como VERIFICADO en Tesorería.',
      });
    }
    const obsRes = await cliente.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM sigd_rut.expediente_observacion WHERE expediente_id = $1::uuid AND estado = 'PENDIENTE'`,
      [expedienteId],
    );
    if (Number(obsRes.rows[0]?.total ?? '0') > 0) {
      throw new ConflictError({
        code: 'OBSERVACIONES_PENDIENTES',
        detail: 'No se puede emitir verificación favorable mientras existan observaciones administrativas pendientes de subsanación.',
      });
    }
    const checklistRes = await cliente.query<{ faltantes: string }>(
      `SELECT COUNT(*)::text AS faltantes
         FROM sigd_doc.expediente doc_exp
         JOIN sigd_doc.requisito r ON r.tipo_tramite_id = doc_exp.tipo_tramite_id AND r.obligatorio = TRUE
         LEFT JOIN sigd_doc.expediente_requisito er
           ON er.expediente_id = doc_exp.expediente_id AND er.requisito_id = r.requisito_id
        WHERE doc_exp.expediente_id = $1::uuid AND COALESCE(er.cumplido, FALSE) = FALSE`,
      [expedienteId],
    );
    if (Number(checklistRes.rows[0]?.faltantes ?? '0') > 0) {
      throw new ConflictError({
        code: 'CHECKLIST_INCOMPLETO',
        detail: 'Debe completar la calificación favorable de los requisitos TUPA obligatorios (FUT y Pago en Tesorería) antes de aprobar la verificación académica.',
      });
    }
    if (!registro || !culminadoVerificado || !aprobadoVerificado) {
      throw new ConflictError({
        code: 'ANTECEDENTE_ACADEMICO_NO_APTO',
        detail: 'Opción A requiere estudios de inglés formalmente CULMINADOS y APROBADOS en el IESTP Suiza. El antecedente seleccionado no acredita ambos requisitos.',
      });
    }
  }

  // Verificar si ya existe un certificado elevado a firma o emitido que impediría cambiar la verificación
  const certActivo = await cliente.query<{ estado: string }>(
    `SELECT estado FROM sigd_doc.certificado_ingles WHERE expediente_id = $1::uuid AND estado <> 'ANULADO' LIMIT 1`,
    [expedienteId],
  );
  if (certActivo.rows[0] && ['EN_FIRMA', 'EMITIDO_FIRMADO', 'NOTIFICADO'].includes(certActivo.rows[0].estado)) {
    throw new ConflictError({
      code: 'CERTIFICADO_EN_DESPACHO_O_FIRMADO',
      detail: `No es posible alterar la verificación académica porque el certificado ya se encuentra en estado ${certActivo.rows[0].estado}.`,
    });
  }

  const verifVigente = await cliente.query<{
    registro_estudio_id: string | null;
    resultado: string;
    observaciones_academicas: string;
  }>(
    `SELECT registro_estudio_id::text, resultado, observaciones_academicas
       FROM sigd_doc.verificacion_academica_ingles
      WHERE expediente_id = $1::uuid AND vigente = TRUE
      LIMIT 1`,
    [expedienteId],
  );
  const previa = verifVigente.rows[0];
  if (
    previa &&
    previa.resultado === datos.resultado &&
    (previa.registro_estudio_id ?? null) === (registro?.registroEstudioId ?? null) &&
    previa.observaciones_academicas.trim() === datos.observacionesAcademicas.trim()
  ) {
    throw new ConflictError({
      code: 'VERIFICACION_ACADEMICA_DUPLICADA',
      detail: 'Esta verificación académica ya fue registrada y permanece vigente para el expediente.',
    });
  }

  await cliente.query(
    `UPDATE sigd_doc.verificacion_academica_ingles SET vigente = FALSE WHERE expediente_id = $1::uuid AND vigente = TRUE`,
    [expedienteId],
  );

  const inserted = await cliente.query<{ verificacion_id: string; verificado_en: Date }>(
    `INSERT INTO sigd_doc.verificacion_academica_ingles (
        expediente_id, registro_estudio_id, dni_verificado,
        culminado_verificado, aprobado_verificado, pago_tesoreria_verificado,
        numero_recibo_tesoreria, numero_acta_referencia, nivel_acreditado,
        horas_academicas, promedio_final, detalle_modulos_verificados,
        resultado, observaciones_academicas, verificado_por, vigente,
        area_verificadora_codigo
     ) VALUES (
        $1::uuid, $2::uuid, $3,
        $4, $5, $6,
        $7, $8, $9,
        $10, $11, $12::jsonb,
        $13, $14, $15::uuid, TRUE,
        $16
     ) RETURNING verificacion_id::text, verificado_en`,
    [
      expedienteId,
      registro?.registroEstudioId ?? null,
      registro?.numeroDocumentoIdentidad ?? contextoSec.dniSolicitante ?? 'NO_ESPECIFICADO',
      culminadoVerificado,
      aprobadoVerificado,
      pagoVerificado,
      pagoTesoreria.numeroRecibo,
      registro?.numeroActaFinal ?? null,
      registro?.nivelAlcanzado ?? null,
      registro?.horasAcademicasTotales ?? null,
      registro?.promedioFinal ?? null,
      JSON.stringify(modulos),
      datos.resultado,
      datos.observacionesAcademicas.trim(),
      usuarioId,
      contextoSec.areaCustodiaCodigo,
    ],
  );

  await registrarMutacion(cliente, {
    esquema: 'sigd_doc',
    tabla: 'verificacion_academica_ingles',
    operacion: 'INSERT',
    usuario_id: usuarioId,
    datos_despues: {
      verificacion_id: inserted.rows[0].verificacion_id,
      expediente_id: expedienteId,
      cut: contextoSec.cut,
      resultado: datos.resultado,
      culminado_verificado: culminadoVerificado,
      aprobado_verificado: aprobadoVerificado,
      pago_tesoreria_verificado: pagoVerificado,
      numero_acta: registro?.numeroActaFinal ?? null,
    },
  });

  const estadoActualizado = await obtenerEstadoCertificadoInglesExpediente(cliente, expedienteId);
  if (!estadoActualizado?.verificacionAcademica) {
    throw new Error('No se pudo recuperar la verificación académica registrada.');
  }
  return estadoActualizado.verificacionAcademica;
}

export async function proyectarCertificadoIngles(
  cliente: PoolClient,
  expedienteId: string,
  usuarioId: string,
  roles: readonly string[],
  datos?: { asunto?: string; periodoEstudios?: string },
): Promise<CertificadoInglesDTO> {
  const modalidad = await resolverModalidadCertificadoTabla(
    cliente,
    expedienteId,
    'sigd_doc.certificado_ingles',
    'sigd_doc.verificacion_academica_ingles',
  );
  if (modalidad === 'FISICO_DIGITALIZADO') {
    throw new ConflictError({
      code: 'CERTIFICADO_INGLES_MODALIDAD_FISICO_DIGITALIZADO',
      detail: 'No está permitido generar ni proyectar certificados desde SIGD en modalidad físico digitalizado.',
    });
  }
  const contextoSec = await exigirSecretarioEnCustodiaSec(cliente, expedienteId, usuarioId, roles);
  const estadoPrevio = await obtenerEstadoCertificadoInglesExpediente(cliente, expedienteId);
  if (!estadoPrevio) {
    throw new NotFoundError({ detail: 'Expediente no encontrado.' });
  }

  if (estadoPrevio.pagoTesoreria.estado !== 'VERIFICADO') {
    throw new ConflictError({
      code: 'PAGO_TESORERIA_REQUERIDO',
      detail: 'El pago del derecho de tramitación (S/ 100.00) debe estar VERIFICADO en Tesorería para proyectar el certificado.',
    });
  }

  const verif = estadoPrevio.verificacionAcademica;
  if (!verif || verif.resultado !== 'FAVORABLE' || !verif.culminadoVerificado || !verif.aprobadoVerificado) {
    throw new ConflictError({
      code: 'VERIFICACION_ACADEMICA_FAVORABLE_REQUERIDA',
      detail: 'Secretaría Académica debe registrar previamente la Verificación Académica FAVORABLE acreditando estudios de inglés culminados y aprobados en el IESTP Suiza.',
    });
  }

  if (estadoPrevio.certificado && ['EN_FIRMA', 'EMITIDO_FIRMADO', 'NOTIFICADO'].includes(estadoPrevio.certificado.estado)) {
    throw new ConflictError({
      code: 'CERTIFICADO_YA_ELEVADO_O_EMITIDO',
      detail: `El expediente ya cuenta con el certificado ${estadoPrevio.certificado.numeroCertificado || estadoPrevio.certificado.numeroBorrador} en estado ${estadoPrevio.certificado.estado}.`,
    });
  }

  const reg = estadoPrevio.registrosAcademicosDisponibles.find((r) => r.registroEstudioId === verif.registroEstudioId);
  if (!reg) {
    throw new ConflictError({
      code: 'REGISTRO_ACADEMICO_NO_ENCONTRADO',
      detail: 'No se encontró el registro de estudios vinculado a la verificación académica favorable.',
    });
  }

  const tipoDocRes = await cliente.query<{ tipo_documental_id: string }>(
    `SELECT tipo_documental_id::text FROM sigd_doc.tipo_documento WHERE codigo = 'CERTIFICADO_INGLES' AND vigente = TRUE LIMIT 1`,
  );
  const tipoDocId = tipoDocRes.rows[0]?.tipo_documental_id;
  if (!tipoDocId) {
    throw new Error("El tipo documental 'CERTIFICADO_INGLES' no se encuentra configurado en sigd_doc.tipo_documento.");
  }

  const anio = new Date().getFullYear();
  let numeroBorrador = estadoPrevio.certificado?.numeroBorrador;
  if (!numeroBorrador) {
    await cliente.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`secuencia_certificado_ingles_${anio}`]);
    const seqRes = await cliente.query<{ max_correlativo: string }>(
      `SELECT COALESCE(MAX(
         NULLIF(regexp_replace(numero_borrador, '^.*-([0-9]+)$', '\\1'), numero_borrador)::int
       ), 0)::text AS max_correlativo
         FROM sigd_doc.certificado_ingles
        WHERE EXTRACT(YEAR FROM fecha_proyeccion) = $1`,
      [anio],
    );
    const siguiente = (parseInt(seqRes.rows[0]?.max_correlativo ?? '0', 10) || 0) + 1;
    numeroBorrador = `BORR-CERT-ING-${anio}-${String(siguiente).padStart(6, '0')}`;
  }

  const periodoEstudios =
    datos?.periodoEstudios?.trim() ||
    `${reg.fechaInicio} al ${reg.fechaTermino ?? 'Culminado'}`;
  const asunto =
    datos?.asunto?.trim() ||
    `Certificado de Idioma Inglés por estudios culminados y aprobados en el IESTP "Suiza" (${reg.nivelAlcanzado})`;
  const actaAcademica = reg.numeroActaFinal || `ACT-IDI-${anio}`;
  const nombreDirectorRes = await cliente.query<{ nombre: string }>(
    `SELECT COALESCE(pn.nombre_completo, cu.usuario) AS nombre
       FROM sigd_org.facultad_despacho fd
       JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = fd.usuario_id
       LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
      WHERE fd.vigente = TRUE
      ORDER BY fd.emitido_en DESC
      LIMIT 1`,
  );
  const nombreDirector = nombreDirectorRes.rows[0]?.nombre || 'Dirección General — IESTP "Suiza"';
  const nombreRespCiRes = await cliente.query<{ nombre: string }>(
    `SELECT COALESCE(pn.nombre_completo, cu.usuario) AS nombre
       FROM sigd_org.unidad_responsable ur
       JOIN sigd_org.area a ON a.area_id = ur.area_id AND a.codigo = 'CI'
       JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ur.id_usuario
       LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
      WHERE ur.vigente_hasta IS NULL AND ur.revocado_en IS NULL
      ORDER BY ur.vigente_desde DESC
      LIMIT 1`,
  );
  const nombreRespCi = nombreRespCiRes.rows[0]?.nombre || 'Responsable del Centro de Idiomas — IESTP "Suiza"';

  const contenidoPdf: ContenidoResolucion = {
    titulo: 'CERTIFICADO DE IDIOMA INGLÉS',
    subtitulo: `Documento Proyectado N.° ${numeroBorrador} | Expediente ${contextoSec.cut} | TUPA SUZ26-006`,
    bloques: [
      {
        tipo: 'parrafo',
        alineacion: 'justificado',
        texto: `La Dirección General del Instituto de Educación Superior Tecnológico Público "Suiza" de Pucallpa, de conformidad con la verificación académica institucional emitida por el Centro de Idiomas y refrendada por Secretaría Académica (Acta Final N.° ${actaAcademica}), habiendo acreditado el derecho de tramitación correspondiente (Recibo de Tesorería N.° ${estadoPrevio.pagoTesoreria.numeroRecibo ?? 'VERIFICADO'}), certifica que:`,
      },
      {
        tipo: 'encabezado',
        nivel: 2,
        alineacion: 'centro',
        texto: `${reg.apellidosNombres.toUpperCase()} — DNI N.° ${reg.numeroDocumentoIdentidad}`,
      },
      {
        tipo: 'parrafo',
        alineacion: 'justificado',
        texto: `Ha culminado y aprobado satisfactoriamente los estudios oficiales de Idioma Inglés cursados en el propio IESTP "Suiza" (${reg.programaEstudios}), alcanzando el nivel: ${reg.nivelAlcanzado}, durante el periodo académico ${periodoEstudios}, con un total de ${reg.horasAcademicasTotales} horas académicas y promedio final de ${reg.promedioFinal.toFixed(2)} (escala vigesimal, nota mínima aprobatoria ${reg.notaMinimaAprobatoria.toFixed(2)}).`,
      },
      {
        tipo: 'encabezado',
        nivel: 3,
        alineacion: 'izquierda',
        texto: 'DETALLE DE MÓDULOS Y UNIDADES ACREDITADAS:',
      },
      {
        tipo: 'tabla',
        columnas: ['Módulo / Nivel', 'Periodo', 'Horas', 'Nota', 'Condición'],
        anchosRelativos: [0.36, 0.18, 0.14, 0.14, 0.18],
        filas: reg.ciclosModulosAprobados.map((m) => [
          m.modulo,
          m.periodo,
          String(m.horas),
          Number(m.nota).toFixed(2),
          m.estado,
        ]),
      },
      {
        tipo: 'parrafo',
        alineacion: 'justificado',
        texto: `Se expide el presente certificado oficial a solicitud del interesado(a) para los fines académicos y laborales pertinentes, sujeto a suscripción digital institucional mediante Pasarela ReFirma y verificación pública por Código de Verificación Digital (CVD).`,
      },
      {
        tipo: 'parrafo',
        alineacion: 'derecha',
        texto: `Pucallpa, ${formatearFechaLargaEspanol(new Date())}.`,
      },
      {
        tipo: 'firma',
        alineacion: 'centro',
        cargo: 'Responsable del Centro de Idiomas — IESTP "Suiza"',
        nombre: nombreRespCi,
      },
      {
        tipo: 'firma',
        alineacion: 'centro',
        cargo: 'Director General del IESTP "Suiza"',
        nombre: nombreDirector,
      },
    ],
  };

  const pdfGenerado = await a4GeneratorService.generar(contenidoPdf, {
    membrete: {
      institucion: 'INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA"',
      unidad: 'CENTRO DE IDIOMAS',
      direccion: 'Carretera Federico Basadre Km. 5.700 — Pucallpa, Ucayali, Perú · RUC 20154572873',
      estiloEncabezado: 'CENTRADO_INSTITUCIONAL',
      subtituloAcademico: 'Demostración académica — Sin validez institucional oficial',
      tipoDocumento: 'CERTIFICADO DE IDIOMA INGLÉS',
      numeroDocumento: `N.° ${numeroBorrador}`,
      correlativo: `${numeroBorrador} · Expediente ${contextoSec.cut}`,
      sigla: `IESTP Público "Suiza" · Centro de Idiomas · ${numeroBorrador}`,
      logoPngBytes: cargarInsigniaSuizaPng() ?? undefined,
      esModoDemoDnie: true,
      pieNota: 'Documento de demostración académica — Sin validez institucional oficial',
    },
    margenesMm: { superior: 18, inferior: 18, izquierdo: 18, derecho: 18 },
  });

  const s3Key = `certificados/${numeroBorrador}.pdf`;
  const subido = await subirPdfCertificadoS3(s3Key, pdfGenerado.bytes);
  const nombreArchivo = `${numeroBorrador}.pdf`;

  let documentoAdjuntoId: string;
  const existentePdf = await cliente.query<{ documento_adjunto_id: string }>(
    `SELECT documento_adjunto_id::text
       FROM sigd_doc.documento_adjunto
      WHERE expediente_id = $1::uuid AND s3_key = $2
      LIMIT 1`,
    [expedienteId, s3Key],
  );

  if (existentePdf.rows[0]) {
    documentoAdjuntoId = existentePdf.rows[0].documento_adjunto_id;
    await cliente.query(
      `UPDATE sigd_doc.documento_adjunto
          SET sha256 = $2, tamano_bytes = $3, nombre_archivo = $4, mime_type = 'application/pdf'
        WHERE documento_adjunto_id = $1::uuid`,
      [documentoAdjuntoId, subido.sha256, subido.tamanoBytes, nombreArchivo],
    );
  } else {
    const adjInsert = await cliente.query<{ documento_adjunto_id: string }>(
      `INSERT INTO sigd_doc.documento_adjunto (
         expediente_id, nombre_archivo, mime_type, tamano_bytes, sha256,
         s3_bucket, s3_key, tipo_documental_id, subido_por
       ) VALUES (
         $1::uuid, $2, 'application/pdf', $3, $4,
         $5, $6, $7::uuid, $8::uuid
       ) RETURNING documento_adjunto_id::text`,
      [
        expedienteId,
        nombreArchivo,
        subido.tamanoBytes,
        subido.sha256,
        subido.bucket,
        subido.key,
        tipoDocId,
        usuarioId,
      ],
    );
    documentoAdjuntoId = adjInsert.rows[0].documento_adjunto_id;

    const folRes = await cliente.query<{ folio_inicio: number }>(
      `SELECT COALESCE(MAX(folio_fin), 0) + 1 AS folio_inicio
         FROM sigd_tra.expediente_documento_folio
        WHERE expediente_id = $1::uuid`,
      [expedienteId],
    );
    const folioInicio = Number(folRes.rows[0]?.folio_inicio ?? 1);
    const folioFin = folioInicio + Math.max(1, pdfGenerado.paginas) - 1;
    await cliente.query(
      `INSERT INTO sigd_tra.expediente_documento_folio (
         expediente_id, id_documento, folio_inicio, folio_fin, asignado_por
       ) VALUES ($1::uuid, $2::uuid, $3, $4, $5::uuid)`,
      [expedienteId, documentoAdjuntoId, folioInicio, folioFin, usuarioId],
    );
  }

  let certificadoId: string;
  if (estadoPrevio.certificado) {
    certificadoId = estadoPrevio.certificado.certificadoId;
    await cliente.query(
      `UPDATE sigd_doc.certificado_ingles
          SET verificacion_id = $2::uuid,
              titular_nombre = $3,
              titular_documento = $4,
              programa_o_centro = $5,
              nivel_estudios = $6,
              modulos_acreditados = $7::jsonb,
              horas_academicas = $8,
              promedio_final = $9,
              periodo_estudios = $10,
              numero_acta = $11,
              asunto = $12,
              documento_adjunto_id = $13::uuid,
              proyectado_por = $14::uuid
        WHERE certificado_id = $1::uuid`,
      [
        certificadoId,
        verif.verificacionId,
        reg.apellidosNombres,
        reg.numeroDocumentoIdentidad,
        reg.programaEstudios,
        reg.nivelAlcanzado,
        JSON.stringify(reg.ciclosModulosAprobados),
        reg.horasAcademicasTotales,
        reg.promedioFinal,
        periodoEstudios,
        actaAcademica,
        asunto,
        documentoAdjuntoId,
        usuarioId,
      ],
    );
  } else {
    const certInsert = await cliente.query<{ certificado_id: string }>(
      `INSERT INTO sigd_doc.certificado_ingles (
         expediente_id, verificacion_id, numero_borrador,
         titular_persona_id, titular_nombre, titular_documento,
         programa_o_centro, nivel_estudios, modulos_acreditados,
         horas_academicas, promedio_final, periodo_estudios,
         numero_acta, asunto, estado, documento_adjunto_id, proyectado_por
       ) VALUES (
         $1::uuid, $2::uuid, $3,
         $4::uuid, $5, $6,
         $7, $8, $9::jsonb,
         $10, $11, $12,
         $13, $14, 'BORRADOR_PENDIENTE_FIRMA', $15::uuid, $16::uuid
       ) RETURNING certificado_id::text`,
      [
        expedienteId,
        verif.verificacionId,
        numeroBorrador,
        contextoSec.solicitanteId,
        reg.apellidosNombres,
        reg.numeroDocumentoIdentidad,
        reg.programaEstudios,
        reg.nivelAlcanzado,
        JSON.stringify(reg.ciclosModulosAprobados),
        reg.horasAcademicasTotales,
        reg.promedioFinal,
        periodoEstudios,
        actaAcademica,
        asunto,
        documentoAdjuntoId,
        usuarioId,
      ],
    );
    certificadoId = certInsert.rows[0].certificado_id;
  }

  await registrarMutacion(cliente, {
    esquema: 'sigd_doc',
    tabla: 'certificado_ingles',
    operacion: estadoPrevio.certificado ? 'UPDATE' : 'INSERT',
    usuario_id: usuarioId,
    datos_despues: {
      certificado_id: certificadoId,
      expediente_id: expedienteId,
      cut: contextoSec.cut,
      numero_borrador: numeroBorrador,
      documento_adjunto_id: documentoAdjuntoId,
      sha256: subido.sha256,
      estado: 'BORRADOR_PENDIENTE_FIRMA',
    },
  });

  await insertarEvento(cliente, {
    agregado: 'certificado_ingles',
    tipo_evento: 'CertificadoInglesProyectado',
    payload: {
      identidad: { expediente_id: expedienteId, cut: contextoSec.cut, certificado_id: certificadoId },
      contexto: { usuario_actor_id: usuarioId, area_id: contextoSec.areaSecId },
      datos_especificos: { numero_borrador: numeroBorrador, documento_adjunto_id: documentoAdjuntoId },
    },
  });

  const actualizado = await obtenerEstadoCertificadoInglesExpediente(cliente, expedienteId);
  if (!actualizado?.certificado) {
    throw new Error('No se pudo recuperar el Certificado de Inglés proyectado.');
  }
  return actualizado.certificado;
}

/**
 * Reserva atómicamente el correlativo oficial definitivo del Certificado de Inglés en
 * sigd_doc.correlativo_serie antes de la firma digital (idempotente en reintentos, sin firmado_en)
 * y genera el PDF A4 definitivo con el número oficial estampado ANTES de la firma criptográfica.
 */
export async function reservarCorrelativoOficialCertificadoInglesParaFirma(
  cliente: PoolClient,
  expedienteId: string,
  usuarioId: string,
  opciones?: { anio?: number; areaCodigo?: string; institucionId?: string },
): Promise<{
  certificadoId: string;
  numeroCertificado: string;
  estado: string;
  pdfBytes: Uint8Array;
  sha256: string;
  reutilizado: boolean;
}> {
  const modalidad = await resolverModalidadCertificadoTabla(
    cliente,
    expedienteId,
    'sigd_doc.certificado_ingles',
    'sigd_doc.verificacion_academica_ingles',
  );
  if (modalidad === 'FISICO_DIGITALIZADO') {
    throw new ConflictError({
      code: 'CERTIFICADO_INGLES_NO_REQUIERE_FIRMA_DIGITAL',
      detail: 'El certificado de inglés físico digitalizado ya cuenta con firmas manuscritas y sellos físicos; no requiere firma DNIe ni intervención de DG.',
    });
  }
  const cur = await cliente.query<{
    certificado_id: string;
    numero_borrador: string;
    numero_certificado: string | null;
    titular_nombre: string;
    titular_documento: string;
    programa_o_centro: string;
    nivel_estudios: string;
    horas_academicas: number;
    promedio_final: string;
    periodo_estudios: string;
    numero_acta: string;
    estado: string;
  }>(
    `SELECT certificado_id::text, numero_borrador, numero_certificado,
            titular_nombre, titular_documento, programa_o_centro, nivel_estudios,
            horas_academicas, promedio_final::text, periodo_estudios, numero_acta, estado
       FROM sigd_doc.certificado_ingles
      WHERE expediente_id = $1::uuid AND estado <> 'ANULADO'
      FOR UPDATE`,
    [expedienteId],
  );
  if (cur.rows.length !== 1) {
    throw new NotFoundError({ detail: 'No existe un certificado de inglés proyectado para preparar a firma.' });
  }
  const cert = cur.rows[0];
  if (cert.estado === 'EMITIDO_FIRMADO' || cert.estado === 'NOTIFICADO') {
    throw new ConflictError({
      code: 'CERTIFICADO_YA_FIRMADO',
      detail: 'No se puede modificar la numeración de un certificado de inglés ya firmado.',
    });
  }

  let numeroCertificado = cert.numero_certificado;
  let reutilizado = false;
  if (numeroCertificado) {
    reutilizado = true;
  } else {
    const anio = opciones?.anio ?? new Date().getUTCFullYear();
    const areaCodigo = (opciones?.areaCodigo ?? 'SEC').toUpperCase();
    const institucionId = opciones?.institucionId ?? '018f9805-51aa-7000-8111-2b00c3f00001';
    await cliente.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`serie_hist_ing:${institucionId}:${areaCodigo}:${anio}`]);
    const histRes = await cliente.query<{ max_hist: number }>(
      `SELECT COALESCE(MAX(
         NULLIF(regexp_replace(numero_certificado, '^.*-([0-9]+)$', '\\1'), numero_certificado)::int
       ), 0)::int AS max_hist
         FROM sigd_doc.certificado_ingles
        WHERE numero_certificado LIKE 'CERT-ING-' || $1::text || '-%'`,
      [anio],
    );
    const maxHist = Number(histRes.rows[0]?.max_hist ?? 0);
    const serieRes = await cliente.query<{ ultimo_correlativo: number }>(
      `INSERT INTO sigd_doc.correlativo_serie (
         institucion_id, tipo_codigo, area_codigo, anio, prefijo_serie, patron_nomenclatura, ultimo_correlativo
       ) VALUES ($1::uuid, 'CERTIFICADO_IDIOMAS', $2, $3, 'CERT-ING', '{PREFIJO}-{ANIO}-{CORRELATIVO}', $4::int + 1)
       ON CONFLICT (institucion_id, tipo_codigo, area_codigo, anio, prefijo_serie)
       DO UPDATE SET ultimo_correlativo = GREATEST(sigd_doc.correlativo_serie.ultimo_correlativo, $4::int) + 1, actualizado_en = now()
       RETURNING ultimo_correlativo`,
      [institucionId, areaCodigo, anio, maxHist],
    );
    numeroCertificado = `CERT-ING-${anio}-${String(Number(serieRes.rows[0].ultimo_correlativo)).padStart(6, '0')}`;
    await cliente.query(
      `UPDATE sigd_doc.certificado_ingles
          SET numero_certificado = $2, estado = 'EN_FIRMA'
        WHERE certificado_id = $1::uuid`,
      [cert.certificado_id, numeroCertificado],
    );
  }

  const pdfGenerado = await a4GeneratorService.generar(
    {
      bloques: [
        {
          tipo: 'tabla',
          cuerpo: 8.8,
          espacioAntes: 4,
          espacioDespues: 8,
          columnas: ['DATOS DEL ESTUDIANTE', 'ACREDITACIÓN DE IDIOMA'],
          anchosRelativos: [0.34, 0.66],
          filas: [
            ['Apellidos y nombres:', cert.titular_nombre.toUpperCase()],
            ['Documento de identidad (DNI):', cert.titular_documento],
            ['Idioma acreditado:', 'Inglés'],
            ['Nivel alcanzado:', cert.nivel_estudios],
            ['Centro / Programa:', cert.programa_o_centro],
            ['Periodo académico:', cert.periodo_estudios],
            ['Horas y promedio final:', `${cert.horas_academicas} horas académicas · Promedio: ${cert.promedio_final}`],
            ['Acta de evaluación:', `Acta N.° ${cert.numero_acta}`],
          ],
        },
        {
          tipo: 'parrafo',
          alineacion: 'justificado',
          cuerpo: 9.2,
          espacioAntes: 4,
          espacioDespues: 8,
          texto: `El Instituto de Educación Superior Tecnológico Público "Suiza", a través de su Centro de Idiomas y con la conformidad académica de Secretaría Académica, certifica que ${cert.titular_nombre.toUpperCase()} (DNI N.° ${cert.titular_documento}) ha culminado y aprobado satisfactoriamente el nivel ${cert.nivel_estudios} del idioma Inglés durante el periodo ${cert.periodo_estudios}, acumulando ${cert.horas_academicas} horas académicas con un promedio final de ${cert.promedio_final}.`,
        },
      ],
    },
    {
      membrete: {
        institucion: 'INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA"',
        unidad: 'CENTRO DE IDIOMAS',
        direccion: 'Carretera Federico Basadre Km. 5.700 — Pucallpa, Ucayali, Perú · RUC 20154572873',
        estiloEncabezado: 'CENTRADO_INSTITUCIONAL',
        subtituloAcademico: 'Demostración académica — Sin validez institucional oficial',
        tipoDocumento: 'CERTIFICADO DE IDIOMA INGLÉS',
        numeroDocumento: `N.° ${numeroCertificado}`,
        correlativo: numeroCertificado,
        sigla: `IESTP Público "Suiza" · Centro de Idiomas · ${numeroCertificado}`,
        logoPngBytes: cargarInsigniaSuizaPng() ?? undefined,
        esModoDemoDnie: true,
        pieNota: 'Documento de demostración académica — Sin validez institucional oficial',
      },
      margenesMm: { superior: 18, inferior: 18, izquierdo: 18, derecho: 18 },
      reservaFirmaDigital: {
        cantidadFirmantes: 2,
        incluirBloqueQrCvd: true,
        firmantesEtiquetas: [
          {
            orden: 1,
            cargo: 'Secretario(a) Académico(a)',
            subtitulo: 'Centro de Idiomas — Secretaría Académica',
            motivo: 'Conformidad académica de idiomas',
          },
          {
            orden: 2,
            cargo: 'Director(a) General',
            subtitulo: 'IESTP Público "Suiza"',
            motivo: 'Aprobación del certificado de idiomas',
          },
        ],
      },
    },
  );
  const sha256 = createHash('sha256').update(Buffer.from(pdfGenerado.bytes)).digest('hex');

  await registrarMutacion(cliente, {
    esquema: 'sigd_doc',
    tabla: 'certificado_ingles',
    operacion: 'UPDATE',
    usuario_id: usuarioId,
    datos_despues: {
      accion: 'RESERVA_OFICIAL_PRE_FIRMA',
      certificado_id: cert.certificado_id,
      numero_certificado: numeroCertificado,
      sha256_pdf_preparado: sha256,
      reutilizado,
    },
  });

  return {
    certificadoId: cert.certificado_id,
    numeroCertificado,
    estado: 'EN_FIRMA',
    pdfBytes: pdfGenerado.bytes,
    sha256,
    reutilizado,
  };
}

export async function vincularCertificadoInglesDigitalizado(
  cliente: PoolClient,
  expedienteId: string,
  usuarioId: string,
  roles: readonly string[],
  datos: {
    documentoAdjuntoId: string;
    referenciaCertificadoFisico: string;
    fechaEmisionFisica?: string | null;
    asunto?: string;
    areaActivaId?: string | null;
  },
): Promise<CertificadoInglesDTO> {
  const esRolProhibido = roles.some((r) => r === 'ADMINISTRADOR' || r === 'CIUDADANO');
  const tieneRolSecretario = roles.includes('SECRETARIO') && !esRolProhibido;
  const esOperadorInterno = !esRolProhibido && roles.length > 0;
  if (!esOperadorInterno) {
    throw new ForbiddenError({
      detail: 'Solo el responsable del Centro de Idiomas (CI) o Secretaría Académica (SEC) pueden incorporar el certificado físico digitalizado.',
    });
  }

  const referenciaLimpia = (datos.referenciaCertificadoFisico ?? '').trim();
  if (referenciaLimpia.length < 3 || referenciaLimpia.length > 120) {
    throw new ValidationError({
      invalidParams: [{
        name: 'referenciaCertificadoFisico',
        reason: 'Debe indicar la referencia del certificado físico original (entre 3 y 120 caracteres).',
      }],
    });
  }

  await exigirNoAutoActuacionSobreExpedientePropio(
    cliente,
    usuarioId,
    expedienteId,
    'vincular certificado de inglés físico digitalizado de',
  );

  const modalidad = await resolverModalidadCertificadoTabla(
    cliente,
    expedienteId,
    'sigd_doc.certificado_ingles',
    'sigd_doc.verificacion_academica_ingles',
  );
  if (modalidad !== 'FISICO_DIGITALIZADO') {
    throw new ConflictError({
      code: 'EXPEDIENTE_HISTORICO_PADES_NO_ADMITE_CAMBIO_MODALIDAD',
      detail: 'Este expediente pertenece a la modalidad histórica PAdES y no puede reclasificarse como físico digitalizado.',
    });
  }

  const expRes = await cliente.query<{
    expediente_id: string;
    cut: string;
    estado_actual: string;
    area_actual_id: string | null;
    area_codigo: string | null;
    solicitante_id: string;
    solicitante_nombre: string;
    solicitante_documento: string | null;
  }>(
    `SELECT e.expediente_id::text,
            e.codigo_expediente AS cut,
            COALESCE(ultimo.estado_nuevo, e.estado) AS estado_actual,
            COALESCE(ultimo.area_actual_id::text, e.area_actual_id::text) AS area_actual_id,
            a.codigo AS area_codigo,
            e.solicitante_id::text,
            COALESCE(pn.nombre_completo, pj.razon_social, cu.usuario, 'Administrado') AS solicitante_nombre,
            COALESCE(NULLIF(p.id_documento, ''), cu.usuario, 'NO_REGISTRADO') AS solicitante_documento
       FROM sigd_doc.expediente e
       LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id::text = e.expediente_id::text
       LEFT JOIN sigd_org.area a ON a.area_id::text = COALESCE(ultimo.area_actual_id::text, e.area_actual_id::text)
       LEFT JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
       LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = e.solicitante_id
       LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = e.solicitante_id
       LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_persona = e.solicitante_id
      WHERE e.expediente_id = $1::uuid
        FOR UPDATE OF e`,
    [expedienteId],
  );
  if (expRes.rowCount === 0) {
    throw new NotFoundError({ detail: 'Expediente no encontrado.' });
  }
  const exp = expRes.rows[0];
  if (['RESUELTO', 'ARCHIVADO'].includes(exp.estado_actual)) {
    throw new ConflictError({
      code: 'EXPEDIENTE_CONCLUIDO',
      detail: `El expediente ${exp.cut} se encuentra en estado ${exp.estado_actual} y no admite modificaciones.`,
    });
  }

  const areaCodigoActual = (exp.area_codigo ?? '').toUpperCase();
  const custodiaPermitida =
    areaCodigoActual === 'CI' || (areaCodigoActual === 'SEC' && tieneRolSecretario);
  if (!custodiaPermitida) {
    throw new ForbiddenError({
      detail: `Solo el Centro de Idiomas (CI) o Secretaría Académica (SEC) con el expediente en su custodia actual pueden vincular el certificado de inglés digitalizado (área actual: ${exp.area_codigo ?? 'SIN_AREA'}).`,
    });
  }

  if (exp.area_actual_id) {
    await verificarPertenenciaUsuarioEnAreaActual(cliente, usuarioId, exp.area_actual_id, datos.areaActivaId);
  }

  const dig = await validarDocumentoAdjuntoDigitalizadoParaVinculo(cliente, expedienteId, datos.documentoAdjuntoId);
  const estadoCertificado: EstadoCertificadoIngles =
    dig.estadoRevision === 'CONFORME' ? 'DIGITALIZADO_CONFORME' : 'DIGITALIZADO_PENDIENTE_REVISION';

  const curCertRes = await cliente.query<{
    certificado_id: string;
    modalidad_documento: string;
    documento_adjunto_id: string | null;
    referencia_certificado_fisico: string | null;
    numero_borrador: string;
    numero_certificado: string | null;
    cvd: string | null;
    estado: string;
  }>(
    `SELECT certificado_id::text, modalidad_documento, documento_adjunto_id::text,
            referencia_certificado_fisico, numero_borrador, numero_certificado, cvd, estado
       FROM sigd_doc.certificado_ingles
      WHERE expediente_id = $1::uuid AND estado <> 'ANULADO'
      FOR UPDATE`,
    [expedienteId],
  );
  const curCert = curCertRes.rows[0];
  if (curCert && curCert.modalidad_documento !== 'FISICO_DIGITALIZADO') {
    throw new ConflictError({
      code: 'EXPEDIENTE_HISTORICO_PADES_NO_ADMITE_CAMBIO_MODALIDAD',
      detail: 'No es posible vincular un escaneado sobre un certificado electrónico histórico PAdES.',
    });
  }
  if (curCert && curCert.estado === 'NOTIFICADO') {
    throw new ConflictError({
      code: 'CERTIFICADO_YA_ENTREGADO',
      detail: 'El certificado de inglés físico digitalizado ya fue entregado y notificado.',
    });
  }

  if (
    curCert &&
    curCert.documento_adjunto_id === datos.documentoAdjuntoId &&
    (curCert.referencia_certificado_fisico ?? '') === referenciaLimpia
  ) {
    const estadoAct = await obtenerEstadoCertificadoInglesExpediente(cliente, expedienteId);
    if (estadoAct?.certificado) return estadoAct.certificado;
  }

  const anio = new Date().getUTCFullYear();
  const asuntoTexto =
    (datos.asunto ?? '').trim() ||
    `Certificado de Idioma Inglés físico digitalizado (${referenciaLimpia}) — Centro de Idiomas IESTP Suiza`;

  if (curCert) {
    await cliente.query(
      `UPDATE sigd_doc.certificado_ingles
          SET documento_adjunto_id = $2::uuid,
              referencia_certificado_fisico = $3,
              fecha_emision_fisica = COALESCE($4::date, fecha_emision_fisica),
              asunto = $5,
              estado = $6,
              revisado_por = NULL,
              revisado_en = NULL
        WHERE certificado_id = $1::uuid`,
      [
        curCert.certificado_id,
        datos.documentoAdjuntoId,
        referenciaLimpia,
        datos.fechaEmisionFisica || null,
        asuntoTexto,
        estadoCertificado,
      ],
    );
  } else {
    await cliente.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`seq_cert_ing_dig_${anio}`]);
    const seqRes = await cliente.query<{ max_correlativo: string }>(
      `SELECT COALESCE(MAX(
         NULLIF(regexp_replace(numero_borrador, '^.*-([0-9]+)$', '\\1'), numero_borrador)::int
       ), 0)::text AS max_correlativo
         FROM sigd_doc.certificado_ingles
        WHERE EXTRACT(YEAR FROM fecha_proyeccion) = $1`,
      [anio],
    );
    const sigCorrelativo = (parseInt(seqRes.rows[0]?.max_correlativo ?? '0', 10) || 0) + 1;
    const numeroRegistro = `IDI-DIG-${anio}-${String(sigCorrelativo).padStart(4, '0')}`;
    const cvdCustodia = await generarCvdUnicoSeguro(cliente, anio);

    await cliente.query(
      `INSERT INTO sigd_doc.certificado_ingles (
         expediente_id, modalidad_documento, verificacion_id, numero_borrador, numero_certificado,
         referencia_certificado_fisico, fecha_emision_fisica,
         titular_persona_id, titular_nombre, titular_documento, programa_o_centro,
         nivel_estudios, modulos_acreditados, horas_academicas,
         promedio_final, periodo_estudios, numero_acta, asunto, cvd, estado,
         documento_adjunto_id, proyectado_por
       ) VALUES (
         $1::uuid, 'FISICO_DIGITALIZADO', NULL, $2, $2,
         $3, $4::date,
         $5::uuid, $6, $7, 'Centro de Idiomas — IESTP Público "Suiza"',
         NULL, '[]'::jsonb, NULL,
         NULL, NULL, NULL, $8, $9, $10,
         $11::uuid, $12::uuid
       )`,
      [
        expedienteId,
        numeroRegistro,
        referenciaLimpia,
        datos.fechaEmisionFisica || null,
        exp.solicitante_id,
        exp.solicitante_nombre,
        exp.solicitante_documento ?? 'NO_REGISTRADO',
        asuntoTexto,
        cvdCustodia,
        estadoCertificado,
        datos.documentoAdjuntoId,
        usuarioId,
      ],
    );
  }

  await registrarMutacion(cliente, {
    esquema: 'sigd_doc',
    tabla: 'certificado_ingles',
    operacion: curCert ? 'UPDATE' : 'INSERT',
    usuario_id: usuarioId,
    datos_despues: {
      accion: 'VINCULAR_CERTIFICADO_INGLES_DIGITALIZADO',
      expedienteId,
      documentoAdjuntoId: datos.documentoAdjuntoId,
      referenciaFisica: referenciaLimpia,
      sha256: dig.sha256,
    },
  });

  const estadoAct = await obtenerEstadoCertificadoInglesExpediente(cliente, expedienteId);
  if (!estadoAct?.certificado) {
    throw new Error('No se pudo recuperar el Certificado de Inglés físico digitalizado vinculado.');
  }
  return estadoAct.certificado;
}

export async function entregarYConcluirCertificadoIngles(
  cliente: PoolClient,
  expedienteId: string,
  usuarioId: string,
  roles: readonly string[],
  datos?: { observacionEntrega?: string | null },
): Promise<{
  certificadoId: string;
  numeroCertificado: string;
  cvd: string;
  estadoCertificado: string;
  estadoExpediente: string;
  correoDestinatario: string | null;
  notificacionEncolada: boolean;
  idempotente: boolean;
}> {
  if (!roles.includes('SECRETARIO')) {
    throw new ForbiddenError({
      detail: 'Solo Secretaría Académica (SEC) puede autorizar la entrega y conclusión del Certificado de Inglés físico digitalizado.',
    });
  }

  await exigirNoAutoActuacionSobreExpedientePropio(
    cliente,
    usuarioId,
    expedienteId,
    'entregar certificado de inglés de',
  );

  const cur = await cliente.query<{
    certificado_id: string;
    expediente_id: string;
    numero_certificado: string | null;
    numero_borrador: string;
    cvd: string | null;
    estado: string;
    modalidad_documento: ModalidadCertificadoDocumento;
    referencia_certificado_fisico: string | null;
    documento_adjunto_id: string | null;
  }>(
    `SELECT certificado_id::text, expediente_id::text, numero_certificado, numero_borrador,
            cvd, estado, modalidad_documento, referencia_certificado_fisico, documento_adjunto_id::text
       FROM sigd_doc.certificado_ingles
      WHERE expediente_id = $1::uuid AND estado <> 'ANULADO'
      FOR UPDATE`,
    [expedienteId],
  );
  if (cur.rows.length !== 1) {
    throw new NotFoundError({ detail: 'No existe un Certificado de Inglés activo en este expediente.' });
  }
  const cert = cur.rows[0];
  const numeroFinal = cert.numero_certificado ?? cert.numero_borrador;

  if (cert.estado === 'NOTIFICADO') {
    const titularPrev = await resolverDestinatarioTitularCertificado(cliente, expedienteId);
    return {
      certificadoId: cert.certificado_id,
      numeroCertificado: numeroFinal,
      cvd: cert.cvd ?? '',
      estadoCertificado: 'NOTIFICADO',
      estadoExpediente: 'RESUELTO',
      correoDestinatario: titularPrev.correo ?? null,
      notificacionEncolada: false,
      idempotente: true,
    };
  }

  if (cert.modalidad_documento !== 'FISICO_DIGITALIZADO') {
    throw new ConflictError({
      code: 'EXPEDIENTE_HISTORICO_PADES_REQUIERE_FIRMA_DIGITAL',
      detail: 'Un Certificado de Inglés electrónico histórico PAdES sigue su flujo criptográfico de firma digital.',
    });
  }

  const pagoTesoreria = await obtenerResumenPagoTesoreria(cliente, expedienteId);
  const digArch = await validarArchivoDigitalizadoListoParaEntregaSec(
    cliente,
    expedienteId,
    cert.documento_adjunto_id,
    cert.cvd,
    pagoTesoreria.estado === 'VERIFICADO',
    'El pago del derecho de tramitación (S/ 100.00) debe estar VERIFICADO en Tesorería antes de entregar el certificado.',
  );

  const refFisica = cert.referencia_certificado_fisico ?? numeroFinal;
  const observacionEntrega =
    (datos?.observacionEntrega ?? '').trim() ||
    `Entrega de copia digitalizada de Certificado de Idioma Inglés físico (${refFisica}) — conformidad SEC verificada (demostración académica).`;

  await cliente.query(
    `UPDATE sigd_doc.certificado_ingles
        SET estado = 'NOTIFICADO',
            entregado_por = $2::uuid,
            entregado_en = COALESCE(entregado_en, NOW())
      WHERE certificado_id = $1::uuid`,
    [cert.certificado_id, usuarioId],
  );

  const conclusion = await encolarYConcluirExpedienteCertificadoDigitalizado(cliente, {
    expedienteId,
    certificadoId: cert.certificado_id,
    documentoAdjuntoId: cert.documento_adjunto_id!,
    tablaCertificado: 'certificado_ingles',
    agregadoOutbox: 'certificado_ingles',
    accionAuditoria: 'ENTREGA_CERTIFICADO_INGLES_FISICO_DIGITALIZADO',
    numeroFinal,
    refFisica,
    cvd: cert.cvd!,
    sha256: digArch.sha256,
    s3Bucket: digArch.s3Bucket,
    s3Key: digArch.s3Key,
    usuarioId,
    estadoAnteriorCert: cert.estado,
    asuntoNotificacion: (cut) =>
      `Certificado de Idioma Inglés digitalizado (${refFisica}) disponible — Expediente ${cut}`,
    observacionEntrega,
  });

  return {
    certificadoId: cert.certificado_id,
    numeroCertificado: numeroFinal,
    cvd: cert.cvd ?? '',
    estadoCertificado: 'NOTIFICADO',
    estadoExpediente: 'RESUELTO',
    correoDestinatario: conclusion.correoDestinatario,
    notificacionEncolada: conclusion.notificacionEncolada,
    idempotente: false,
  };
}
