import type { Pool, PoolClient } from 'pg';

export type CategoriaDocumentoEntrega = 'RESULTADO_TRAMITE' | 'COMPLEMENTARIO';

export interface EvaluacionEntregaDocumento {
  categoria: CategoriaDocumentoEntrega;
  tipoDocumental: string;
  requiereFirmaObligatoria: boolean;
  estadoFirmaRegistrado: 'FIRMADO_REGISTRADO' | 'PENDIENTE_FIRMA' | 'NO_REQUIERE_FIRMA';
  entregableCiudadano: boolean;
  motivoBloqueo?: string;
}

export interface ResolucionMetaEntrega {
  numero_borrador?: string | null;
  numero_resolucion?: string | null;
  tipo_resolucion?: string | null;
  estado?: string | null;
  hash_pades?: string | null;
  firmado_en?: string | Date | null;
}

export interface MetadatosDocumentalesEntrega {
  documentoAdjuntoId?: string | null;
  exigeFirmaTipoDoc?: boolean | null;
  tipoDocCodigo?: string | null;
  tipoDocNombre?: string | null;
  firmaDigitalEstado?: string | null;
  desglosado?: boolean | null;
  autorizadoEntrega?: boolean | null;
  esOriginalConVersionFirmada?: boolean | null;
  modalidadCertificadoEstudios?: 'FISICO_DIGITALIZADO' | 'ELECTRONICO_PADES_HISTORICO' | null;
  estadoRevisionDigitalizado?: string | null;
  esFirmaDigitalCriptografica?: boolean | null;
  categoriaFisica?: string | null;
  codigoTramite?: string | null;
}

const ESTADOS_RESOLUCION_ENTREGABLES = new Set(['FIRMADA', 'EMITIDA', 'NOTIFICADA', 'ENTREGADA']);
const ESTADOS_CERTIFICADO_ENTREGABLES = new Set([
  'FIRMADO',
  'EMITIDO',
  'NOTIFICADO',
  'ENTREGADO',
  'EMITIDO_FIRMADO',
  'FIRMADO_DIGITALMENTE',
]);
const CODIGOS_TIPO_INTERNO_RESERVADO = new Set([
  'BORRADOR',
  'INTERNO',
  'RESERVADO',
  'MEMORANDO_INTERNO',
  'INFORME_INTERNO',
  'PROVEIDO_INTERNO',
]);

function esClaveReservadaOBorrador(s3Key: string, nombreArchivo: string): boolean {
  const keyLow = (s3Key || '').trim().toLowerCase();
  const nomLow = (nombreArchivo || '').trim().toLowerCase();
  if (
    keyLow.startsWith('borradores/') ||
    keyLow.startsWith('internos/') ||
    keyLow.startsWith('reservados/') ||
    keyLow.includes('/borrador') ||
    keyLow.includes('/interno/') ||
    keyLow.includes('/reservado/')
  ) {
    return true;
  }
  return nomLow.startsWith('borrador_') || nomLow.startsWith('borrador-') || nomLow.startsWith('interno_');
}

function esTipoDocInternoOReservado(tipoDocCodigo?: string | null): boolean {
  const cod = String(tipoDocCodigo ?? '').trim().toUpperCase();
  if (!cod) return false;
  return (
    CODIGOS_TIPO_INTERNO_RESERVADO.has(cod) ||
    cod.includes('BORRADOR') ||
    cod.includes('INTERNO') ||
    cod.includes('RESERVADO')
  );
}

export function esDocumentoResolucion(s3Key: string, nombreArchivo: string, tipoDocCodigo?: string | null): boolean {
  const keyLow = (s3Key || '').trim().toLowerCase();
  const nomUpper = (nombreArchivo || '').trim().toUpperCase();
  const codUpper = String(tipoDocCodigo ?? '').trim().toUpperCase();
  return keyLow.startsWith('resoluciones/') || /^RD-\d{4}-/.test(nomUpper) || codUpper.startsWith('RESOLUCION');
}

export function esDocumentoCertificado(s3Key: string, nombreArchivo: string, tipoDocCodigo?: string | null): boolean {
  const keyLow = (s3Key || '').trim().toLowerCase();
  const nomUpper = (nombreArchivo || '').trim().toUpperCase();
  const codUpper = String(tipoDocCodigo ?? '').trim().toUpperCase();
  return (
    keyLow.startsWith('certificados/') ||
    keyLow.startsWith('certificados-estudios/') ||
    /^CERT-\d{4}-/.test(nomUpper) ||
    /^EST-\d{4}-/.test(nomUpper) ||
    /^BORR-EST-\d{4}-/.test(nomUpper) ||
    codUpper.startsWith('CERTIFICADO')
  );
}

