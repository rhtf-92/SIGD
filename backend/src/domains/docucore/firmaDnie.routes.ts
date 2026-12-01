import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { Pool } from 'pg';
import { z } from 'zod';
import { exigirRoles } from '../../core/auth/exigirRol.js';
import {
  DomainError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import { getRequestContext } from '../../shared/request-context/request-context.js';
import {
  emitirNotificacionCasillaPorExpediente,
  type TipoNotificacionCasilla,
} from '../identicore/casillaNotificacion.service.js';
import { registrarAuditoriaSistema } from '../organicore/seguridadAuditoria.routes.js';
import { TIPOS_DOCUMENTO_CVD } from './cvdRegistro.routes.js';
import { CvdStampService } from './cvdStamp.service.js';
import {
  inyectarFirmaCmsEnPdf,
  prepararPdfParaFirmaDnie,
  verificarCertificadoYFirmaDnie,
} from './padesPdf.service.js';

const MAX_PDF_BYTES = 8 * 1024 * 1024;
const SESSION_TTL_MS = 5 * 60 * 1000;

const esquemaPreparar = z.object({
  numeroDocumento: z
    .string()
    .trim()
    .min(3, 'El número de documento debe tener al menos 3 caracteres.')
    .max(120),
  tipoDocumento: z.enum(TIPOS_DOCUMENTO_CVD).default('RD'),
  asunto: z.string().trim().min(5, 'El asunto debe tener al menos 5 caracteres.').max(1000),
  codigoExpediente: z.string().trim().max(30).optional().nullable(),
  firmanteNombre: z
    .string()
    .trim()
    .min(3, 'El nombre del firmante es obligatorio.')
    .max(200),
  firmanteCargo: z
    .string()
    .trim()
    .min(2, 'El cargo del firmante es obligatorio.')
    .max(160),
  firmanteDni: z.string().trim().max(20).optional().nullable(),
  motivoFirma: z.string().trim().max(250).optional(),
  pdfBase64: z.string().optional(),
  nombreArchivo: z.string().trim().max(255).optional(),
});

const esquemaCompletar = z.object({
  sessionId: z.string().uuid('sessionId debe ser un UUID válido.'),
  signatureHex: z.string().trim().min(64, 'La firma CMS es obligatoria.'),
  certificatePem: z.string().trim().min(40, 'El certificado X.509 PEM es obligatorio.'),
  thumbprint: z.string().trim().max(128).optional(),
  signerDni: z.string().trim().max(20).optional().nullable(),
});

interface SesionFirmaDnie {
  sessionId: string;
  operadorId: string | null;
  cvd: string;
  datos: z.infer<typeof esquemaPreparar>;
  codigoExpediente: string | null;
  nombreArchivo: string;
  fechaEmisionIso: string;
  pdfPreparado: Buffer;
  contentsStart: number;
  contentsEnd: number;
  sha256ByteRange: string;
  expiraEnMs: number;
}

function manejar(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res).catch(next);
  };
}

function sanitizarWinAnsi(texto: string): string {
  return texto
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ');
}

function envolverLineas(texto: string, maxCaracteres: number): string[] {
  const limpio = sanitizarWinAnsi(texto).replace(/\s+/g, ' ').trim();
  if (!limpio) return [];
  const palabras = limpio.split(' ');
  const lineas: string[] = [];
  let actual = '';
  for (const palabra of palabras) {
    if (!actual) {
      actual = palabra;
    } else if (actual.length + 1 + palabra.length <= maxCaracteres) {
      actual = `${actual} ${palabra}`;
    } else {
      lineas.push(actual);
      actual = palabra;
    }
  }
  if (actual) lineas.push(actual);
  return lineas;
}

function decodificarPdfBase64(raw: string): Buffer {
  const limpio = raw.includes(',') ? (raw.split(',')[1] ?? '') : raw;
  const sinEspacios = limpio.replace(/\s+/g, '');
  if (!sinEspacios || !/^[A-Za-z0-9+/=]+$/.test(sinEspacios)) {
    throw new ValidationError({
      invalidParams: [{ name: 'pdfBase64', reason: 'El archivo PDF codificado en base64 es inválido.' }],
    });
  }
  const buf = Buffer.from(sinEspacios, 'base64');
  if (buf.length === 0 || buf.length > MAX_PDF_BYTES) {
    throw new ValidationError({
      invalidParams: [
        { name: 'pdfBase64', reason: 'El archivo PDF está vacío o supera el límite permitido de 8 MB.' },
      ],
    });
  }
  if (buf.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new ValidationError({
      invalidParams: [
        { name: 'pdfBase64', reason: 'El archivo cargado no corresponde a un documento PDF válido (%PDF-).' },
      ],
    });
  }
  return buf;
}

