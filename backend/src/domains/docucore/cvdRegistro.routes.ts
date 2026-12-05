import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { Pool } from 'pg';
import { z } from 'zod';
import { exigirRoles } from '../../core/auth/exigirRol.js';
import {
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import { getRequestContext } from '../../shared/request-context/request-context.js';
import { registrarAuditoriaSistema } from '../organicore/seguridadAuditoria.routes.js';
import { CvdStampService } from './cvdStamp.service.js';
import {
  emitirNotificacionCasillaPorExpediente,
  type TipoNotificacionCasilla,
} from '../identicore/casillaNotificacion.service.js';

export const TIPOS_DOCUMENTO_CVD = [
  'RD',
  'CERT',
  'CONST',
  'OFICIO',
  'MEMO',
  'INF',
  'ACTA',
  'OTRO',
] as const;

export const ESTADOS_CVD = ['VIGENTE', 'ANULADO', 'REVOCADO'] as const;

const MAX_PDF_BYTES = 8 * 1024 * 1024;
const CVD_REGEX = /^CVD-[A-Z0-9-]{6,36}$/;

const esquemaConsulta = z.object({
  busqueda: z.string().trim().max(120).optional(),
  estado: z.enum(['VIGENTE', 'ANULADO', 'REVOCADO', 'TODOS']).default('TODOS'),
  tipoDocumento: z.enum([...TIPOS_DOCUMENTO_CVD, 'TODOS']).default('TODOS'),
  pagina: z.coerce.number().int().positive().default(1),
  porPagina: z.coerce.number().int().min(5).max(100).default(20),
});

const esquemaEmitir = z.object({
  numeroDocumento: z.string().trim().min(3, 'El número de documento debe tener al menos 3 caracteres.').max(120),
  tipoDocumento: z.enum(TIPOS_DOCUMENTO_CVD).default('RD'),
  asunto: z.string().trim().min(5, 'El asunto debe tener al menos 5 caracteres.').max(1000),
  codigoExpediente: z.string().trim().max(30).optional().nullable(),
  firmanteNombre: z.string().trim().min(3, 'El nombre del firmante es obligatorio.').max(200),
  firmanteCargo: z.string().trim().min(2, 'El cargo del firmante es obligatorio.').max(160),
  entidadCertificadora: z
    .string()
    .trim()
    .min(2)
    .max(160)
    .optional()
    .default('Emision Digital Institucional'),
  pdfBase64: z.string().optional(),
  nombreArchivo: z.string().trim().max(255).optional(),
});

const esquemaEstado = z
  .object({
    estado: z.enum(ESTADOS_CVD),
    motivoEstado: z.string().trim().max(500).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.estado !== 'VIGENTE' && (!val.motivoEstado || val.motivoEstado.trim().length < 5)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['motivoEstado'],
        message: 'Debe indicar un motivo de al menos 5 caracteres para anular o revocar un CVD.',
      });
    }
  });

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

async function construirPdfBase(datos: {
  cvd: string;
  numeroDocumento: string;
  tipoDocumento: string;
  asunto: string;
  codigoExpediente: string | null;
  firmanteNombre: string;
  firmanteCargo: string;
  entidadCertificadora: string;
  fechaEmisionIso: string;
}): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const pagina = pdf.addPage([595.28, 841.89]);
  const fontRegular = await pdf.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const left = 52;
  let y = 785;

  pagina.drawText('DOCUMENTO ELECTRONICO CON CODIGO DE VERIFICACION DIGITAL', {
    x: left,
    y,
    size: 11,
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

  for (const linea of envolverLineas(datos.asunto, 74)) {
    if (y < 140) break;
    pagina.drawText(linea, {
      x: left,
      y,
      size: 10.5,
      font: fontRegular,
      color: rgb(0.1, 0.12, 0.16),
    });
    y -= 15;
  }

  y -= 24;
  pagina.drawText('SUSCRITO DIGITALMENTE POR:', {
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
  y -= 14;

  pagina.drawText(sanitizarWinAnsi(`Entidad certificadora: ${datos.entidadCertificadora}`), {
    x: left,
    y,
    size: 9,
    font: fontRegular,
    color: rgb(0.35, 0.38, 0.44),
  });

  return Buffer.from(await pdf.save());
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
        {
          name: 'pdfBase64',
          reason: 'El archivo PDF está vacío o supera el límite permitido de 8 MB.',
        },
      ],
    });
  }
  if (buf.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new ValidationError({
      invalidParams: [
        {
          name: 'pdfBase64',
          reason: 'El archivo cargado no corresponde a un documento PDF válido (%PDF-).',
        },
      ],
    });
  }
  return buf;
}

interface FilaRegistroListado {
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
  total?: string;
}