export function esDocumentoConstanciaOComunicacion(
  s3Key: string,
  tipoDocCodigo?: string | null,
): boolean {
  const keyLow = (s3Key || '').trim().toLowerCase();
  const codUpper = String(tipoDocCodigo ?? '').trim().toUpperCase();
  return (
    keyLow.startsWith('constancias/') ||
    keyLow.startsWith('resultados/') ||
    keyLow.startsWith('comunicaciones/') ||
    keyLow.startsWith('informes_resultado/') ||
    codUpper.startsWith('CONSTANCIA') ||
    codUpper.startsWith('COMUNICACION') ||
    codUpper.startsWith('OFICIO_RESPUESTA')
  );
}

/**
 * Política centralizada A2/A3 de entrega de documentos al ciudadano:
 * - Diferencia Resultado del trámite vs Documento complementario.
 * - Utiliza metadatos documentales reales (tipo_documento.exige_firma, codigo,
 *   firma_digital_documento.estado, desglosado, sigd_doc.resolucion) y no únicamente nombres/prefijos.
 * - Bloquea borradores, documentos internos, reservados, desglosados, firmados no autorizados
 *   para entrega, originales sin firma cuando existe versión firmada, y documentos con firma obligatoria pendiente.
 * - NO exime automáticamente de firma a constancias ni comunicaciones: requiere configuración
 *   documental explícita (exigeFirmaTipoDoc === false) o firma digital registrada.
 * - Nunca afirma validación criptográfica PAdES en vivo; informa únicamente estado registrado en BD.
 */