async function construirPdfBaseDnie(datos: {
  cvd: string;
  numeroDocumento: string;
  tipoDocumento: string;
  asunto: string;
  codigoExpediente: string | null;
  firmanteNombre: string;
  firmanteCargo: string;
  fechaEmisionIso: string;
}): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const pagina = pdf.addPage([595.28, 841.89]);
  const fontRegular = await pdf.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const left = 52;
  let y = 785;

  pagina.drawText('IESTP "SUIZA" - DOCUMENTO OFICIAL SUSCRITO CON FIRMA DIGITAL DNIe', {
    x: left,
    y,
    size: 10.5,
    font: fontBold,
    color: rgb(0.1, 0.25, 0.55),
  });
  y -= 24;

  pagina.drawText(sanitizarWinAnsi(`${datos.tipoDocumento} - ${datos.numeroDocumento}`), {
    x: left,
    y,
    size: 14,
    font: fontBold,
    color: rgb(0.08, 0.1, 0.14),
  });
  y -= 18;

  pagina.drawText(sanitizarWinAnsi(`CVD: ${datos.cvd}`), {
    x: left,
    y,
    size: 10,
    font: fontBold,
    color: rgb(0.2, 0.24, 0.3),
  });
  y -= 16;

  pagina.drawText(sanitizarWinAnsi(`Fecha de emision: ${datos.fechaEmisionIso}`), {
    x: left,
    y,
    size: 9.5,
    font: fontRegular,
    color: rgb(0.3, 0.34, 0.4),
  });
  y -= 14;

  if (datos.codigoExpediente) {
    pagina.drawText(sanitizarWinAnsi(`Expediente vinculado: ${datos.codigoExpediente}`), {
      x: left,
      y,
      size: 9.5,
      font: fontRegular,
      color: rgb(0.3, 0.34, 0.4),
    });
    y -= 14;
  }

  y -= 12;
  pagina.drawLine({
    start: { x: left, y },
    end: { x: 500, y },
    thickness: 1,
    color: rgb(0.8, 0.84, 0.9),
  });
  y -= 22;

  pagina.drawText('ASUNTO', {
    x: left,
    y,
    size: 9,
    font: fontBold,
    color: rgb(0.35, 0.4, 0.48),
  });
  y -= 16;

  for (const linea of envolverLineas(datos.asunto, 72)) {
    if (y < 160) break;
    pagina.drawText(linea, {
      x: left,
      y,
      size: 10.5,
      font: fontRegular,
      color: rgb(0.1, 0.12, 0.16),
    });
    y -= 15;
  }

  y -= 22;
  pagina.drawText('AUTORIDAD FIRMANTE:', {
    x: left,
    y,
    size: 9,
    font: fontBold,
    color: rgb(0.35, 0.4, 0.48),
  });
  y -= 16;

  pagina.drawText(sanitizarWinAnsi(datos.firmanteNombre), {
    x: left,
    y,
    size: 11,
    font: fontBold,
    color: rgb(0.1, 0.12, 0.16),
  });
  y -= 15;

  pagina.drawText(sanitizarWinAnsi(datos.firmanteCargo), {
    x: left,
    y,
    size: 10,
    font: fontRegular,
    color: rgb(0.25, 0.28, 0.34),
  });

  return Buffer.from(await pdf.save());
}

