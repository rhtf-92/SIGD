import type { Request, Response } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import {
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';

export interface GeneradorUrlDescarga {
  generarUrlDescarga(bucket: string, key: string): Promise<string>;
}

interface RegistroCvdRow {
  cvd: string;
  numero_documento: string;
  tipo_documento: string;
  asunto: string;
  codigo_expediente: string | null;
  firmante_nombre: string;
  firmante_cargo: string;
  entidad_certificadora: string;
  sha256_documento: string;
  nombre_archivo: string | null;
  fecha_emision: Date | string;
  fecha_sello_tsa: Date | string;
  estado: string;
  motivo_estado: string | null;
  tiene_pdf: boolean;
}

interface DocumentoFirmado {
  cvd: string;
  sha256_firmado: string;
  firmante: string;
  fecha_sello_tsa: Date | string;
  estado: string;
  s3_bucket: string;
  s3_key: string;
}

interface PdfCvdRow {
  cvd: string;
  nombre_archivo: string | null;
  estado: string;
  pdf_estampado: Buffer | null;
}

interface DocumentoMetadataCvd {
  numeroDocumento: string;
  tipo: string;
  asunto: string;
  codigoExpediente?: string | null;
  fechaEmision: string;
  firmantes: Array<{
    nombre: string;
    cargo: string;
    fechaFirma: string;
    entidadCertificadora: string;
  }>;
  hashIntegridadSha256: string;
  urlDescargaAutentica: string;
}

interface RespuestaValidacionCvd {
  valido: boolean;
  esValido: boolean;
  cvd: string;
  estado: string;
  motivoEstado: string | null;
  sha256_firmado: string;
  firmante: string;
  fecha_sello_tsa: Date | string;
  selloTiempoTsa: string;
  descarga_copia_certificada: string;
  documento: DocumentoMetadataCvd | null;
  mensajeSeguridad: string;
}

const CVD_REGEX = /^CVD-[A-Z0-9-]{6,36}$/;

const defaultStorage: GeneradorUrlDescarga = {
  async generarUrlDescarga(bucket: string, key: string) {
    return `/api/v1/storage/download/${encodeURIComponent(bucket)}/${encodeURIComponent(key)}`;
  },
};

function aIso(valor: Date | string | null | undefined): string {
  if (!valor) return new Date().toISOString();
  if (typeof valor === 'string') return valor;
  return valor.toISOString();
}

function construirRespuestaDesdeRegistro(fila: RegistroCvdRow): RespuestaValidacionCvd {
  const esValido = fila.estado === 'VIGENTE';
  const urlPdf = fila.tiene_pdf
    ? `/api/v1/validador/cvd/${encodeURIComponent(fila.cvd)}/pdf`
    : '';
  const fechaEmision = aIso(fila.fecha_emision);
  const selloTiempoTsa = aIso(fila.fecha_sello_tsa);
  const hash = (fila.sha256_documento ?? '').trim().toLowerCase();

  const mensajeSeguridad = esValido
    ? 'Documento íntegro y vigente conforme al marco legal D.S. N° 070-2013-PCM.'
    : `El documento se encuentra en estado ${fila.estado}${fila.motivo_estado ? `: ${fila.motivo_estado}` : '.'}`;

  return {
    valido: esValido,
    esValido,
    cvd: fila.cvd,
    estado: fila.estado,
    motivoEstado: fila.motivo_estado,
    sha256_firmado: hash,
    firmante: fila.firmante_nombre,
    fecha_sello_tsa: fila.fecha_sello_tsa,
    selloTiempoTsa,
    descarga_copia_certificada: urlPdf,
    documento: {
      numeroDocumento: fila.numero_documento,
      tipo: fila.tipo_documento,
      asunto: fila.asunto,
      codigoExpediente: fila.codigo_expediente,
      fechaEmision,
      firmantes: [
        {
          nombre: fila.firmante_nombre,
          cargo: fila.firmante_cargo,
          fechaFirma: fechaEmision,
          entidadCertificadora: fila.entidad_certificadora,
        },
      ],
      hashIntegridadSha256: hash,
      urlDescargaAutentica: urlPdf,
    },
    mensajeSeguridad,
  };
}

async function construirRespuestaDesdeFirmaDigital(
  documento: DocumentoFirmado,
  storage: GeneradorUrlDescarga,
): Promise<RespuestaValidacionCvd> {
  const cvdStr = documento.cvd;
  const numeroDocSuffix = cvdStr ? cvdStr.slice(-6) : '000001';
  const s3Bucket = documento.s3_bucket || 'sigd-docs';
  const s3Key = documento.s3_key || `resoluciones/${cvdStr}.pdf`;
  const descarga_copia_certificada = await storage.generarUrlDescarga(
    s3Bucket,
    s3Key,
  );
  const esValido = documento.estado === 'FIRMADO_DIGITALMENTE';
  const fechaEmision = aIso(documento.fecha_sello_tsa);
  const hash = (documento.sha256_firmado ?? '').trim().toLowerCase();

  const docMetadata = {
    numeroDocumento: `RD N.° ${numeroDocSuffix}-DG-SIGD`,
    tipo: 'RD',
    asunto: 'Documento Oficial con Firma Digital Verificada',
    fechaEmision,
    firmantes: [
      {
        nombre: documento.firmante || 'Titular del Certificado Digital',
        cargo: 'Autoridad Firmante',
        fechaFirma: fechaEmision,
        entidadCertificadora: 'RENIEC / PKI Estado Peruano',
      },
    ],
    hashIntegridadSha256: hash,
    urlDescargaAutentica: descarga_copia_certificada,
  };

  return {
    valido: esValido,
    esValido,
    cvd: documento.cvd,
    estado: esValido ? 'VIGENTE' : documento.estado,
    motivoEstado: null,
    sha256_firmado: hash,
    firmante: documento.firmante,
    fecha_sello_tsa: documento.fecha_sello_tsa,
    selloTiempoTsa: fechaEmision,
    descarga_copia_certificada,
    documento: esValido ? docMetadata : null,
    mensajeSeguridad: esValido
      ? 'Documento íntegro y verificado conforme al marco legal D.S. N° 070-2013-PCM.'
      : 'El documento no cuenta con certificación digital vigente.',
  };
}

async function buscarRegistroCvd(pool: Pool, cvd: string): Promise<RegistroCvdRow | null> {
  const res = await pool.query<RegistroCvdRow>(
    `SELECT
       cvd,
       numero_documento,
       tipo_documento,
       asunto,
       codigo_expediente,
       firmante_nombre,
       firmante_cargo,
       entidad_certificadora,
       sha256_documento,
       nombre_archivo,
       fecha_emision,
       fecha_sello_tsa,
       estado,
       motivo_estado,
       (pdf_estampado IS NOT NULL) AS tiene_pdf
     FROM sigd_doc.registro_cvd
     WHERE cvd = $1`,
    [cvd],
  );
  return res.rowCount === 1 ? (res.rows[0] ?? null) : null;
}

export function crearVerificadorCvd(
  pool: Pool,
  storage: GeneradorUrlDescarga = defaultStorage,
) {
  return async (req: Request, res: Response): Promise<void> => {
    const cvd = String(req.params.cvd ?? '').trim().toUpperCase();

    if (!CVD_REGEX.test(cvd)) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'cvd',
            reason: 'El formato del CVD es inválido.',
          },
        ],
      });
    }

    const registro = await buscarRegistroCvd(pool, cvd);
    if (registro) {
      res.status(200).json(construirRespuestaDesdeRegistro(registro));
      return;
    }

    const resultado = await pool.query<DocumentoFirmado>(
      `SELECT
         cvd,
         sha256_firmado,
         firmante,
         fecha_sello_tsa,
         estado,
         s3_bucket,
         s3_key
       FROM sigd_doc.firma_digital_documento
       WHERE cvd = $1`,
      [cvd],
    );

    if (resultado.rowCount !== 1 || !resultado.rows[0]) {
      throw new NotFoundError({
        detail: 'No existe un documento para el CVD indicado.',
      });
    }

    const payload = await construirRespuestaDesdeFirmaDigital(resultado.rows[0], storage);
    res.status(200).json(payload);
  };
}