export function evaluarEntregaDocumentoCiudadano(input: {
  s3Key?: string | null;
  nombreArchivo: string;
  resolucion?: ResolucionMetaEntrega | null;
  certificadoEstado?: string | null;
  metadatos?: MetadatosDocumentalesEntrega | null;
}): EvaluacionEntregaDocumento {
  const s3Key = input.s3Key ?? '';
  const nombreArchivo = input.nombreArchivo ?? '';
  const meta = input.metadatos ?? {};
  const firmaDigitalOk = String(meta.firmaDigitalEstado ?? '').trim().toUpperCase() === 'FIRMADO_DIGITALMENTE';

  if (meta.desglosado === true || meta.autorizadoEntrega === false) {
    return {
      categoria: 'COMPLEMENTARIO',
      tipoDocumental: meta.tipoDocNombre || 'Documento no autorizado para entrega',
      requiereFirmaObligatoria: meta.exigeFirmaTipoDoc === true,
      estadoFirmaRegistrado: firmaDigitalOk ? 'FIRMADO_REGISTRADO' : 'NO_REQUIERE_FIRMA',
      entregableCiudadano: false,
      motivoBloqueo: 'DOCUMENTO_NO_AUTORIZADO_ENTREGA',
    };
  }

  if (meta.esOriginalConVersionFirmada === true) {
    return {
      categoria: 'RESULTADO_TRAMITE',
      tipoDocumental: meta.tipoDocNombre || 'Versión previa sin firma',
      requiereFirmaObligatoria: true,
      estadoFirmaRegistrado: 'PENDIENTE_FIRMA',
      entregableCiudadano: false,
      motivoBloqueo: 'VERSION_SIN_FIRMA_REEMPLAZADA',
    };
  }

  if (esClaveReservadaOBorrador(s3Key, nombreArchivo) || esTipoDocInternoOReservado(meta.tipoDocCodigo)) {
    return {
      categoria: 'COMPLEMENTARIO',
      tipoDocumental: 'Documento interno / borrador',
      requiereFirmaObligatoria: false,
      estadoFirmaRegistrado: firmaDigitalOk ? 'FIRMADO_REGISTRADO' : 'NO_REQUIERE_FIRMA',
      entregableCiudadano: false,
      motivoBloqueo: 'BORRADOR_O_DOCUMENTO_INTERNO',
    };
  }

  if (esDocumentoResolucion(s3Key, nombreArchivo, meta.tipoDocCodigo) || input.resolucion) {
    const estadoRes = String(input.resolucion?.estado ?? '').trim().toUpperCase();
    const entregable = ESTADOS_RESOLUCION_ENTREGABLES.has(estadoRes);
    return {
      categoria: 'RESULTADO_TRAMITE',
      tipoDocumental: 'Resolución Directoral',
      requiereFirmaObligatoria: true,
      estadoFirmaRegistrado: entregable ? 'FIRMADO_REGISTRADO' : 'PENDIENTE_FIRMA',
      entregableCiudadano: entregable,
      motivoBloqueo: entregable ? undefined : 'PENDIENTE_FIRMA_OBLIGATORIA',
    };
  }

  if (meta.modalidadCertificadoEstudios === 'FISICO_DIGITALIZADO') {
    const estadoCertDig = String(input.certificadoEstado ?? '').trim().toUpperCase();
    const revOk = String(meta.estadoRevisionDigitalizado ?? '').trim().toUpperCase() === 'CONFORME';
    const sinCripto = meta.esFirmaDigitalCriptografica !== true;
    const entregable = estadoCertDig === 'NOTIFICADO' && revOk && sinCripto;
    const esIngles = String(meta.codigoTramite ?? '').trim().toUpperCase() === 'SUZ26-006';
    return {
      categoria: 'RESULTADO_TRAMITE',
      tipoDocumental: esIngles
        ? 'Certificado de Idioma Inglés (Físico Digitalizado)'
        : 'Certificado de Estudios Superiores (Físico Digitalizado)',
      requiereFirmaObligatoria: false,
      estadoFirmaRegistrado: 'NO_REQUIERE_FIRMA',
      entregableCiudadano: entregable,
      motivoBloqueo: entregable ? undefined : 'PENDIENTE_ENTREGA_AUTORIZADA_SEC',
    };
  }

  if (
    String(meta.codigoTramite ?? '').trim().toUpperCase() === 'SUZ26-035' ||
    String(meta.codigoTramite ?? '').trim().toUpperCase() === 'SUZ26-006'
  ) {
    if (
      ['CERTIFICADO', 'DOCUMENTO_FIRMADO_SELLADO'].includes(String(meta.categoriaFisica ?? '').trim().toUpperCase()) &&
      meta.esFirmaDigitalCriptografica === false
    ) {
      return {
        categoria: 'RESULTADO_TRAMITE',
        tipoDocumental:
          String(meta.codigoTramite ?? '').trim().toUpperCase() === 'SUZ26-006'
            ? 'Certificado de Idioma Inglés (Físico Digitalizado)'
            : 'Certificado de Estudios Superiores (Físico Digitalizado)',
        requiereFirmaObligatoria: false,
        estadoFirmaRegistrado: 'NO_REQUIERE_FIRMA',
        entregableCiudadano: false,
        motivoBloqueo: 'PENDIENTE_ENTREGA_AUTORIZADA_SEC',
      };
    }
  }

  if (esDocumentoCertificado(s3Key, nombreArchivo, meta.tipoDocCodigo) || input.certificadoEstado) {
    const estadoCert = String(input.certificadoEstado ?? meta.firmaDigitalEstado ?? '').trim().toUpperCase();
    const entregable = ESTADOS_CERTIFICADO_ENTREGABLES.has(estadoCert);
    return {
      categoria: 'RESULTADO_TRAMITE',
      tipoDocumental: meta.tipoDocNombre || 'Certificado Oficial',
      requiereFirmaObligatoria: true,
      estadoFirmaRegistrado: entregable ? 'FIRMADO_REGISTRADO' : 'PENDIENTE_FIRMA',
      entregableCiudadano: entregable,
      motivoBloqueo: entregable ? undefined : 'PENDIENTE_FIRMA_OBLIGATORIA',
    };
  }

  if (s3Key.startsWith('docucore/confirmados/')) {
    const upNom = nombreArchivo.trim().toUpperCase();
    const codDoc = String(meta.tipoDocCodigo ?? '').trim().toUpperCase();
    const esResultadoOperativoSinFirma =
      ['PAPELETA_ENTREGA', 'AUTORIZACION_ALQUILER', 'DOCUMENTO_ENTREGA', 'ACUSE_RECEPCION', 'ACTA_CIERRE_ARCHIVO'].includes(codDoc) ||
      upNom.startsWith('PAP-ENT-') ||
      upNom.startsWith('AUT-ALQ-') ||
      upNom.startsWith('DOC-ENT-');
    if (esResultadoOperativoSinFirma) {
      return {
        categoria: 'RESULTADO_TRAMITE',
        tipoDocumental: meta.tipoDocNombre || 'Documento de resultado operativo',
        requiereFirmaObligatoria: false,
        estadoFirmaRegistrado: 'NO_REQUIERE_FIRMA',
        entregableCiudadano: true,
      };
    }
  }

  // Si el catálogo documental (sigd_doc.tipo_documento.exige_firma) exige firma, se exige evidencia registrada.
  if (meta.exigeFirmaTipoDoc === true) {
    return {
      categoria: esDocumentoConstanciaOComunicacion(s3Key, meta.tipoDocCodigo)
        ? 'RESULTADO_TRAMITE'
        : 'COMPLEMENTARIO',
      tipoDocumental: meta.tipoDocNombre || 'Documento oficial con firma requerida',
      requiereFirmaObligatoria: true,
      estadoFirmaRegistrado: firmaDigitalOk ? 'FIRMADO_REGISTRADO' : 'PENDIENTE_FIRMA',
      entregableCiudadano: firmaDigitalOk,
      motivoBloqueo: firmaDigitalOk ? undefined : 'PENDIENTE_FIRMA_OBLIGATORIA',
    };
  }

  // Constancias / comunicaciones / resultados: NO se asume automáticamente que no requieren firma.
  // Solo se entregan sin firma cuando existe configuración documental explícita (exigeFirmaTipoDoc === false)
  // o cuando cuentan con firma digital registrada.
  if (esDocumentoConstanciaOComunicacion(s3Key, meta.tipoDocCodigo)) {
    const tipoLabel =
      meta.tipoDocNombre ||
      (s3Key.toLowerCase().startsWith('constancias/')
        ? 'Constancia'
        : s3Key.toLowerCase().startsWith('comunicaciones/')
        ? 'Comunicación oficial'
        : 'Documento de resultado');

    if (firmaDigitalOk) {
      return {
        categoria: 'RESULTADO_TRAMITE',
        tipoDocumental: tipoLabel,
        requiereFirmaObligatoria: true,
        estadoFirmaRegistrado: 'FIRMADO_REGISTRADO',
        entregableCiudadano: true,
      };
    }

    if (meta.exigeFirmaTipoDoc === false) {
      return {
        categoria: 'RESULTADO_TRAMITE',
        tipoDocumental: tipoLabel,
        requiereFirmaObligatoria: false,
        estadoFirmaRegistrado: 'NO_REQUIERE_FIRMA',
        entregableCiudadano: true,
      };
    }

    return {
      categoria: 'RESULTADO_TRAMITE',
      tipoDocumental: tipoLabel,
      requiereFirmaObligatoria: true,
      estadoFirmaRegistrado: 'PENDIENTE_FIRMA',
      entregableCiudadano: false,
      motivoBloqueo: 'CONFIGURACION_FIRMA_NO_ACREDITADA',
    };
  }

  return {
    categoria: 'COMPLEMENTARIO',
    tipoDocumental: meta.tipoDocNombre || 'Documento complementario',
    requiereFirmaObligatoria: false,
    estadoFirmaRegistrado: firmaDigitalOk ? 'FIRMADO_REGISTRADO' : 'NO_REQUIERE_FIRMA',
    entregableCiudadano: true,
  };
}

