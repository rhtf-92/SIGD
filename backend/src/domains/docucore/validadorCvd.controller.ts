import type { Request, Response } from 'express';
import type { Pool } from 'pg';
import {
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { headObject } from '../../core/storage/s3-storage.service.js';

const SHA256_CONTENIDO_VACIO =
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

export interface GeneradorUrlDescarga {
  generarUrlDescarga(bucket: string, key: string): Promise<string>;
}

interface DocumentoFirmado {
  cvd: string;
  sha256_firmado: string;
  firmante: string;
  fecha_sello_tsa: Date;
  estado: string;
  s3_bucket: string | null;
  s3_key: string | null;
  proveedor_firma?: string | null;
  certificado_emisor?: string | null;
  algoritmo_firma?: string | null;
  firma_b64?: string | null;
}

const defaultStorage: GeneradorUrlDescarga = {
  async generarUrlDescarga(bucket: string, key: string) {
    return `/api/v1/storage/download/${encodeURIComponent(bucket)}/${encodeURIComponent(key)}`;
  },
};

function clasificarNaturalezaFirma(doc: DocumentoFirmado, artefactoInvalido: boolean): {
  naturalezaFirma: 'FIRMA_LABORATORIO' | 'FIRMA_DIGITAL_OFICIAL' | 'EVIDENCIA_INCOMPLETA';
  esFirmaLaboratorio: boolean;
} {
  if (artefactoInvalido || doc.estado !== 'FIRMADO_DIGITALMENTE') {
    return { naturalezaFirma: 'EVIDENCIA_INCOMPLETA', esFirmaLaboratorio: false };
  }
  const prov = (doc.proveedor_firma ?? '').toUpperCase();
  const emisor = (doc.certificado_emisor ?? '').toUpperCase();
  const esLaboratorio =
    prov.includes('MOCK') ||
    prov.includes('LAB') ||
    prov.includes('SIN_X509') ||
    emisor.includes('TEST_ONLY') ||
    emisor.includes('SIGD TEST ROOT CA') ||
    emisor.includes('IESTP SUIZA LAB') ||
    (!doc.firma_b64 && prov.startsWith('DNIE'));

  if (esLaboratorio) {
    return { naturalezaFirma: 'FIRMA_LABORATORIO', esFirmaLaboratorio: true };
  }
  return { naturalezaFirma: 'FIRMA_DIGITAL_OFICIAL', esFirmaLaboratorio: false };
}

export function crearVerificadorCvd(
  pool: Pool,
  _storage: GeneradorUrlDescarga = defaultStorage,
) {
  return async (req: Request, res: Response): Promise<void> => {
    const cvd = String(req.params.cvd ?? '').trim().toUpperCase();

    if (!/^(CVD|R-IESTP|REC|PAG|EXP|CARGO)-[A-Z0-9-]{4,36}$/.test(cvd)) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'cvd',
            reason: 'El formato del CVD es inválido.',
          },
        ],
      });
    }

    const resultado = await pool.query<DocumentoFirmado>(
      `SELECT
         cvd,
         sha256_firmado,
         firmante,
         fecha_sello_tsa,
         estado,
         s3_bucket,
         s3_key,
         proveedor_firma,
         certificado_emisor,
         algoritmo_firma,
         firma_b64
       FROM sigd_doc.firma_digital_documento
       WHERE cvd = $1`,
      [cvd],
    );

    if (resultado.rowCount !== 1) {
      // Fallback seguro: verificar si corresponde a un documento interno institucional (Migración 58/59)
      const tieneTablaM59 = await pool
        .query<{ existe: string | null }>(`SELECT to_regclass('sigd_doc.firma_documento_interno')::text AS existe`)
        .then((r) => Boolean(r.rows[0]?.existe))
        .catch(() => false);

      if (tieneTablaM59) {
        const resInterno = await pool.query<{
          estado_doc: string;
          numero_documento: string | null;
          asunto: string | null;
          emitido_en: Date | string | null;
          area_emisora_nombre: string | null;
          area_destinataria_nombre: string | null;
          cvd: string;
          fdi_cvd: string | null;
          sha256_firmado: string | null;
          firmante_nombre: string | null;
          fecha_sello_firma: Date | string | null;
          s3_bucket: string | null;
          s3_key: string | null;
          proveedor_firma: string | null;
          certificado_emisor: string | null;
          algoritmo_firma: string | null;
          nivel_confianza: string | null;
        }>(
          `SELECT di.estado AS estado_doc,
                  di.numero_documento,
                  di.asunto,
                  di.emitido_en,
                  ae.nombre AS area_emisora_nombre,
                  ad.nombre AS area_destinataria_nombre,
                  di.cvd,
                  fdi.cvd AS fdi_cvd,
                  fdi.sha256_firmado,
                  fdi.firmante_nombre,
                  fdi.fecha_sello_firma,
                  fdi.s3_bucket,
                  fdi.s3_key,
                  fdi.proveedor_firma,
                  fdi.certificado_emisor,
                  fdi.algoritmo_firma,
                  fdi.nivel_confianza
             FROM sigd_doc.documento_interno di
        LEFT JOIN sigd_doc.firma_documento_interno fdi ON fdi.documento_interno_id = di.documento_interno_id
        LEFT JOIN sigd_org.area ae ON ae.area_id = di.area_emisora_id
        LEFT JOIN sigd_org.area ad ON ad.area_id = di.area_destinataria_id
            WHERE di.cvd = $1
            LIMIT 1`,
          [cvd],
        );

        if (resInterno.rowCount === 1) {
          const docInt = resInterno.rows[0];
          // Política estricta: la consulta pública permanece INACTIVA hasta validar firma oficial y completar emisión (EMITIDO)
          if (
            docInt.estado_doc !== 'EMITIDO' ||
            !docInt.sha256_firmado ||
            !docInt.firmante_nombre ||
            !docInt.fdi_cvd ||
            docInt.fdi_cvd !== docInt.cvd
          ) {
            res.status(200).json({
              valido: false,
              esValido: false,
              cvd: docInt.cvd,
              estado: 'PENDIENTE_EMISION',
              naturalezaFirma: 'PENDIENTE_EMISION',
              esFirmaLaboratorio: false,
              integridadArchivo: 'PENDIENTE',
              descarga_copia_certificada: null,
              documento: null,
              mensajeSeguridad:
                'Este código CVD corresponde a un memorando que aún no completa su firma digital oficial y emisión institucional. La validación pública permanece inactiva.',
            });
            return;
          }

          const esLab =
            docInt.nivel_confianza !== 'OFICIAL_RENIEC' ||
            (docInt.certificado_emisor ?? '').toUpperCase().includes('TEST_ONLY');

          let archivoIntDisponible: boolean | null = null;
          if (docInt.s3_bucket && docInt.s3_key) {
            try {
              const cfg = obtenerConfiguracionS3();
              if (docInt.s3_bucket === cfg.bucket) {
                const info = await headObject(docInt.s3_key, { ...cfg, bucket: docInt.s3_bucket }, { intentos: 1 });
                archivoIntDisponible = info.existe && (info.contentLength === null || info.contentLength > 0);
              }
            } catch {
              archivoIntDisponible = null;
            }
          }
          const artefactoIntInvalido =
            docInt.sha256_firmado.trim().toLowerCase() === SHA256_CONTENIDO_VACIO ||
            archivoIntDisponible === false;

          // Regla 5C.4: firmas de laboratorio NUNCA se reportan como válidas para efectos oficiales
          const esValidoOficial = !esLab && !artefactoIntInvalido;
          const fechaSelloInt = docInt.fecha_sello_firma
            ? typeof docInt.fecha_sello_firma === 'string'
              ? docInt.fecha_sello_firma
              : docInt.fecha_sello_firma.toISOString()
            : null;
          const fechaEmisionInt = docInt.emitido_en
            ? typeof docInt.emitido_en === 'string'
              ? docInt.emitido_en
              : docInt.emitido_en.toISOString()
            : null;

          res.status(200).json({
            valido: esValidoOficial,
            esValido: esValidoOficial,
            cvd: docInt.cvd,
            sha256_firmado: docInt.sha256_firmado,
            firmante: docInt.firmante_nombre,
            fecha_sello_tsa: docInt.fecha_sello_firma,
            selloTiempoTsa: fechaSelloInt,
            estado: artefactoIntInvalido
              ? 'ARTEFACTO_INVALIDO'
              : esLab
                ? 'FIRMA_LABORATORIO_NO_OFICIAL'
                : 'FIRMADO_DIGITALMENTE',
            naturalezaFirma: esLab ? 'FIRMA_LABORATORIO' : 'FIRMA_DIGITAL_OFICIAL',
            esFirmaLaboratorio: esLab,
            proveedorFirma: docInt.proveedor_firma ?? null,
            algoritmoFirma: docInt.algoritmo_firma ?? null,
            integridadArchivo: artefactoIntInvalido ? 'ARTEFACTO_INEXISTENTE_O_VACIO' : 'VERIFICADA',
            descarga_copia_certificada: null,
            documento: esValidoOficial
              ? {
                  tipo: 'MEMORANDO_INSTITUCIONAL',
                  numero_documento: docInt.numero_documento,
                  asunto: docInt.asunto,
                  area_emisora: docInt.area_emisora_nombre,
                  area_destinataria: docInt.area_destinataria_nombre,
                  emitido_en: fechaEmisionInt,
                }
              : null,
            mensajeSeguridad: artefactoIntInvalido
              ? 'El registro CVD corresponde a un documento sin PDF firmado íntegro disponible en repositorio.'
              : esLab
                ? 'INVÁLIDO PARA EFECTOS OFICIALES: Memorando suscrito con certificado de laboratorio / pruebas, sin valor legal ante RENIEC/INDECOPI.'
                : 'Memorando institucional emitido oficialmente con firma digital verificada en SIGD.',
          });
          return;
        }
      }

      // Verificar también si corresponde a un Recibo Oficial de Tesorería pagado/confirmado en sigd_tra.orden_pago
      if (/^(REC|PAG|R-IESTP)-/.test(cvd)) {
        try {
          const reciboRes = await pool.query<{
            codigo_recibo: string | null;
            codigo_pago: string;
            concepto: string;
            monto: string;
            estado: string;
            fecha_pago: Date | null;
            codigo_expediente: string | null;
          }>(
            `SELECT op.codigo_recibo, op.codigo_pago, op.concepto, op.monto::text, op.estado, op.fecha_pago, e.codigo_expediente
               FROM sigd_tra.orden_pago op
               LEFT JOIN sigd_tra.expediente e ON e.expediente_id = op.expediente_id
              WHERE (UPPER(op.codigo_recibo) = $1 OR UPPER(op.codigo_pago) = $1)
                AND op.estado IN ('CONFIRMADO', 'PAGADO')
              LIMIT 1`,
            [cvd],
          );
          const rec = reciboRes?.rows?.[0];
          const estadoRec = String(rec?.estado ?? '').toUpperCase();
          if (
            reciboRes &&
            reciboRes.rowCount === 1 &&
            rec &&
            (rec.codigo_pago || rec.codigo_recibo) &&
            (estadoRec === 'CONFIRMADO' || estadoRec === 'PAGADO')
          ) {
            const fechaIso = rec.fecha_pago ? new Date(rec.fecha_pago).toISOString() : null;
            res.status(200).json({
              valido: true,
              esValido: true,
              tipoValidacion: 'RECIBO_TESORERIA',
              cvd: rec.codigo_recibo || rec.codigo_pago,
              sha256_firmado: null,
              firmante: 'Unidad de Tesorería y Caja — IESTP "Suiza" (RUC 20496155601)',
              fecha_sello_tsa: fechaIso,
              selloTiempoTsa: fechaIso,
              estado: rec.estado,
              naturalezaFirma: 'RECIBO_TESORERIA_OFICIAL',
              esFirmaLaboratorio: false,
              descarga_copia_certificada: null,
              documento: null,
              recibo: {
                codigoRecibo: rec.codigo_recibo || rec.codigo_pago,
                codigoPago: rec.codigo_pago,
                concepto: rec.concepto,
                monto: Number(rec.monto),
                estado: rec.estado,
                fechaPago: fechaIso,
                codigoExpediente: rec.codigo_expediente,
              },
              mensajeSeguridad:
                'Comprobante oficial emitido y validado por la Unidad de Tesorería del IESTP "Suiza".',
            });
            return;
          }
        } catch {
          // Entorno unitario sin sigd_tra.orden_pago
        }
      }

      throw new NotFoundError({
        detail: 'No existe un documento para el CVD indicado.',
      });
    }

    const documento = resultado.rows[0];
    const hashTrim = (documento.sha256_firmado ?? '').trim().toLowerCase();
    const hashEsVacio = hashTrim === SHA256_CONTENIDO_VACIO || hashTrim.length === 0;

    let archivoDisponible: boolean | null = null;
    if (!hashEsVacio && documento.s3_bucket && documento.s3_key) {
      try {
        const configS3 = obtenerConfiguracionS3();
        if (documento.s3_bucket === configS3.bucket) {
          const info = await headObject(documento.s3_key, { ...configS3, bucket: documento.s3_bucket }, { intentos: 1 });
          archivoDisponible = info.existe && (info.contentLength === null || info.contentLength > 0);
        }
      } catch {
        archivoDisponible = null;
      }
    }

    const artefactoInvalido = hashEsVacio || archivoDisponible === false;
    const esValido = documento?.estado === 'FIRMADO_DIGITALMENTE' && !artefactoInvalido;
    const { naturalezaFirma, esFirmaLaboratorio } = clasificarNaturalezaFirma(documento, artefactoInvalido);
    const fechaSello = documento?.fecha_sello_tsa
      ? (typeof documento.fecha_sello_tsa === 'string' ? documento.fecha_sello_tsa : documento.fecha_sello_tsa.toISOString())
      : null;

    const mensajeSeguridad = artefactoInvalido
      ? 'El registro CVD corresponde a un artefacto vacío o sin documento PDF íntegro disponible en almacenamiento.'
      : !esValido
        ? 'El documento no cuenta con certificación digital vigente.'
        : esFirmaLaboratorio
          ? 'Documento emitido y firmado en entorno de laboratorio / demostración académica (certificado de pruebas, no constituye firma digital oficial con valor legal ante RENIEC/INDECOPI).'
          : 'Existe un registro de firma digital oficial vigente para este CVD en SIGD.';

    res.status(200).json({
      valido: esValido,
      esValido,
      cvd: documento.cvd,
      sha256_firmado: documento.sha256_firmado,
      firmante: documento.firmante,
      fecha_sello_tsa: documento.fecha_sello_tsa,
      selloTiempoTsa: fechaSello,
      estado: documento.estado,
      naturalezaFirma,
      esFirmaLaboratorio,
      proveedorFirma: documento.proveedor_firma ?? null,
      algoritmoFirma: documento.algoritmo_firma ?? null,
      integridadArchivo: artefactoInvalido ? 'ARTEFACTO_INEXISTENTE_O_VACIO' : 'VERIFICADA',
      descarga_copia_certificada: null,
      documento: null,
      mensajeSeguridad,
    });
  };
}
