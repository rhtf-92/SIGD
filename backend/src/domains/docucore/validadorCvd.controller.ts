import { promises as fs } from 'node:fs';
import path from 'node:path';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import type { Request, Response } from 'express';
import type { Pool } from 'pg';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import {
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import { generarPdfDictamenCvd } from './dictamenPdf.service.js';

export interface GeneradorUrlDescarga {
  generarUrlDescarga(bucket: string, key: string): Promise<string>;
}

interface DocumentoFirmado {
  cvd: string;
  sha256_firmado: string;
  firmante: string;
  fecha_sello_tsa: Date | string;
  estado: string;
  s3_bucket: string | null;
  s3_key: string | null;
  numero_documento: string | null;
  asunto: string | null;
  es_demo: boolean;
}

const REGEX_CVD = /^CVD-[A-Z0-9-]{6,36}$/;
const REGEX_CVD_BUSQUEDA = /CVD-\d{2,4}-(?:[A-Z]{2,6}-\d{4,6}-[A-Z0-9]{4}|[A-Z0-9]{16})/;

const defaultStorage: GeneradorUrlDescarga = {
  async generarUrlDescarga(bucket: string, key: string) {
    return `/api/v1/storage/download/${encodeURIComponent(bucket)}/${encodeURIComponent(key)}`;
  },
};

function validarFormatoCvd(raw: unknown): string {
  const cvd = String(raw ?? '').trim().toUpperCase();
  if (!REGEX_CVD.test(cvd)) {
    throw new ValidationError({
      invalidParams: [
        {
          name: 'cvd',
          reason: 'El formato del CVD es inválido.',
        },
      ],
    });
  }
  return cvd;
}

export function urlPublicaDocumentoCvd(cvd: string): string {
  return `/api/v1/public/validar/${encodeURIComponent(cvd)}/documento`;
}

async function buscarDocumentoPorCvd(
  pool: Pool,
  cvd: string,
): Promise<DocumentoFirmado> {
  const resultado = await pool.query<DocumentoFirmado>(
    `WITH firmado AS (
       SELECT
         cvd,
         sha256_firmado,
         firmante,
         fecha_sello_tsa,
         estado,
         s3_bucket,
         s3_key,
         NULL::text AS numero_documento,
         NULL::text AS asunto,
         FALSE AS es_demo
       FROM sigd_doc.firma_digital_documento
       WHERE cvd = $1
     ), notificado AS (
       SELECT
         cvd,
         hash_sha256 AS sha256_firmado,
         'Dirección General IESTP Suiza'::text AS firmante,
         fecha_deposito AS fecha_sello_tsa,
         'FIRMADO_DIGITALMENTE'::text AS estado,
         'sigd-docs'::text AS s3_bucket,
         ('notificaciones/' || cvd || '.pdf')::text AS s3_key,
         numero_documento::text,
         asunto::text,
         FALSE AS es_demo
       FROM sigd_auth.notificacion_casilla
       WHERE cvd = $1
     ), demo AS (
       SELECT
         cvd,
         sha256_firmado,
         firmante,
         fecha_sello_tsa,
         estado,
         NULL::text AS s3_bucket,
         NULL::text AS s3_key,
         numero_documento::text,
         asunto::text,
         TRUE AS es_demo
       FROM sigd_doc.firma_digital_demo
       WHERE cvd = $1 AND $2::boolean
     )
     SELECT * FROM firmado
     UNION ALL
     SELECT * FROM notificado
     WHERE NOT EXISTS (SELECT 1 FROM firmado)
     UNION ALL
     SELECT * FROM demo
     WHERE NOT EXISTS (SELECT 1 FROM firmado)
       AND NOT EXISTS (SELECT 1 FROM notificado)
     LIMIT 1`,
    [cvd, process.env.NODE_ENV !== 'production' && process.env.ENABLE_CVD_DEMO === 'true'],
  );

  if (resultado.rowCount !== 1) {
    throw new NotFoundError({
      detail: 'No existe un documento para el CVD indicado.',
    });
  }

  return resultado.rows[0];
}

function construirMetadatosDocumento(documento: DocumentoFirmado, cvd: string) {
  const cvdStr = documento?.cvd ?? cvd;
  const numeroDocSuffix = cvdStr.match(/-(\d{6})-/)?.[1] ?? '000001';
  const esDemo = documento?.es_demo === true;
  const hashSha256 = (documento?.sha256_firmado || '').trim().toLowerCase();
  const hashValido = /^[a-f0-9]{64}$/.test(hashSha256);
  const esValido = !esDemo && documento?.estado === 'FIRMADO_DIGITALMENTE' && hashValido;
  const fechaEmision = documento?.fecha_sello_tsa
    ? typeof documento.fecha_sello_tsa === 'string'
      ? documento.fecha_sello_tsa
      : documento.fecha_sello_tsa.toISOString()
    : new Date().toISOString();

  const urlPublica = urlPublicaDocumentoCvd(cvdStr);

  return {
    cvdStr,
    esValido,
    fechaEmision,
    urlPublica,
    docMetadata: {
      numeroDocumento:
        documento?.numero_documento || `RD N.° ${numeroDocSuffix}-2026-DG-IESTP-SUIZA`,
      tipo: 'RD',
      asunto:
        documento?.asunto || 'Documento Oficial con Firma Digital Verificada - IESTP Suiza',
      fechaEmision,
      firmantes: [
        {
          nombre: documento?.firmante || 'Dirección General IESTP Suiza',
          cargo: 'Director General',
          fechaFirma: fechaEmision,
          entidadCertificadora: 'RENIEC / PKI Estado Peruano',
        },
      ],
      hashIntegridadSha256: hashSha256,
      urlDescargaAutentica: esDemo ? '' : urlPublica,
    },
    esDemo,
    mensajeSeguridad: esDemo
      ? 'IESTP Suiza: registro de demostración institucional. No tiene validez legal ni acredita una firma digital.'
      : esValido
        ? 'Documento íntegro y verificado conforme al marco legal D.S. N° 070-2013-PCM.'
        : 'El documento no cuenta con certificación digital vigente.',
  };
}

async function leerPdfDesdeAlmacenamiento(
  bucket: string,
  key: string,
): Promise<Buffer> {
  const config = obtenerConfiguracionS3();
  const s3 = new S3Client({
    region: config.region,
    endpoint: config.endpoint,
    forcePathStyle: config.forcePathStyle,
    credentials: {
      accessKeyId: config.accessKey,
      secretAccessKey: config.secretKey,
    },
  });

  try {
    const objeto = await s3.send(
      new GetObjectCommand({
        Bucket: bucket || config.bucket,
        Key: key,
      }),
    );
    if (objeto.Body) {
      const bytes = await objeto.Body.transformToByteArray();
      if (bytes.length > 0) {
        return Buffer.from(bytes);
      }
    }
  } catch {
    // Intenta respaldo en directorio local si S3 no contiene el objeto
  }

  const rutaLocal = path.resolve(process.cwd(), 'uploads', ...key.split('/'));
  try {
    return await fs.readFile(rutaLocal);
  } catch {
    throw new NotFoundError({
      detail: 'El archivo PDF original no se encuentra disponible en el almacenamiento.',
    });
  }
}

export function crearVerificadorCvd(
  pool: Pool,
  storage?: GeneradorUrlDescarga,
) {
  return async (req: Request, res: Response): Promise<void> => {
    const cvd = validarFormatoCvd(req.params.cvd);
    const documento = await buscarDocumentoPorCvd(pool, cvd);
    const {
      cvdStr,
      esValido,
      fechaEmision,
      urlPublica,
      docMetadata,
      esDemo,
      mensajeSeguridad,
    } = construirMetadatosDocumento(documento, cvd);

    const s3Bucket = documento?.s3_bucket || 'sigd-docs';
    const s3Key = documento?.s3_key || `resoluciones/${cvdStr}.pdf`;

    let descarga_copia_certificada = '';
    if (!esDemo && storage) {
      try {
        descarga_copia_certificada = await storage.generarUrlDescarga(s3Bucket, s3Key);
      } catch {
        descarga_copia_certificada =
          await defaultStorage.generarUrlDescarga(s3Bucket, s3Key);
      }
    } else if (!esDemo) {
      descarga_copia_certificada = urlPublica;
    }

    res.status(200).json({
      valido: esValido,
      esValido,
      esDemo,
      cvd: documento.cvd,
      sha256_firmado: documento.sha256_firmado,
      firmante: documento.firmante,
      fecha_sello_tsa: documento.fecha_sello_tsa,
      selloTiempoTsa: fechaEmision,
      estado: documento.estado,
      descarga_copia_certificada,
      documento: esValido || esDemo ? docMetadata : null,
      mensajeSeguridad,
    });
  };
}

export function crearDescargadorDocumentoPublicoCvd(pool: Pool) {
  return async (req: Request, res: Response): Promise<void> => {
    const cvd = validarFormatoCvd(req.params.cvd);
    const documento = await buscarDocumentoPorCvd(pool, cvd);

    if (documento.es_demo || documento.estado !== 'FIRMADO_DIGITALMENTE') {
      throw new NotFoundError({
        detail: 'El documento asociado al CVD no cuenta con firma digital vigente.',
      });
    }

    const s3Bucket = documento.s3_bucket || obtenerConfiguracionS3().bucket;
    const s3Key = documento.s3_key || `resoluciones/${documento.cvd}.pdf`;
    const pdfBuffer = await leerPdfDesdeAlmacenamiento(s3Bucket, s3Key);

    const nombreSeguro = `${documento.cvd.replace(/[^A-Z0-9-]/gi, '')}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${nombreSeguro}"`);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(pdfBuffer);
  };
}

