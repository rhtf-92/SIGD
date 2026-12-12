import type { Pool } from 'pg';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { generarUrlPresigned, validarMagicBytes } from '../../core/storage/s3-storage.service.js';
import { HashIntegrityService } from './hashIntegrity.service.js';
import { obtenerPlantillaDocumental } from './plantillasCatalogo.js';
import { reconstruirPlanFirmasDesdeEventos, type FirmantePlanDTO } from './flujoDocumental.service.js';
import { evaluarCoincidenciaNombreInstitucional } from './verificadorPadesServidor.service.js';
export {
  resolverUrlBasePublicaSigd,
  construirUrlVerificacionPublica,
  generarCvdUnicoSeguro,
  generarQrVerificacionPng,
} from './cvdGenerator.service.js';

export type EstadoDocumentalPublico =
  | 'PENDIENTE_DE_FIRMA'
  | 'FIRMADO_TECNICAMENTE_DEMO'
  | 'DOCUMENTO_FISICO_DIGITALIZADO'
  | 'EMITIDO_OFICIAL'
  | 'ANULADO'
  | 'SUSTITUIDO';

export type EstadoIntegridadPublica =
  | 'VERIFICADA_EN_CUSTODIA'
  | 'PENDIENTE_DE_FIRMA'
  | 'NO_VERIFICABLE'
  | 'COMPROMETIDA';

export interface VerificacionPublicaDocuCoreDTO {
  encontrado: true;
  origen: 'DOCUCORE_INSTITUCIONAL' | 'FISICO_DIGITALIZADO';
  valido: boolean;
  esValido: boolean;
  cvd: string;
  estado: string;
  estadoDocumental: EstadoDocumentalPublico;
  etiquetaEstadoDocumental: string;
  estadoFirmaDigital: string;
  integridadCustodia: {
    estado: EstadoIntegridadPublica;
    verificadaEnMinio: boolean;
    sha256Referencia: string | null;
    detalle: string;
  };
  esDemostracionAcademica: boolean;
  emisionOficial: boolean;
  etiquetaCondicionAcademica: string | null;
  selloTiempoTsa: string | null;
  tipoFirma?: string;
  validacionCriptografica?: boolean;
  integridadBytesProtegidos?: boolean;
  mensajeSeguridad: string;
  documento: {
    tipoDocumento: string;
    tipo: string;
    correlativo: string | null;
    numeroDocumento: string | null;
    referenciaDocumentoFisico?: string | null;
    fechaDocumento: string | null;
    fechaEmision: string | null;
    dependenciaEmisora: string;
    asunto: null; // No exponer asunto/contenido interno en consulta pública anónima
    versionDocumental: number;
    hashIntegridadSha256: string;
    urlDescargaAutentica: ''; // Nunca habilitar descarga pública de documentos internos
    firmantes: Array<{
      nombre: string;
      titularCertificado: string;
      cuentaInstitucional: string | null;
      cargo: string | null;
      fechaFirma: string | null;
      entidadCertificadora: string | null;
      discrepanciaIdentidad: boolean;
      detalleDiscrepancia: string | null;
    }>;
  };
}