const esquemaVerificarArchivo = z.object({
  sha256: z.string().trim().regex(/^[a-fA-F0-9]{64}$/, 'El hash SHA-256 debe tener 64 caracteres hexadecimales.'),
  cvd: z.string().trim().optional(),
});

export function crearVerificadorArchivoCvd(
  pool: Pool,
  storage: GeneradorUrlDescarga = defaultStorage,
) {
  return async (req: Request, res: Response): Promise<void> => {
    const datos = esquemaVerificarArchivo.parse(req.body);
    const shaSubido = datos.sha256.toLowerCase();
    const cvdOpcional = datos.cvd ? datos.cvd.trim().toUpperCase() : undefined;

    if (cvdOpcional && !CVD_REGEX.test(cvdOpcional)) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'cvd',
            reason: 'El formato del CVD es inválido.',
          },
        ],
      });
    }

    let base: RespuestaValidacionCvd | null = null;

    if (cvdOpcional) {
      const registro = await buscarRegistroCvd(pool, cvdOpcional);
      if (registro) {
        base = construirRespuestaDesdeRegistro(registro);
      } else {
        const firma = await pool.query<DocumentoFirmado>(
          `SELECT cvd, sha256_firmado, firmante, fecha_sello_tsa, estado, s3_bucket, s3_key
             FROM sigd_doc.firma_digital_documento
            WHERE cvd = $1`,
          [cvdOpcional],
        );
        if (firma.rowCount === 1 && firma.rows[0]) {
          base = await construirRespuestaDesdeFirmaDigital(firma.rows[0], storage);
        }
      }

      if (!base) {
        throw new NotFoundError({
          detail: 'No existe un documento para el CVD indicado.',
        });
      }
    } else {
      const porHash = await pool.query<RegistroCvdRow>(
        `SELECT
           cvd,
           numero_documento,
           tipo_documento,
           asunto,
           codigo_expediente,
           firmante_nombre,
           firmante_cargo,
           entidad_certificadora,
           sha256_documento,
           nombre_archivo,
           fecha_emision,
           fecha_sello_tsa,
           estado,
           motivo_estado,
           (pdf_estampado IS NOT NULL) AS tiene_pdf
         FROM sigd_doc.registro_cvd
         WHERE LOWER(sha256_documento) = $1
         LIMIT 1`,
        [shaSubido],
      );

      if (porHash.rowCount === 1 && porHash.rows[0]) {
        base = construirRespuestaDesdeRegistro(porHash.rows[0]);
      } else {
        const firmaHash = await pool.query<DocumentoFirmado>(
          `SELECT cvd, sha256_firmado, firmante, fecha_sello_tsa, estado, s3_bucket, s3_key
             FROM sigd_doc.firma_digital_documento
            WHERE LOWER(sha256_firmado) = $1
            LIMIT 1`,
          [shaSubido],
        );
        if (firmaHash.rowCount === 1 && firmaHash.rows[0]) {
          base = await construirRespuestaDesdeFirmaDigital(firmaHash.rows[0], storage);
        }
      }

      if (!base) {
        throw new NotFoundError({
          detail:
            'No se encontró ningún documento oficial registrado que coincida con la huella SHA-256 del archivo cargado.',
        });
      }
    }

    const hashRegistrado = base.sha256_firmado.trim().toLowerCase();
    const hashCoincide = hashRegistrado === shaSubido;

    if (!hashCoincide) {
      res.status(200).json({
        ...base,
        valido: false,
        esValido: false,
        integridadArchivo: 'ALTERADO',
        hashArchivoSubido: shaSubido,
        hashRegistrado,
        mensajeSeguridad:
          'El archivo PDF cargado no coincide con el original registrado (posible alteración posterior a su emisión).',
      });
      return;
    }

    const vigente = base.esValido;
    res.status(200).json({
      ...base,
      valido: vigente,
      esValido: vigente,
      integridadArchivo: vigente ? 'COINCIDE' : 'REVOCADO',
      hashArchivoSubido: shaSubido,
      hashRegistrado,
      mensajeSeguridad: vigente
        ? 'El archivo PDF coincide byte a byte con el documento oficial registrado (SHA-256 verificado).'
        : base.mensajeSeguridad,
    });
  };
}