export function crearGeneradorDictamenPdfCvd(pool: Pool) {
  return async (req: Request, res: Response): Promise<void> => {
    const cvd = validarFormatoCvd(req.params.cvd);
    const documento = await buscarDocumentoPorCvd(pool, cvd);
    const {
      cvdStr,
      esValido,
      fechaEmision,
      docMetadata,
      mensajeSeguridad,
    } = construirMetadatosDocumento(documento, cvd);

    const pdfBuffer = await generarPdfDictamenCvd({
      cvd: cvdStr,
      esValido,
      estado: documento.estado,
      numeroDocumento: docMetadata.numeroDocumento,
      tipo: docMetadata.tipo,
      asunto: docMetadata.asunto,
      fechaEmision,
      selloTiempoTsa: fechaEmision,
      hashSha256: docMetadata.hashIntegridadSha256,
      firmantes: docMetadata.firmantes,
      mensajeSeguridad,
      fechaCotejo: new Date(),
      portalPublico: process.env.HOST_PUBLICO ?? 'http://localhost:5173',
    });

    const nombreSeguro = `dictamen-cvd-${cvdStr.replace(/[^A-Z0-9-]/gi, '')}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${nombreSeguro}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(pdfBuffer);
  };
}

export function crearIdentificadorPdfPublicoCvd(pool: Pool) {
  return async (req: Request, res: Response): Promise<void> => {
    const body = (req.body ?? {}) as { sha256?: unknown; nombreArchivo?: unknown };
    const nombreArchivo = typeof body.nombreArchivo === 'string' ? body.nombreArchivo : '';
    const matchNombre = nombreArchivo.toUpperCase().match(REGEX_CVD_BUSQUEDA);
    if (matchNombre) {
      res.status(200).json({ cvd: matchNombre[0], fuente: 'filename' });
      return;
    }

    const sha256 = typeof body.sha256 === 'string' ? body.sha256.trim().toLowerCase() : '';
    if (!/^[a-f0-9]{64}$/.test(sha256)) {
      res.status(200).json({ cvd: null, fuente: 'none' });
      return;
    }

    const resultado = await pool.query<{ cvd: string }>(
      `SELECT cvd FROM sigd_doc.firma_digital_documento WHERE LOWER(sha256_firmado) = $1
       UNION ALL
       SELECT cvd FROM sigd_auth.notificacion_casilla WHERE LOWER(hash_sha256) = $1
       UNION ALL
       SELECT cvd FROM sigd_doc.firma_digital_demo
        WHERE LOWER(sha256_firmado) = $1 AND $2::boolean
       LIMIT 1`,
      [sha256, process.env.NODE_ENV !== 'production' && process.env.ENABLE_CVD_DEMO === 'true'],
    );

    if (resultado.rowCount === 1 && resultado.rows[0]?.cvd) {
      res.status(200).json({ cvd: resultado.rows[0].cvd, fuente: 'sha256' });
      return;
    }

    res.status(200).json({ cvd: null, fuente: 'none' });
  };
}