/**
 * Verificación en almacenamiento (storage.router.ts) para descargas de titulares/ciudadanos.
 * Evalúa metadatos reales de BD (exige_firma, desglosado, firma_digital_documento, resolucion/certificado).
 * Los operadores internos autorizados NO pasan por este bloqueo para conservar revisión de borradores.
 */
export async function verificarEntregableParaCiudadanoEnStorage(
  db: Pool | PoolClient,
  expedienteId: string,
  s3Key: string,
  nombreArchivo: string,
  metadatos?: MetadatosDocumentalesEntrega | null,
): Promise<EvaluacionEntregaDocumento> {
  if (
    metadatos?.desglosado === true ||
    metadatos?.autorizadoEntrega === false ||
    metadatos?.esOriginalConVersionFirmada === true ||
    esClaveReservadaOBorrador(s3Key, nombreArchivo) ||
    esTipoDocInternoOReservado(metadatos?.tipoDocCodigo)
  ) {
    return evaluarEntregaDocumentoCiudadano({ s3Key, nombreArchivo, metadatos });
  }

  if (esDocumentoResolucion(s3Key, nombreArchivo, metadatos?.tipoDocCodigo)) {
    const keyNormalizada = (s3Key || '').replace(/\.signed\.pdf$/i, '.pdf');
    const res = await db
      .query<ResolucionMetaEntrega>(
        `SELECT numero_borrador, numero_resolucion, tipo_resolucion, estado, hash_pades, firmado_en
           FROM sigd_doc.resolucion
          WHERE expediente_id = $1::uuid
            AND (
              ('resoluciones/' || numero_borrador || '.pdf') = $2
              OR ('resoluciones/' || COALESCE(numero_resolucion, '') || '.pdf') = $2
              OR ('resoluciones/' || numero_borrador || '.signed.pdf') = $3
              OR ('resoluciones/' || COALESCE(numero_resolucion, '') || '.signed.pdf') = $3
              OR (numero_borrador || '.pdf') = $4
              OR (COALESCE(numero_resolucion, '') || '.pdf') = $4
            )
          ORDER BY creado_en DESC
          LIMIT 1`,
        [expedienteId, keyNormalizada, s3Key, nombreArchivo],
      )
      .catch(() => ({ rows: [] as ResolucionMetaEntrega[] }));

    return evaluarEntregaDocumentoCiudadano({
      s3Key,
      nombreArchivo,
      resolucion: res.rows[0] ?? null,
      metadatos,
    });
  }

  const metaAmpliada: MetadatosDocumentalesEntrega = { ...(metadatos ?? {}) };

  if (metaAmpliada.documentoAdjuntoId) {
    const digRes = await db
      .query<{
        estado_revision: string;
        es_firma_digital_criptografica: boolean;
        categoria_fisica: string;
        codigo_tramite: string | null;
        cert_estado: string | null;
        modalidad_documento: 'FISICO_DIGITALIZADO' | 'ELECTRONICO_PADES_HISTORICO' | null;
      }>(
        `SELECT dm.estado_revision,
                dm.es_firma_digital_criptografica,
                dm.categoria_fisica,
                tt.codigo AS codigo_tramite,
                COALESCE(ce.estado, ci.estado) AS cert_estado,
                COALESCE(ce.modalidad_documento, ci.modalidad_documento) AS modalidad_documento
           FROM sigd_doc.documento_digitalizado_meta dm
           JOIN sigd_doc.expediente e ON e.expediente_id = dm.expediente_id
           LEFT JOIN sigd_doc.tipo_tramite_tupa tt ON tt.tipo_tramite_id = e.tipo_tramite_id
           LEFT JOIN sigd_doc.certificado_estudios_superiores ce
             ON ce.documento_adjunto_id = dm.documento_adjunto_id
            AND ce.expediente_id = dm.expediente_id
            AND ce.estado <> 'ANULADO'
           LEFT JOIN sigd_doc.certificado_ingles ci
             ON ci.documento_adjunto_id = dm.documento_adjunto_id
            AND ci.expediente_id = dm.expediente_id
            AND ci.estado <> 'ANULADO'
          WHERE dm.documento_adjunto_id = $1::uuid
            AND dm.expediente_id = $2::uuid
          LIMIT 1`,
        [metaAmpliada.documentoAdjuntoId, expedienteId],
      )
      .catch(() => ({
        rows: [] as Array<{
          estado_revision: string;
          es_firma_digital_criptografica: boolean;
          categoria_fisica: string;
          codigo_tramite: string | null;
          cert_estado: string | null;
          modalidad_documento: 'FISICO_DIGITALIZADO' | 'ELECTRONICO_PADES_HISTORICO' | null;
        }>,
      }));
    const dRow = digRes.rows[0];
    if (dRow) {
      metaAmpliada.estadoRevisionDigitalizado = dRow.estado_revision;
      metaAmpliada.esFirmaDigitalCriptografica = dRow.es_firma_digital_criptografica;
      metaAmpliada.categoriaFisica = dRow.categoria_fisica;
      metaAmpliada.codigoTramite = dRow.codigo_tramite;
      if (dRow.modalidad_documento === 'FISICO_DIGITALIZADO') {
        metaAmpliada.modalidadCertificadoEstudios = 'FISICO_DIGITALIZADO';
        return evaluarEntregaDocumentoCiudadano({
          s3Key,
          nombreArchivo,
          certificadoEstado: dRow.cert_estado,
          metadatos: metaAmpliada,
        });
      }
      if (
        ['SUZ26-035', 'SUZ26-006'].includes(String(dRow.codigo_tramite ?? '').trim().toUpperCase()) &&
        ['CERTIFICADO', 'DOCUMENTO_FIRMADO_SELLADO'].includes(String(dRow.categoria_fisica ?? '').toUpperCase())
      ) {
        return evaluarEntregaDocumentoCiudadano({
          s3Key,
          nombreArchivo,
          metadatos: metaAmpliada,
        });
      }
    }
  }

  if (esDocumentoCertificado(s3Key, nombreArchivo, metaAmpliada.tipoDocCodigo)) {
    const keyNormalizada = (s3Key || '').replace(/\.signed\.pdf$/i, '.pdf');
    const certEst = await db
      .query<{
        estado: string;
        modalidad_documento?: 'FISICO_DIGITALIZADO' | 'ELECTRONICO_PADES_HISTORICO' | null;
      }>(
        `SELECT estado, modalidad_documento
           FROM sigd_doc.certificado_estudios_superiores
          WHERE expediente_id = $1::uuid
            AND estado <> 'ANULADO'
            AND (
              ($5::uuid IS NOT NULL AND documento_adjunto_id = $5::uuid)
              OR ('certificados-estudios/' || numero_borrador || '.pdf') = $2
              OR ('certificados-estudios/' || numero_borrador || '.signed.pdf') = $3
              OR (numero_certificado IS NOT NULL AND ('certificados-estudios/' || numero_certificado || '.pdf') = $2)
              OR (numero_certificado IS NOT NULL AND ('certificados-estudios/' || numero_certificado || '.signed.pdf') = $3)
              OR (numero_borrador || '.pdf') = $4
              OR (numero_certificado IS NOT NULL AND (numero_certificado || '.pdf') = $4)
            )
          LIMIT 1`,
        [expedienteId, keyNormalizada, s3Key, nombreArchivo, metaAmpliada.documentoAdjuntoId ?? null],
      )
      .catch(() => ({
        rows: [] as Array<{
          estado: string;
          modalidad_documento?: 'FISICO_DIGITALIZADO' | 'ELECTRONICO_PADES_HISTORICO' | null;
        }>,
      }));
    if (certEst.rows[0]) {
      if (certEst.rows[0].modalidad_documento === 'FISICO_DIGITALIZADO') {
        metaAmpliada.modalidadCertificadoEstudios = 'FISICO_DIGITALIZADO';
      }
      return evaluarEntregaDocumentoCiudadano({
        s3Key,
        nombreArchivo,
        certificadoEstado: certEst.rows[0].estado,
        metadatos: metaAmpliada,
      });
    }

    const cert = await db
      .query<{
        estado: string;
        modalidad_documento?: 'FISICO_DIGITALIZADO' | 'ELECTRONICO_PADES_HISTORICO' | null;
      }>(
        `SELECT estado, modalidad_documento
           FROM sigd_doc.certificado_ingles
          WHERE expediente_id = $1::uuid
            AND estado <> 'ANULADO'
            AND (
              ($5::uuid IS NOT NULL AND documento_adjunto_id = $5::uuid)
              OR ('certificados/' || numero_borrador || '.pdf') = $2
              OR ('certificados/' || numero_borrador || '.signed.pdf') = $3
              OR (numero_certificado IS NOT NULL AND ('certificados/' || numero_certificado || '.pdf') = $2)
              OR (numero_certificado IS NOT NULL AND ('certificados/' || numero_certificado || '.signed.pdf') = $3)
              OR (numero_borrador || '.pdf') = $4
              OR (numero_certificado IS NOT NULL AND (numero_certificado || '.pdf') = $4)
            )
          LIMIT 1`,
        [expedienteId, keyNormalizada, s3Key, nombreArchivo, metaAmpliada.documentoAdjuntoId ?? null],
      )
      .catch(() => ({
        rows: [] as Array<{
          estado: string;
          modalidad_documento?: 'FISICO_DIGITALIZADO' | 'ELECTRONICO_PADES_HISTORICO' | null;
        }>,
      }));
    if (cert.rows[0]?.modalidad_documento === 'FISICO_DIGITALIZADO') {
      metaAmpliada.modalidadCertificadoEstudios = 'FISICO_DIGITALIZADO';
    }

    return evaluarEntregaDocumentoCiudadano({
      s3Key,
      nombreArchivo,
      certificadoEstado: cert.rows[0]?.estado ?? null,
      metadatos: metaAmpliada,
    });
  }

  return evaluarEntregaDocumentoCiudadano({ s3Key, nombreArchivo, metadatos: metaAmpliada });
}