function mapearRegistro(fila: FilaRegistroListado) {
  return {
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
  };
}

export function crearRouterCvdRegistro(pool: Pool): Router {
  const router = Router();
  const rolesGestion = exigirRoles('ADMINISTRADOR', 'DIRECTOR', 'SECRETARIO', 'ESPECIALISTA');
  const rolesEstado = exigirRoles('ADMINISTRADOR', 'DIRECTOR');

  router.get(
    '/registros',
    rolesGestion,
    manejar(async (req, res) => {
      const params = esquemaConsulta.parse(req.query);
      const filtros: string[] = ['1=1'];
      const valores: unknown[] = [];

      if (params.estado !== 'TODOS') {
        valores.push(params.estado);
        filtros.push(`estado = $${valores.length}`);
      }
      if (params.tipoDocumento !== 'TODOS') {
        valores.push(params.tipoDocumento);
        filtros.push(`tipo_documento = $${valores.length}`);
      }
      if (params.busqueda) {
        valores.push(`%${params.busqueda}%`);
        filtros.push(
          `(cvd ILIKE $${valores.length} OR numero_documento ILIKE $${valores.length} OR asunto ILIKE $${valores.length} OR COALESCE(codigo_expediente, '') ILIKE $${valores.length} OR firmante_nombre ILIKE $${valores.length})`,
        );
      }

      const offset = (params.pagina - 1) * params.porPagina;
      valores.push(params.porPagina);
      const limiteParam = `$${valores.length}`;
      valores.push(offset);
      const offsetParam = `$${valores.length}`;

      const { rows } = await pool.query<FilaRegistroListado>(
        `SELECT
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
           creado_en,
           COUNT(*) OVER ()::text AS total
         FROM sigd_doc.registro_cvd
         WHERE ${filtros.join(' AND ')}
         ORDER BY creado_en DESC
         LIMIT ${limiteParam} OFFSET ${offsetParam}`,
        valores,
      );

      const total = rows.length > 0 ? Number(rows[0]?.total ?? 0) : 0;
      res.status(200).json({
        total,
        pagina: params.pagina,
        porPagina: params.porPagina,
        registros: rows.map(mapearRegistro),
      });
    }),
  );

  router.post(
    '/emitir',
    rolesGestion,
    manejar(async (req, res) => {
      const datos = esquemaEmitir.parse(req.body);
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
      const portalPublico =
        process.env['PORTAL_PUBLICO_URL'] ?? 'http://localhost:5173';
      const stamper = new CvdStampService(portalPublico);

      const codigoExpLimpio = datos.codigoExpediente?.trim() || null;

      let pdfBase: Buffer;
      if (datos.pdfBase64) {
        pdfBase = decodificarPdfBase64(datos.pdfBase64);
      } else {
        pdfBase = await construirPdfBase({
          cvd,
          numeroDocumento: datos.numeroDocumento,
          tipoDocumento: datos.tipoDocumento,
          asunto: datos.asunto,
          codigoExpediente: codigoExpLimpio,
          firmanteNombre: datos.firmanteNombre,
          firmanteCargo: datos.firmanteCargo,
          entidadCertificadora: datos.entidadCertificadora,
          fechaEmisionIso,
        });
      }

      const pdfEstampado = await stamper.estampar(pdfBase, cvd);
      const sha256 = crypto
        .createHash('sha256')
        .update(pdfEstampado)
        .digest('hex')
        .toLowerCase();

      const nombreArchivo =
        datos.nombreArchivo?.trim() || `${cvd}.pdf`;

      const { rows } = await pool.query<FilaRegistroListado>(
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
          cvd,
          datos.numeroDocumento,
          datos.tipoDocumento,
          datos.asunto,
          codigoExpLimpio,
          datos.firmanteNombre,
          datos.firmanteCargo,
          datos.entidadCertificadora,
          sha256,
          nombreArchivo,
          pdfEstampado.length,
          pdfEstampado,
          fechaEmisionIso,
          operadorId,
        ],
      );

      const registro = rows[0]!;
      await registrarAuditoriaSistema(pool, {
        esquema: 'sigd_doc',
        tabla: 'registro_cvd',
        operacion: 'INSERT',
        usuarioId: operadorId,
        datosDespues: {
          cvd,
          numeroDocumento: datos.numeroDocumento,
          tipoDocumento: datos.tipoDocumento,
          sha256,
          estado: 'VIGENTE',
        },
      }).catch(() => undefined);

      if (codigoExpLimpio) {
        const mapaTipoCvd: Record<
          (typeof TIPOS_DOCUMENTO_CVD)[number],
          { tipoCategoria: TipoNotificacionCasilla; tipoActo: string }
        > = {
          RD: { tipoCategoria: 'RESOLUCION', tipoActo: 'Resolución Directoral' },
          OFICIO: { tipoCategoria: 'OFICIO', tipoActo: 'Oficio Institucional' },
          INF: { tipoCategoria: 'INFORME', tipoActo: 'Informe Técnico' },
          CERT: { tipoCategoria: 'CONSTANCIA', tipoActo: 'Certificado Oficial' },
          CONST: { tipoCategoria: 'CONSTANCIA', tipoActo: 'Constancia Oficial' },
          MEMO: { tipoCategoria: 'OFICIO', tipoActo: 'Memorando Institucional' },
          ACTA: { tipoCategoria: 'OTRO', tipoActo: 'Acta Institucional' },
          OTRO: { tipoCategoria: 'OTRO', tipoActo: 'Documento Electrónico con CVD' },
        };
        const cfgCvd = mapaTipoCvd[datos.tipoDocumento];
        const tamanoFormateado =
          pdfEstampado.length >= 1024 * 1024
            ? `${(pdfEstampado.length / (1024 * 1024)).toFixed(2)} MB`
            : `${Math.max(1, Math.round(pdfEstampado.length / 1024))} KB`;

        void emitirNotificacionCasillaPorExpediente(pool, {
          codigoExpediente: codigoExpLimpio,
          tipoCategoria: cfgCvd.tipoCategoria,
          tipoActo: cfgCvd.tipoActo,
          prioridad: datos.tipoDocumento === 'RD' ? 'ALTA' : 'NORMAL',
          numeroDocumento: datos.numeroDocumento,
          asunto: datos.asunto,
          unidadEmisora: datos.firmanteCargo,
          resumenLegal: `Se ha emitido el documento ${datos.numeroDocumento} (${cfgCvd.tipoActo}) con Código de Verificación Digital ${cvd}.`,
          cvd,
          hashSha256: sha256,
          documentoUrl: `/api/v1/validador/cvd/${encodeURIComponent(cvd)}/pdf`,
          nombreArchivoPdf: nombreArchivo,
          tamanoArchivo: tamanoFormateado,
          plazoImpugnacionDiasHabiles: datos.tipoDocumento === 'RD' ? 15 : null,
          firmantes: [
            {
              nombre: datos.firmanteNombre,
              cargo: datos.firmanteCargo,
              fechaFirma: fechaEmisionIso,
              entidadCertificadora: datos.entidadCertificadora,
            },
          ],
        }).catch((err) => console.error('[cvd->casilla]', err));
      }

      res.status(201).json({
        registro: mapearRegistro(registro),
        urlVerificacion: `/validador-cvd?cvd=${encodeURIComponent(cvd)}`,
        urlDescargaPdf: `/api/v1/validador/cvd/${encodeURIComponent(cvd)}/pdf`,
      });
    }),
  );

  router.patch(
    '/registros/:cvd/estado',
    rolesEstado,
    manejar(async (req, res) => {
      const cvd = String(req.params.cvd ?? '').trim().toUpperCase();
      if (!CVD_REGEX.test(cvd)) {
        throw new ValidationError({
          invalidParams: [{ name: 'cvd', reason: 'El formato del CVD es inválido.' }],
        });
      }

      const datos = esquemaEstado.parse(req.body);
      const ctx = getRequestContext();
      const operadorId =
        typeof res.locals['idOperador'] === 'string'
          ? res.locals['idOperador']
          : ctx?.usuario_id ?? null;

      const previoRes = await pool.query<{ estado: string; motivo_estado: string | null }>(
        `SELECT estado, motivo_estado FROM sigd_doc.registro_cvd WHERE cvd = $1`,
        [cvd],
      );
      if (previoRes.rowCount !== 1 || !previoRes.rows[0]) {
        throw new NotFoundError({
          detail: 'No existe un registro para el CVD indicado.',
        });
      }

      const motivoFinal =
        datos.estado === 'VIGENTE'
          ? datos.motivoEstado?.trim() || null
          : datos.motivoEstado?.trim() || null;

      const { rows } = await pool.query<FilaRegistroListado>(
        `UPDATE sigd_doc.registro_cvd
            SET estado = $2,
                motivo_estado = $3,
                actualizado_en = now()
          WHERE cvd = $1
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
        [cvd, datos.estado, motivoFinal],
      );

      await registrarAuditoriaSistema(pool, {
        esquema: 'sigd_doc',
        tabla: 'registro_cvd',
        operacion: 'UPDATE',
        usuarioId: operadorId,
        datosAntes: previoRes.rows[0],
        datosDespues: { estado: datos.estado, motivoEstado: motivoFinal },
      }).catch(() => undefined);

      res.status(200).json({
        registro: mapearRegistro(rows[0]!),
      });
    }),
  );

  return router;
}

export default crearRouterCvdRegistro;