export function crearRouterFirmaDnie(pool: Pool): Router {
  const router = Router();
  const rolesGestion = exigirRoles('ADMINISTRADOR', 'DIRECTOR', 'SECRETARIO', 'ESPECIALISTA');
  const sesiones = new Map<string, SesionFirmaDnie>();

  function limpiarExpiradas() {
    const ahora = Date.now();
    for (const [id, sesion] of sesiones.entries()) {
      if (sesion.expiraEnMs <= ahora) {
        sesiones.delete(id);
      }
    }
  }

  router.post(
    '/preparar',
    rolesGestion,
    manejar(async (req, res) => {
      limpiarExpiradas();
      const datos = esquemaPreparar.parse(req.body);
      const ctx = getRequestContext();
      const operadorId =
        typeof res.locals['idOperador'] === 'string'
          ? res.locals['idOperador']
          : ctx?.usuario_id ?? null;

      const seqRes = await pool.query<{ seq: string }>(
        `SELECT nextval('sigd_doc.seq_registro_cvd')::text AS seq`,
      );
      const seqNum = Number(seqRes.rows[0]?.seq ?? 1);
      const anio = new Date().getFullYear();
      const sufijoHex = crypto.randomBytes(2).toString('hex').toUpperCase();
      const cvd = `CVD-${anio}-${datos.tipoDocumento}-${String(seqNum).padStart(6, '0')}-${sufijoHex}`;
      const fechaEmisionIso = new Date().toISOString();
      const codigoExpediente = datos.codigoExpediente?.trim() || null;

      const pdfBase = datos.pdfBase64
        ? decodificarPdfBase64(datos.pdfBase64)
        : await construirPdfBaseDnie({
            cvd,
            numeroDocumento: datos.numeroDocumento,
            tipoDocumento: datos.tipoDocumento,
            asunto: datos.asunto,
            codigoExpediente,
            firmanteNombre: datos.firmanteNombre,
            firmanteCargo: datos.firmanteCargo,
            fechaEmisionIso,
          });

      const portalPublico = process.env['PORTAL_PUBLICO_URL'] ?? 'http://localhost:5173';
      const pdfConCvd = await new CvdStampService(portalPublico).estampar(pdfBase, cvd);
      const preparado = await prepararPdfParaFirmaDnie(pdfConCvd, {
        cvd,
        firmanteNombre: datos.firmanteNombre,
        firmanteCargo: datos.firmanteCargo,
        firmanteDni: datos.firmanteDni ?? null,
        motivoFirma: datos.motivoFirma ?? `Aprobación y suscripción de ${datos.numeroDocumento}`,
        fechaIso: fechaEmisionIso,
      });

      const sessionId = crypto.randomUUID();
      const nombreArchivo = datos.nombreArchivo?.trim() || `${cvd}-firmado-dnie.pdf`;

      sesiones.set(sessionId, {
        sessionId,
        operadorId,
        cvd,
        datos,
        codigoExpediente,
        nombreArchivo,
        fechaEmisionIso,
        pdfPreparado: preparado.pdfPreparado,
        contentsStart: preparado.contentsStart,
        contentsEnd: preparado.contentsEnd,
        sha256ByteRange: preparado.sha256ByteRange,
        expiraEnMs: Date.now() + SESSION_TTL_MS,
      });

      res.status(200).json({
        sessionId,
        cvd,
        bytesToSignBase64: preparado.bytesToSign.toString('base64'),
        sha256ByteRange: preparado.sha256ByteRange,
        expiraEnSegundos: Math.floor(SESSION_TTL_MS / 1000),
      });
    }),
  );

  router.post(
    '/completar',
    rolesGestion,
    manejar(async (req, res) => {
      limpiarExpiradas();
      const datos = esquemaCompletar.parse(req.body);
      const ctx = getRequestContext();
      const operadorId =
        typeof res.locals['idOperador'] === 'string'
          ? res.locals['idOperador']
          : ctx?.usuario_id ?? null;

      const sesion = sesiones.get(datos.sessionId);
      if (!sesion) {
        throw new NotFoundError({
          detail: 'La sesión de firma DNIe no existe o ya fue consumida.',
        });
      }

      if (sesion.expiraEnMs <= Date.now()) {
        sesiones.delete(datos.sessionId);
        throw new DomainError({
          code: 'FIRMA_SESION_EXPIRADA',
          message: 'La sesión de firma DNIe expiró. Vuelve a iniciar la firma.',
          detail: 'El tiempo máximo de 5 minutos para completar la firma con DNIe ha expirado.',
        });
      }

      if (sesion.operadorId && operadorId && sesion.operadorId !== operadorId) {
        throw new ForbiddenError({
          detail: 'La sesión de firma DNIe pertenece a otro usuario autenticado.',
        });
      }

      let infoCert;
      try {
        infoCert = verificarCertificadoYFirmaDnie({
          certificatePem: datos.certificatePem,
          signatureHex: datos.signatureHex,
          sha256ByteRange: sesion.sha256ByteRange,
        });
      } catch (err) {
        throw new ValidationError({
          message: err instanceof Error ? err.message : 'Certificado o firma CMS inválidos.',
          invalidParams: [
            {
              name: 'signatureHex',
              reason: err instanceof Error ? err.message : 'La firma CMS no superó la verificación.',
            },
          ],
        });
      }

      let inyectado;
      try {
        inyectado = inyectarFirmaCmsEnPdf(
          sesion.pdfPreparado,
          sesion.contentsStart,
          sesion.contentsEnd,
          datos.signatureHex,
        );
      } catch (err) {
        throw new ValidationError({
          message: err instanceof Error ? err.message : 'No se pudo incrustar la firma en el PDF.',
          invalidParams: [
            {
              name: 'signatureHex',
              reason: err instanceof Error ? err.message : 'Firma CMS incompatible con /Contents.',
            },
          ],
        });
      }

      sesiones.delete(datos.sessionId);

      const firmanteFinal = sesion.datos.firmanteNombre || infoCert.commonName;
      const entidadCertificadora = infoCert.issuerCn
        ? `DNIe / ${infoCert.issuerCn}`.slice(0, 160)
        : 'DNIe RENIEC';

      const { rows } = await pool.query<{
        cvd_id: string;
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
        tamano_bytes: number | null;
        fecha_emision: Date | string;
        fecha_sello_tsa: Date | string;
        estado: string;
        motivo_estado: string | null;
        tiene_pdf: boolean;
        creado_en: Date | string;
      }>(
        `INSERT INTO sigd_doc.registro_cvd (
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
           tamano_bytes,
           pdf_estampado,
           fecha_emision,
           fecha_sello_tsa,
           estado,
           emitido_por
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $13, 'VIGENTE', $14)
         RETURNING
           cvd_id,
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
           tamano_bytes,
           fecha_emision,
           fecha_sello_tsa,
           estado,
           motivo_estado,
           (pdf_estampado IS NOT NULL) AS tiene_pdf,
           creado_en`,
        [
          sesion.cvd,
          sesion.datos.numeroDocumento,
          sesion.datos.tipoDocumento,
          sesion.datos.asunto,
          sesion.codigoExpediente,
          firmanteFinal,
          sesion.datos.firmanteCargo,
          entidadCertificadora,
          inyectado.sha256PdfFirmado,
          sesion.nombreArchivo,
          inyectado.pdfFirmado.length,
          inyectado.pdfFirmado,
          sesion.fechaEmisionIso,
          operadorId,
        ],
      );

      const fila = rows[0]!;

      if (sesion.codigoExpediente) {
        // Si el expediente vinculado está en EN_FIRMA, avanzar automáticamente a RESUELTO.
        if (operadorId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(operadorId)) {
          try {
            const expEstadoRes = await pool.query<{ expediente_id: string; estado: string }>(
              `SELECT e.expediente_id, COALESCE(ea.estado_nuevo, e.estado) AS estado
                 FROM sigd_tra.expediente e
                 LEFT JOIN sigd_rut.estado_actual_expediente ea ON ea.expediente_id = e.expediente_id
                WHERE e.codigo_expediente = $1
                LIMIT 1`,
              [sesion.codigoExpediente],
            );
            const expFila = expEstadoRes.rows[0];
            if (expFila?.estado === 'EN_FIRMA') {
              await pool.query(
                `INSERT INTO sigd_rut.movimiento_tramite
                   (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
                 VALUES ($1::uuid, 'EN_FIRMA', 'FIRMA', 'RESUELTO', $2::uuid, jsonb_build_object('resumen', $3::text, 'cvd', $4::text))`,
                [
                  expFila.expediente_id,
                  operadorId,
                  `Documento ${sesion.datos.numeroDocumento} firmado digitalmente con DNIe (CVD ${sesion.cvd}).`,
                  sesion.cvd,
                ],
              );
            }
          } catch (errTrans) {
            console.warn('[dnie->rutadoc]', errTrans instanceof Error ? errTrans.message : errTrans);
          }
        }

        const mapaTipoCvd: Record<
          (typeof TIPOS_DOCUMENTO_CVD)[number],
          { tipoCategoria: TipoNotificacionCasilla; tipoActo: string }
        > = {
          RD: { tipoCategoria: 'RESOLUCION', tipoActo: 'Resolución Directoral (Firmada DNIe)' },
          OFICIO: { tipoCategoria: 'OFICIO', tipoActo: 'Oficio Institucional (Firmado DNIe)' },
          INF: { tipoCategoria: 'INFORME', tipoActo: 'Informe Técnico (Firmado DNIe)' },
          CERT: { tipoCategoria: 'CONSTANCIA', tipoActo: 'Certificado Oficial (Firmado DNIe)' },
          CONST: { tipoCategoria: 'CONSTANCIA', tipoActo: 'Constancia Oficial (Firmada DNIe)' },
          MEMO: { tipoCategoria: 'OFICIO', tipoActo: 'Memorando Institucional (Firmado DNIe)' },
          ACTA: { tipoCategoria: 'OTRO', tipoActo: 'Acta Institucional (Firmada DNIe)' },
          OTRO: { tipoCategoria: 'OTRO', tipoActo: 'Documento Firmado con DNIe' },
        };
        const cfg = mapaTipoCvd[sesion.datos.tipoDocumento];
        const tamanoFormateado =
          inyectado.pdfFirmado.length >= 1024 * 1024
            ? `${(inyectado.pdfFirmado.length / (1024 * 1024)).toFixed(2)} MB`
            : `${Math.max(1, Math.round(inyectado.pdfFirmado.length / 1024))} KB`;

        void emitirNotificacionCasillaPorExpediente(pool, {
          codigoExpediente: sesion.codigoExpediente,
          tipoCategoria: cfg.tipoCategoria,
          tipoActo: cfg.tipoActo,
          prioridad: sesion.datos.tipoDocumento === 'RD' ? 'ALTA' : 'NORMAL',
          numeroDocumento: sesion.datos.numeroDocumento,
          asunto: sesion.datos.asunto,
          unidadEmisora: sesion.datos.firmanteCargo,
          resumenLegal: `Documento ${sesion.datos.numeroDocumento} firmado digitalmente con DNIe/X.509 (${infoCert.commonName}) y registrado con CVD ${sesion.cvd}.`,
          cvd: sesion.cvd,
          hashSha256: inyectado.sha256PdfFirmado,
          documentoUrl: `/api/v1/validador/cvd/${encodeURIComponent(sesion.cvd)}/pdf`,
          nombreArchivoPdf: sesion.nombreArchivo,
          tamanoArchivo: tamanoFormateado,
          plazoImpugnacionDiasHabiles: sesion.datos.tipoDocumento === 'RD' ? 15 : null,
          firmantes: [
            {
              nombre: infoCert.commonName || firmanteFinal,
              cargo: sesion.datos.firmanteCargo,
              fechaFirma: sesion.fechaEmisionIso,
              entidadCertificadora,
            },
          ],
        }).catch((err) => console.error('[dnie->casilla]', err));
      }

      await registrarAuditoriaSistema(pool, {
        esquema: 'sigd_doc',
        tabla: 'registro_cvd',
        operacion: 'INSERT',
        usuarioId: operadorId,
        datosDespues: {
          cvd: sesion.cvd,
          tipoFirma: 'PADES_BES_DNIE',
          numeroDocumento: sesion.datos.numeroDocumento,
          sha256: inyectado.sha256PdfFirmado,
          certificadoSerial: infoCert.serialNumber,
          certificadoCommonName: infoCert.commonName,
          dniCertificado: infoCert.dni ?? datos.signerDni ?? null,
        },
      }).catch(() => undefined);

      res.status(201).json({
        registro: {
          cvdId: fila.cvd_id,
          cvd: fila.cvd,
          numeroDocumento: fila.numero_documento,
          tipoDocumento: fila.tipo_documento,
          asunto: fila.asunto,
          codigoExpediente: fila.codigo_expediente,
          firmanteNombre: fila.firmante_nombre,
          firmanteCargo: fila.firmante_cargo,
          entidadCertificadora: fila.entidad_certificadora,
          sha256Documento: (fila.sha256_documento ?? '').trim().toLowerCase(),
          nombreArchivo: fila.nombre_archivo,
          tamanoBytes: fila.tamano_bytes,
          fechaEmision: fila.fecha_emision,
          fechaSelloTsa: fila.fecha_sello_tsa,
          estado: fila.estado,
          motivoEstado: fila.motivo_estado,
          tienePdf: Boolean(fila.tiene_pdf),
          urlVerificacion: `/validador-cvd?cvd=${encodeURIComponent(fila.cvd)}`,
          urlDescargaPdf: fila.tiene_pdf
            ? `/api/v1/validador/cvd/${encodeURIComponent(fila.cvd)}/pdf`
            : null,
          creadoEn: fila.creado_en,
        },
        firmaDnie: {
          formato: 'PAdES-BES (adbe.pkcs7.detached)',
          certificadoCommonName: infoCert.commonName,
          certificadoEmisor: infoCert.issuerCn,
          dniCertificado: infoCert.dni ?? datos.signerDni ?? null,
          numeroSerie: infoCert.serialNumber,
          huellaCertificadoSha256: infoCert.fingerprint256,
          thumbprint: datos.thumbprint ?? null,
          vigenteHasta: infoCert.validTo,
        },
        urlVerificacion: `/validador-cvd?cvd=${encodeURIComponent(fila.cvd)}`,
        urlDescargaPdf: `/api/v1/validador/cvd/${encodeURIComponent(fila.cvd)}/pdf`,
      });
    }),
  );

  return router;
}

export default crearRouterFirmaDnie;