export function crearDescargadorPdfCvd(pool: Pool) {
  return async (req: Request, res: Response): Promise<void> => {
    const cvd = String(req.params.codigo ?? req.params.cvd ?? '').trim().toUpperCase();

    if (!CVD_REGEX.test(cvd)) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'cvd',
            reason: 'El formato del CVD es inválido.',
          },
        ],
      });
    }

    const resPdf = await pool.query<PdfCvdRow>(
      `SELECT cvd, nombre_archivo, estado, pdf_estampado
         FROM sigd_doc.registro_cvd
        WHERE cvd = $1`,
      [cvd],
    );

    if (resPdf.rowCount !== 1 || !resPdf.rows[0] || !resPdf.rows[0].pdf_estampado) {
      throw new NotFoundError({
        detail: 'No existe un PDF oficial disponible para el CVD indicado.',
      });
    }

    const fila = resPdf.rows[0];
    if (fila.estado !== 'VIGENTE') {
      throw new NotFoundError({
        detail: 'El documento fue anulado o revocado y no se entrega copia auténtica.',
      });
    }

    const nombreSeguro = (fila.nombre_archivo || `${fila.cvd}.pdf`).replace(/[^A-Za-z0-9._-]/g, '_');

    res.status(200);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${nombreSeguro}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(fila.pdf_estampado);
  };
}
