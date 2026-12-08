import crypto from 'node:crypto';
import { ValidationError } from '../domain/errors/index.js';
import { validarMagicBytes } from '../../core/storage/s3-storage.service.js';

export const MIN_PDF_ESCANEADO_BYTES = 200;
export const MAX_PDF_ESCANEADO_BYTES = 15 * 1024 * 1024;

export interface PdfEscaneadoValidado {
  buffer: Buffer;
  sha256: string;
  tamanoBytes: number;
}

/**
 * Decodifica un PDF escaneado enviado en Base64 (crudo o data URI),
 * verifica cabecera real `%PDF-`, tamaño mínimo/máximo y calcula SHA-256.
 */
export function decodificarValidarPdfEscaneadoB64(
  pdfB64: string,
  nombreCampo: string = 'pdf_escaneado_b64',
): PdfEscaneadoValidado {
  if (typeof pdfB64 !== 'string' || pdfB64.trim().length === 0) {
    throw new ValidationError({
      message: 'El contenido PDF escaneado es obligatorio.',
      invalidParams: [{ name: nombreCampo, reason: 'Contenido Base64 vacío' }],
    });
  }

  const sinPrefijo = pdfB64.trim().replace(/^data:application\/pdf;base64,/i, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(sinPrefijo) || sinPrefijo.length % 4 !== 0) {
    throw new ValidationError({
      message: 'El PDF escaneado no posee codificación Base64 válida.',
      invalidParams: [{ name: nombreCampo, reason: 'Codificación Base64 inválida' }],
    });
  }

  const buffer = Buffer.from(sinPrefijo, 'base64');
  if (buffer.length < MIN_PDF_ESCANEADO_BYTES) {
    throw new ValidationError({
      message: `El PDF escaneado debe tener al menos ${MIN_PDF_ESCANEADO_BYTES} bytes.`,
      invalidParams: [{ name: nombreCampo, reason: `Tamaño insuficiente (${buffer.length} bytes)` }],
    });
  }

  if (buffer.length > MAX_PDF_ESCANEADO_BYTES) {
    throw new ValidationError({
      message: 'El PDF escaneado excede el máximo permitido de 15 MB.',
      invalidParams: [{ name: nombreCampo, reason: `Excede 15 MB (${buffer.length} bytes)` }],
    });
  }

  if (!validarMagicBytes(buffer, 'PDF')) {
    throw new ValidationError({
      message: 'El archivo adjunto no es un PDF válido (%PDF- requerido).',
      invalidParams: [{ name: nombreCampo, reason: 'Magic bytes %PDF- ausentes' }],
    });
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex').toLowerCase();
  return {
    buffer,
    sha256,
    tamanoBytes: buffer.length,
  };
}