function parseJsonSeguro(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string' || !raw.trim().startsWith('{')) return {};
  try {
    const obj = JSON.parse(raw);
    return obj && typeof obj === 'object' ? (obj as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function decodificarCadenaPdfWinAnsi(raw: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === '\\' && i + 1 < raw.length) {
      const next = raw[i + 1];
      if (next >= '0' && next <= '7') {
        const oct = raw.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)?.[0] ?? next;
        bytes.push(parseInt(oct, 8) & 0xff);
        i += oct.length;
        continue;
      }
      i += 1;
      bytes.push(raw.charCodeAt(i) & 0xff);
      continue;
    }
    bytes.push(ch.charCodeAt(0) & 0xff);
  }
  return Buffer.from(bytes).toString('latin1').trim();
}

function sanitizarNombrePublicoSinDni(nombre: string): string {
  return nombre
    .replace(/\bFIR\s*\d{6,12}(?:\s+hard)?\b/gi, '')
    .replace(/\bPNOPE-\d{6,12}\b/gi, '')
    .replace(/\b\d{8}\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extrae en solo lectura los nombres de titular (/Name) y emisor visual desde las firmas /Type /Sig
 * de un PDF custodiado ya verificado (respaldo compatible para documentos previos al registro de titularCertificado).
 */
function extraerTitularesDesdePdfFirmado(pdfBytes: Buffer): Array<{ titularCertificado: string }> {
  const text = pdfBytes.toString('latin1');
  const sigMatches = [...text.matchAll(/<<(?:(?!<<|>>).)*?\/Type\s*\/Sig(?:(?!<<|>>).)*?>>/gs)];
  const out: Array<{ titularCertificado: string }> = [];
  for (const m of sigMatches) {
    const nameMatch = m[0].match(/\/Name\s*\(((?:\\.|[^\\)])*)\)/);
    if (nameMatch?.[1]) {
      const limpio = sanitizarNombrePublicoSinDni(decodificarCadenaPdfWinAnsi(nameMatch[1]));
      if (limpio) out.push({ titularCertificado: limpio });
    }
  }
  return out;
}

async function verificarIntegridadMinioSoloLectura(
  bucket: string,
  s3Key: string,
  sha256Esperado: string,
  obtenerObjeto?: (bucket: string, key: string) => Promise<Buffer | null>,
): Promise<{ verificada: boolean; comprometida: boolean; detalle: string; bytesVerificados?: Buffer }> {
  try {
    let bytes: Buffer | null = null;
    if (obtenerObjeto) {
      bytes = await obtenerObjeto(bucket, s3Key);
    } else {
      const cfg = obtenerConfiguracionS3();
      if (!cfg.endpoint || !cfg.accessKey || !cfg.secretKey) {
        return {
          verificada: false,
          comprometida: false,
          detalle: 'Almacenamiento de custodia no configurado para cotejo en línea.',
        };
      }
      const getUrl = generarUrlPresigned(s3Key, { ...cfg, bucket }, { metodo: 'GET', expiraSegundos: 60 });
      const resp = await fetch(getUrl, { method: 'GET', signal: AbortSignal.timeout(5000), redirect: 'error' });
      if (!resp.ok) {
        return {
          verificada: false,
          comprometida: false,
          detalle: `No se pudo acceder al archivo custodiado en MinIO/S3 (HTTP ${resp.status}).`,
        };
      }
      bytes = Buffer.from(await resp.arrayBuffer());
    }

    if (!bytes || bytes.length < 32) {
      return {
        verificada: false,
        comprometida: false,
        detalle: 'El archivo firmado no se encuentra disponible en almacenamiento persistente.',
      };
    }

    if (!validarMagicBytes(bytes, 'PDF')) {
      return {
        verificada: false,
        comprometida: true,
        detalle: 'El archivo custodiado no presenta estructura PDF válida.',
      };
    }

    const shaReal = new HashIntegrityService().calculateFromBuffer(bytes).sha256;
    if (shaReal !== sha256Esperado.toLowerCase()) {
      return {
        verificada: false,
        comprometida: true,
        detalle: 'Discrepancia de integridad: el SHA-256 del archivo custodiado no coincide con el registro WORM.',
      };
    }

    return {
      verificada: true,
      comprometida: false,
      detalle: 'Archivo PDF custodiado en almacenamiento persistente (MinIO/S3) con coincidencia exacta SHA-256 frente al registro WORM.',
      bytesVerificados: bytes,
    };
  } catch {
    return {
      verificada: false,
      comprometida: false,
      detalle: 'No se pudo completar el cotejo en línea contra el repositorio de custodia; el registro institucional WORM permanece íntegro.',
    };
  }
}

/**
 * Consulta pública anónima (sin login, sin PII, sin descarga de documentos internos)
 * para documentos institucionales DocuCore que cuentan con CVD en su evento WORM PREPARADO_PARA_FIRMA.
 */
export async function consultarDocumentoPublicoPorCvd(
  pool: Pool,
  cvdNormalizado: string,
  obtenerObjeto?: (bucket: string, key: string) => Promise<Buffer | null>,
): Promise<VerificacionPublicaDocuCoreDTO | null> {
  const docRes = await pool.query<{
    documento_id: string;
    tipo_codigo: string;
    numero_oficial: string | null;
    fecha_documento: string | Date | null;
    area_emisora_codigo: string | null;
    area_nombre: string | null;
    estado: string;
    version: number;
    sha256_pdf: string | null;
    firmado_pdf_sha256: string | null;
    firmado_en: string | Date | null;
    emitido_en: string | Date | null;
    anulado_en: string | Date | null;
    sustituido_en: string | Date | null;
    preparacion_detalle: string;
  }>(
    `SELECT d.documento_id::text,
            d.tipo_codigo,
            d.numero_oficial,
            d.fecha_documento,
            d.area_emisora_codigo,
            a.nombre AS area_nombre,
            d.estado,
            COALESCE(d.version, 1) AS version,
            d.sha256_pdf,
            d.firmado_pdf_sha256,
            d.firmado_en,
            d.emitido_en,
            d.anulado_en,
            d.sustituido_en,
            ev.detalle AS preparacion_detalle
       FROM sigd_doc.documento_institucional_evento ev
       JOIN sigd_doc.documento_institucional d ON d.documento_id = ev.documento_id
       LEFT JOIN sigd_org.area a ON UPPER(a.codigo) = UPPER(d.area_emisora_codigo)
      WHERE ev.tipo_evento = 'PREPARADO_PARA_FIRMA'
        AND ev.detalle LIKE '%' || $1 || '%'
      ORDER BY ev.creado_en DESC
      LIMIT 5`,
    [cvdNormalizado],
  );

  // Confirmación exacta de propiedad JSON `cvd === cvdNormalizado` (evita coincidencias parciales por LIKE)
  const fila = docRes.rows.find((r) => {
    const parsed = parseJsonSeguro(r.preparacion_detalle);
    return typeof parsed.cvd === 'string' && parsed.cvd.trim().toUpperCase() === cvdNormalizado;
  });
  if (!fila) return null;

  const prep = parseJsonSeguro(fila.preparacion_detalle);
  const evsRes = await pool.query<{ tipo_evento: string; detalle: string; actor_id: string | null; creado_en: string }>(
    `SELECT tipo_evento, detalle, actor_id::text, creado_en::text
       FROM sigd_doc.documento_institucional_evento
      WHERE documento_id = $1::uuid
        AND tipo_evento IN (
          'PREPARADO_PARA_FIRMA',
          'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION',
          'FIRMA_TECNICA_DEMO_COMPLETADA',
          'DOCUMENTO_ANULADO',
          'DOCUMENTO_SUSTITUIDO'
        )
      ORDER BY creado_en ASC`,
    [fila.documento_id],
  );

  const firmantesBase: FirmantePlanDTO[] = Array.isArray(prep.firmantes) ? (prep.firmantes as FirmantePlanDTO[]) : [];
  const plan = reconstruirPlanFirmasDesdeEventos(
    firmantesBase,
    evsRes.rows.map((e) => ({ tipoEvento: e.tipo_evento, detalle: e.detalle, actorId: e.actor_id })),
  );

  const ultimoRecibidoEv = [...evsRes.rows]
    .reverse()
    .find((e) => e.tipo_evento === 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION');
  const ultimoRecibido = ultimoRecibidoEv ? parseJsonSeguro(ultimoRecibidoEv.detalle) : {};

  const esSintetico =
    Boolean(prep.esPruebaSintetica) ||
    !Boolean(prep.emisionInstitucionalValida) ||
    Boolean(fila.numero_oficial && /-(209[0-9]|2[1-9][0-9]{2})-/.test(fila.numero_oficial));
  const emisionOficial =
    !esSintetico &&
    Boolean(prep.emisionInstitucionalValida) &&
    ['EMITIDO', 'ENTREGADO', 'ARCHIVADO'].includes(fila.estado);

  const plantilla = obtenerPlantillaDocumental(fila.tipo_codigo);
  const tipoDocumento = plantilla?.nombre ?? fila.tipo_codigo.replace(/_/g, ' ');
  const dependenciaEmisora = fila.area_nombre
    ? `${fila.area_nombre}${fila.area_emisora_codigo ? ` (${fila.area_emisora_codigo})` : ''}`
    : (fila.area_emisora_codigo ?? 'Dependencia Institucional');

  const fechaDocStr =
    fila.fecha_documento instanceof Date
      ? fila.fecha_documento.toISOString().slice(0, 10)
      : (typeof fila.fecha_documento === 'string' ? fila.fecha_documento.slice(0, 10) : null);

  // Verificar integridad del archivo custodiado en MinIO primero (solo lectura) para disponer también del respaldo /Name
  const shaFirmado =
    (typeof ultimoRecibido.sha256PdfFirmado === 'string' && ultimoRecibido.sha256PdfFirmado) ||
    fila.firmado_pdf_sha256 ||
    null;
  const shaPreparado =
    (typeof prep.sha256Pdf === 'string' && prep.sha256Pdf) ||
    fila.sha256_pdf ||
    null;
  const shaReferencia = shaFirmado ?? shaPreparado;

  let minioCheckResultado: { verificada: boolean; comprometida: boolean; detalle: string; bytesVerificados?: Buffer } | null = null;
  if (shaFirmado && typeof ultimoRecibido.s3KeyFirmado === 'string' && ultimoRecibido.s3KeyFirmado.trim()) {
    const bucket =
      (typeof ultimoRecibido.s3BucketFirmado === 'string' && ultimoRecibido.s3BucketFirmado.trim()) ||
      obtenerConfiguracionS3().bucket;
    minioCheckResultado = await verificarIntegridadMinioSoloLectura(
      bucket,
      ultimoRecibido.s3KeyFirmado.trim(),
      shaFirmado,
      obtenerObjeto,
    );
  }
  const titularesDesdePdf = minioCheckResultado?.bytesVerificados
    ? extraerTitularesDesdePdfFirmado(minioCheckResultado.bytesVerificados)
    : [];

  // Construir lista pública de firmantes SIN DNI, SIN correos ni datos sensibles,
  // priorizando el titular real del certificado y diferenciándolo de la cuenta institucional asignada.
  const eventosFirmaRecibida = evsRes.rows.filter((e) => e.tipo_evento === 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION');
  const firmantesPublicos = plan.firmantes
    .filter((f) => f.estadoFirma === 'FIRMADO')
    .map((f, idx) => {
      const evMatch = eventosFirmaRecibida.find((e) => {
        if (e.actor_id === f.usuarioId) return true;
        const d = parseJsonSeguro(e.detalle);
        return Number(d.firmanteOrden) === f.orden;
      });
      const det = evMatch ? parseJsonSeguro(evMatch.detalle) : {};
      const titularDesdeEvento =
        typeof det.titularCertificado === 'string' && det.titularCertificado.trim()
          ? sanitizarNombrePublicoSinDni(det.titularCertificado)
          : null;
      const titularDesdePdf = titularesDesdePdf[idx]?.titularCertificado ?? null;
      const titularCertificado = titularDesdeEvento || titularDesdePdf || sanitizarNombrePublicoSinDni(f.nombre);
      const cuentaInstitucionalBase =
        typeof det.cuentaFirmanteNombre === 'string' && det.cuentaFirmanteNombre.trim()
          ? sanitizarNombrePublicoSinDni(det.cuentaFirmanteNombre)
          : sanitizarNombrePublicoSinDni(f.nombre);

      const evalCoincidencia = evaluarCoincidenciaNombreInstitucional(cuentaInstitucionalBase, titularCertificado);
      const discrepanciaIdentidad =
        Boolean(det.discrepanciaIdentidadNombre) || evalCoincidencia.discrepancia;
      const detalleDiscrepancia =
        discrepanciaIdentidad
          ? (typeof det.detalleDiscrepanciaIdentidad === 'string' && det.detalleDiscrepanciaIdentidad.trim()
              ? det.detalleDiscrepanciaIdentidad.trim()
              : evalCoincidencia.detalle)
          : null;

      return {
        nombre: titularCertificado,
        titularCertificado,
        cuentaInstitucional:
          cuentaInstitucionalBase && cuentaInstitucionalBase.toUpperCase() !== titularCertificado.toUpperCase()
            ? cuentaInstitucionalBase
            : null,
        cargo: f.cargo ?? null,
        fechaFirma: evMatch?.creado_en ?? null,
        entidadCertificadora:
          typeof det.emisorCertificado === 'string' && det.emisorCertificado.trim()
            ? det.emisorCertificado.trim()
            : 'Certificado Digital DNIe (PKI)',
        discrepanciaIdentidad,
        detalleDiscrepancia,
      };
    });

  const hayDiscrepanciaIdentidad = firmantesPublicos.some((f) => f.discrepanciaIdentidad);
  const emisionOficialEfectiva = emisionOficial && !hayDiscrepanciaIdentidad;

  // Determinar estado documental y firma digital
  let estadoDocumental: EstadoDocumentalPublico;
  let etiquetaEstadoDocumental: string;
  let estadoFirmaDigital: string;
  let esValido = false;

  const totalPlan = Math.max(plan.firmantes.length, 1);

  if (fila.estado === 'ANULADO') {
    estadoDocumental = 'ANULADO';
    etiquetaEstadoDocumental = 'Documento anulado (sin vigencia)';
    estadoFirmaDigital =
      plan.firmasCompletadas > 0
        ? 'Documento anulado administrativamente — firmas previas sin efecto'
        : 'Documento anulado antes de completar la firma digital';
    esValido = false;
  } else if (fila.estado === 'SUSTITUIDO' || evsRes.rows.some((e) => e.tipo_evento === 'DOCUMENTO_SUSTITUIDO')) {
    estadoDocumental = 'SUSTITUIDO';
    etiquetaEstadoDocumental = 'Documento sustituido por versión posterior';
    estadoFirmaDigital = 'Reemplazado por nuevo acto documental — consultar versión vigente';
    esValido = false;
  } else if (emisionOficialEfectiva) {
    estadoDocumental = 'EMITIDO_OFICIAL';
    etiquetaEstadoDocumental = 'Documento institucional emitido';
    estadoFirmaDigital = `Suscrito digitalmente (${plan.firmasCompletadas} de ${totalPlan} firma/s completada/s)`;
    esValido = true;
  } else if (plan.finalizacionTecnicaDemo || (plan.firmasCompletadas > 0 && plan.firmasPendientes === 0)) {
    estadoDocumental = 'FIRMADO_TECNICAMENTE_DEMO';
    etiquetaEstadoDocumental = 'Firmado técnicamente (Demostración académica — sin emisión oficial)';
    estadoFirmaDigital = hayDiscrepanciaIdentidad
      ? `Firma digital PAdES verificada por DNI (${plan.firmasCompletadas} de ${totalPlan}) — discrepancia de nombre entre cuenta institucional y titular del certificado; emisión oficial bloqueada`
      : `Firma digital PAdES verificada en servidor (${plan.firmasCompletadas} de ${totalPlan}) — emisión oficial bloqueada`;
    esValido = true;
  } else {
    estadoDocumental = 'PENDIENTE_DE_FIRMA';
    etiquetaEstadoDocumental = 'Pendiente de firma digital';
    estadoFirmaDigital =
      plan.firmasCompletadas > 0
        ? `Firma parcial en curso (${plan.firmasCompletadas} de ${totalPlan} firma/s registrada/s; restan ${plan.firmasPendientes})`
        : `Pendiente de firma digital (0 de ${totalPlan} firma/s registrada/s)`;
    esValido = false;
  }

  let integridadCustodia: VerificacionPublicaDocuCoreDTO['integridadCustodia'];
  if (minioCheckResultado && shaFirmado) {
    if (minioCheckResultado.comprometida) {
      esValido = false;
      integridadCustodia = {
        estado: 'COMPROMETIDA',
        verificadaEnMinio: false,
        sha256Referencia: shaFirmado,
        detalle: minioCheckResultado.detalle,
      };
    } else if (minioCheckResultado.verificada) {
      integridadCustodia = {
        estado: 'VERIFICADA_EN_CUSTODIA',
        verificadaEnMinio: true,
        sha256Referencia: shaFirmado,
        detalle: minioCheckResultado.detalle,
      };
    } else {
      integridadCustodia = {
        estado: 'NO_VERIFICABLE',
        verificadaEnMinio: false,
        sha256Referencia: shaFirmado,
        detalle: minioCheckResultado.detalle,
      };
    }
  } else if (estadoDocumental === 'PENDIENTE_DE_FIRMA') {
    integridadCustodia = {
      estado: 'PENDIENTE_DE_FIRMA',
      verificadaEnMinio: false,
      sha256Referencia: shaPreparado,
      detalle: 'El documento tiene correlativo y CVD asignados, pero aún no cuenta con PDF firmado custodiado en MinIO/S3.',
    };
  } else {
    integridadCustodia = {
      estado: 'NO_VERIFICABLE',
      verificadaEnMinio: false,
      sha256Referencia: shaReferencia,
      detalle: 'Sin copia firmada vigente en custodia persistente para este estado documental.',
    };
  }

  const etiquetaCondicionAcademica = esSintetico
    ? 'DEMOSTRACIÓN ACADÉMICA — Sin emisión oficial ni acreditación IOFE (emisión oficial bloqueada hasta validación PKI/OCSP/CRL/TSA).'
    : null;

  let mensajeSeguridad: string;
  if (estadoDocumental === 'ANULADO') {
    mensajeSeguridad = 'Este registro corresponde a un documento ANULADO y carece de vigencia administrativa.';
  } else if (estadoDocumental === 'SUSTITUIDO') {
    mensajeSeguridad = 'Este documento fue SUSTITUIDO por una versión posterior y ya no se encuentra vigente.';
  } else if (estadoDocumental === 'PENDIENTE_DE_FIRMA') {
    mensajeSeguridad = 'El CVD está registrado en SIGD, pero el documento se encuentra pendiente de firma digital. No constituye un documento suscrito.';
  } else if (integridadCustodia.estado === 'COMPROMETIDA') {
    mensajeSeguridad = 'Alerta de integridad: el archivo custodiado no coincide con la huella SHA-256 registrada en la bitácora WORM.';
  } else if (esSintetico) {
    mensajeSeguridad = hayDiscrepanciaIdentidad
      ? 'Registro verificado en demostración académica con custodia íntegra. El nombre registrado en la cuenta institucional difiere del titular del certificado digital; la emisión oficial permanece bloqueada.'
      : 'Registro verificado en modo de demostración académica (firma PAdES comprobada en servidor y custodia íntegra). No constituye emisión oficial; esta consulta consulta el registro institucional y no sustituye la validación criptográfica del PDF que usted posea.';
  } else {
    mensajeSeguridad =
      'Registro institucional verificado e integridad del archivo custodiado confirmada. Puede cotejar su copia PDF localmente mediante SHA-256 sin subir el archivo al servidor.';
  }

  return {
    encontrado: true,
    origen: 'DOCUCORE_INSTITUCIONAL',
    valido: esValido,
    esValido,
    cvd: cvdNormalizado,
    estado: estadoDocumental,
    estadoDocumental,
    etiquetaEstadoDocumental,
    estadoFirmaDigital,
    integridadCustodia,
    esDemostracionAcademica: esSintetico,
    emisionOficial: emisionOficialEfectiva,
    etiquetaCondicionAcademica,
    selloTiempoTsa: null,
    mensajeSeguridad,
    documento: {
      tipoDocumento,
      tipo: tipoDocumento,
      correlativo: fila.numero_oficial,
      numeroDocumento: fila.numero_oficial,
      fechaDocumento: fechaDocStr,
      fechaEmision:
        (ultimoRecibidoEv?.creado_en) ??
        (fila.firmado_en ? new Date(fila.firmado_en).toISOString() : null) ??
        (typeof prep.preparadoEn === 'string' ? prep.preparadoEn : null),
      dependenciaEmisora,
      asunto: null,
      versionDocumental: Number(prep.versionAprobada ?? fila.version ?? 1),
      hashIntegridadSha256: shaReferencia ?? '',
      urlDescargaAutentica: '',
      firmantes: firmantesPublicos,
    },
  };
}

/**
 * Consulta pública de custodia e integridad para certificados físicos digitalizados (SUZ26-035).
 * Verifica la huella SHA-256 del PDF escaneado bajo custodia sin afirmar existencia de firma PAdES,
 * sin exponer PII (DNI, notas ni historial académico) y sin habilitar descarga pública indiscriminada.
 */
export async function consultarCertificadoDigitalizadoPorCvd(
  pool: Pool,
  cvdNormalizado: string,
  obtenerObjeto?: (bucket: string, key: string) => Promise<Buffer | null>,
): Promise<VerificacionPublicaDocuCoreDTO | null> {
  const res = await pool
    .query<{
      tipo_origen: 'ESTUDIOS' | 'INGLES';
      certificado_id: string;
      numero_certificado: string | null;
      numero_borrador: string;
      referencia_certificado_fisico: string | null;
      fecha_proyeccion: Date | string | null;
      fecha_emision_fisica: Date | string | null;
      estado: string;
      modalidad_documento: string;
      creado_en: Date | string;
      s3_bucket: string | null;
      s3_key: string | null;
      sha256: string | null;
      estado_revision: string | null;
      es_firma_digital_criptografica: boolean | null;
    }>(
      `SELECT tipo_origen, certificado_id, numero_certificado, numero_borrador,
              referencia_certificado_fisico, fecha_proyeccion, fecha_emision_fisica,
              estado, modalidad_documento, creado_en, s3_bucket, s3_key, sha256,
              estado_revision, es_firma_digital_criptografica
         FROM (
           SELECT 'ESTUDIOS'::text AS tipo_origen,
                  c.certificado_id::text, c.numero_certificado, c.numero_borrador,
                  c.referencia_certificado_fisico, c.fecha_proyeccion, c.fecha_emision_fisica,
                  c.estado, c.modalidad_documento, c.creado_en,
                  da.s3_bucket, da.s3_key, da.sha256,
                  dm.estado_revision, dm.es_firma_digital_criptografica
             FROM sigd_doc.certificado_estudios_superiores c
             LEFT JOIN sigd_doc.documento_adjunto da ON da.documento_adjunto_id = c.documento_adjunto_id
             LEFT JOIN sigd_doc.documento_digitalizado_meta dm ON dm.documento_adjunto_id = c.documento_adjunto_id
            WHERE c.cvd = $1
              AND c.modalidad_documento = 'FISICO_DIGITALIZADO'
           UNION ALL
           SELECT 'INGLES'::text AS tipo_origen,
                  ci.certificado_id::text, ci.numero_certificado, ci.numero_borrador,
                  ci.referencia_certificado_fisico, ci.fecha_proyeccion, ci.fecha_emision_fisica,
                  ci.estado, ci.modalidad_documento, ci.creado_en,
                  da.s3_bucket, da.s3_key, da.sha256,
                  dm.estado_revision, dm.es_firma_digital_criptografica
             FROM sigd_doc.certificado_ingles ci
             LEFT JOIN sigd_doc.documento_adjunto da ON da.documento_adjunto_id = ci.documento_adjunto_id
             LEFT JOIN sigd_doc.documento_digitalizado_meta dm ON dm.documento_adjunto_id = ci.documento_adjunto_id
            WHERE ci.cvd = $1
              AND ci.modalidad_documento = 'FISICO_DIGITALIZADO'
         ) combinado
        ORDER BY creado_en DESC
        LIMIT 1`,
      [cvdNormalizado],
    )
    .catch(() => ({ rows: [] }));

  const row = res.rows[0];
  if (!row) return null;

  const anulado = row.estado === 'ANULADO';
  const conforme = row.estado_revision === 'CONFORME' && (row.estado === 'DIGITALIZADO_CONFORME' || row.estado === 'NOTIFICADO');
  const minioCheck =
    !anulado && row.s3_bucket && row.s3_key && row.sha256
      ? await verificarIntegridadMinioSoloLectura(row.s3_bucket, row.s3_key, row.sha256, obtenerObjeto)
      : {
          verificada: false,
          comprometida: false,
          detalle: anulado
            ? 'Documento anulado.'
            : 'No se dispone de copia digitalizada verificable en custodia.',
        };

  let integridadCustodia: VerificacionPublicaDocuCoreDTO['integridadCustodia'];
  if (minioCheck.comprometida) {
    integridadCustodia = {
      estado: 'COMPROMETIDA',
      verificadaEnMinio: false,
      sha256Referencia: row.sha256,
      detalle: minioCheck.detalle,
    };
  } else if (minioCheck.verificada) {
    integridadCustodia = {
      estado: 'VERIFICADA_EN_CUSTODIA',
      verificadaEnMinio: true,
      sha256Referencia: row.sha256,
      detalle: minioCheck.detalle,
    };
  } else {
    integridadCustodia = {
      estado: 'NO_VERIFICABLE',
      verificadaEnMinio: false,
      sha256Referencia: row.sha256,
      detalle: minioCheck.detalle,
    };
  }

  const esValido =
    !anulado &&
    conforme &&
    !minioCheck.comprometida &&
    minioCheck.verificada &&
    row.es_firma_digital_criptografica !== true;

  const estadoDocumental: EstadoDocumentalPublico = anulado
    ? 'ANULADO'
    : 'DOCUMENTO_FISICO_DIGITALIZADO';

  const fechaDocStr =
    row.fecha_emision_fisica instanceof Date
      ? row.fecha_emision_fisica.toISOString().slice(0, 10)
      : typeof row.fecha_emision_fisica === 'string' && row.fecha_emision_fisica
        ? row.fecha_emision_fisica.slice(0, 10)
        : row.fecha_proyeccion instanceof Date
          ? row.fecha_proyeccion.toISOString().slice(0, 10)
          : typeof row.fecha_proyeccion === 'string'
            ? row.fecha_proyeccion.slice(0, 10)
            : null;

  const etiquetaEstadoDocumental = anulado
    ? 'Anulado'
    : conforme
      ? 'Documento físico digitalizado en custodia (conforme en SEC — sin firma digital PAdES)'
      : 'Documento físico digitalizado en revisión documental (pendiente de conformidad SEC)';

  const mensajeSeguridad = anulado
    ? 'Este registro corresponde a un documento físico digitalizado ANULADO.'
    : minioCheck.comprometida
      ? 'Alerta de integridad: el archivo PDF almacenado no coincide con la huella SHA-256 de custodia.'
      : !conforme
        ? 'El documento físico digitalizado se encuentra registrado en SIGD, pendiente de revisión o entrega conforme por Secretaría Académica.'
        : 'Documento físico digitalizado custodiado por SIGD con integridad SHA-256 verificada en almacenamiento. Las firmas manuscritas y sellos obran en el documento físico original; este PDF no contiene firmas digitales criptográficas PAdES ni la integridad del archivo equivale a validación criptográfica de firmas manuscritas. Demostración académica sin validez institucional oficial.';

  return {
    encontrado: true,
    origen: 'FISICO_DIGITALIZADO',
    valido: esValido,
    esValido,
    cvd: cvdNormalizado,
    estado: row.estado,
    estadoDocumental,
    etiquetaEstadoDocumental,
    estadoFirmaDigital: 'SIN_FIRMA_DIGITAL_PADES (FIRMA_MANUSCRITA_EN_ORIGINAL_FISICO)',
    tipoFirma: 'SIN_FIRMA_DIGITAL_FISICO_DIGITALIZADO',
    validacionCriptografica: false,
    integridadBytesProtegidos: false,
    integridadCustodia,
    esDemostracionAcademica: true,
    emisionOficial: false,
    etiquetaCondicionAcademica:
      'DEMOSTRACIÓN ACADÉMICA — Documento físico digitalizado bajo custodia SIGD (sin firma digital PAdES ni validez institucional oficial).',
    selloTiempoTsa: null,
    mensajeSeguridad,
    documento: {
      tipoDocumento:
        row.tipo_origen === 'INGLES'
          ? 'Certificado de Idioma Inglés (Documento Físico Digitalizado)'
          : 'Certificado de Estudios Superiores (Documento Físico Digitalizado)',
      tipo:
        row.tipo_origen === 'INGLES'
          ? 'Certificado de Idioma Inglés (Documento Físico Digitalizado)'
          : 'Certificado de Estudios Superiores (Documento Físico Digitalizado)',
      correlativo: row.numero_certificado ?? row.numero_borrador,
      numeroDocumento: row.referencia_certificado_fisico ?? row.numero_certificado ?? row.numero_borrador,
      referenciaDocumentoFisico: row.referencia_certificado_fisico ?? null,
      fechaDocumento: fechaDocStr,
      fechaEmision: fechaDocStr,
      dependenciaEmisora: 'Secretaría Académica (SEC)',
      asunto: null,
      versionDocumental: 1,
      hashIntegridadSha256: row.sha256 ?? '',
      urlDescargaAutentica: '',
      firmantes: [],
    },
  };
}
