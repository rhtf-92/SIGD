import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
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
  extraerInfoCertificadoX509,
  formatearFechaHoraPeru,
  inyectarFirmaCmsEnPdf,
  prepararPdfParaFirmaDnie,
  sanitizarWinAnsi,
  verificarCertificadoYFirmaDnie,
  type InfoCertificadoX509,
} from './padesPdf.service.js';

const MAX_PDF_BYTES = 8 * 1024 * 1024;
const SESSION_TTL_MS = 5 * 60 * 1000;

let logoInstitucionalCache: Buffer | null | undefined;

function cargarLogoInstitucional(): Buffer | null {
  if (logoInstitucionalCache !== undefined) {
    return logoInstitucionalCache;
  }
  const candidatos = [
    process.env['FRONTEND_DIST_DIR'] ? path.join(process.env['FRONTEND_DIST_DIR'], 'img', 'logo.jpg') : '',
    path.resolve(process.cwd(), 'assets', 'logo-iestp-suiza.jpg'),
    path.resolve(process.cwd(), 'backend', 'assets', 'logo-iestp-suiza.jpg'),
    path.resolve(process.cwd(), 'frontend', 'dist', 'img', 'logo.jpg'),
    path.resolve(process.cwd(), '..', 'frontend', 'public', 'img', 'logo.jpg'),
    path.resolve(process.cwd(), 'frontend', 'public', 'img', 'logo.jpg'),
  ].filter(Boolean);

  for (const ruta of candidatos) {
    try {
      if (fs.existsSync(ruta)) {
        logoInstitucionalCache = fs.readFileSync(ruta);
        return logoInstitucionalCache;
      }
    } catch {
      // Continuar con la siguiente ruta candidata.
    }
  }
  logoInstitucionalCache = null;
  return null;
}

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
  certificatePem: z.string().trim().max(16384).optional(),
  certificadoThumbprint: z.string().trim().max(128).optional(),
  certificadoProveedor: z.string().trim().max(200).optional(),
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

function formatearFechaCortaPeru(fechaIso: string | null | undefined): string {
  if (!fechaIso) return 'Vigente';
  const fecha = new Date(fechaIso);
  if (Number.isNaN(fecha.getTime())) return 'Vigente';
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(fecha);
}

const ETIQUETAS_TIPO_DOC: Record<(typeof TIPOS_DOCUMENTO_CVD)[number], string> = {
  CONST: 'CONSTANCIA OFICIAL',
  RD: 'RESOLUCIÓN DIRECTORAL',
  CERT: 'CERTIFICADO OFICIAL',
  OFICIO: 'OFICIO INSTITUCIONAL',
  INF: 'INFORME TÉCNICO OFICIAL',
  MEMO: 'MEMORANDO INSTITUCIONAL',
  ACTA: 'ACTA INSTITUCIONAL',
  OTRO: 'DOCUMENTO ELECTRÓNICO OFICIAL',
};

function dibujarCeldaTabla(
  pagina: PDFPage,
  fontBold: PDFFont,
  fontRegular: PDFFont,
  x: number,
  yTop: number,
  etiqueta: string,
  valor: string,
  maxValorChars: number,
  valorBold = false,
): void {
  pagina.drawText(sanitizarWinAnsi(etiqueta), {
    x,
    y: yTop - 10,
    size: 6.5,
    font: fontBold,
    color: rgb(0.36, 0.42, 0.52),
  });
  const valorSeguro = sanitizarWinAnsi(valor).slice(0, maxValorChars);
  pagina.drawText(valorSeguro, {
    x,
    y: yTop - 21,
    size: 8.3,
    font: valorBold ? fontBold : fontRegular,
    color: rgb(0.08, 0.11, 0.17),
  });
}

export async function construirPdfBaseDnie(datos: {
  cvd: string;
  numeroDocumento: string;
  tipoDocumento: string;
  asunto: string;
  codigoExpediente: string | null;
  firmanteNombre: string;
  firmanteCargo: string;
  firmanteDni?: string | null;
  motivoFirma?: string | null;
  fechaEmisionIso: string;
  portalPublico?: string;
  solicitanteNombre?: string | null;
  solicitanteDni?: string | null;
  tramiteNombre?: string | null;
  certificadoInfo?: InfoCertificadoX509 | null;
}): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const pagina = pdf.addPage([595.28, 841.89]);
  const { width, height } = pagina.getSize();
  const fontRegular = await pdf.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const navy = rgb(0.06, 0.16, 0.33);
  const azul = rgb(0.11, 0.30, 0.58);
  const dorado = rgb(0.78, 0.58, 0.15);
  const textoOscuro = rgb(0.08, 0.11, 0.17);
  const textoGris = rgb(0.34, 0.40, 0.49);
  const esmeralda = rgb(0.06, 0.46, 0.43);

  // Zona útil izquierda: evita la franja derecha del código QR (x >= 519)
  const left = 44;
  const contentW = 462;
  const right = left + contentW;

  // 1. Franja institucional superior
  pagina.drawRectangle({ x: 0, y: height - 5, width, height: 5, color: navy });
  pagina.drawRectangle({ x: 0, y: height - 7, width, height: 2, color: dorado });

  // 2. Cabecera con escudo oficial IESTP Suiza
  const logoBytes = cargarLogoInstitucional();
  let logoImg: PDFImage | null = null;
  if (logoBytes) {
    try {
      logoImg = await pdf.embedJpg(logoBytes);
    } catch {
      try {
        logoImg = await pdf.embedPng(logoBytes);
      } catch {
        logoImg = null;
      }
    }
  }

  const textHeaderX = logoImg ? left + 56 : left;
  if (logoImg) {
    pagina.drawImage(logoImg, {
      x: left,
      y: 771,
      width: 48,
      height: 48,
    });
  }

  pagina.drawText(sanitizarWinAnsi('REPUBLICA DEL PERU  |  MINISTERIO DE EDUCACION  |  DRE UCAYALI'), {
    x: textHeaderX,
    y: 814,
    size: 6.8,
    font: fontBold,
    color: dorado,
  });
  pagina.drawText(sanitizarWinAnsi('INSTITUTO DE EDUCACION SUPERIOR TECNOLOGICO PUBLICO "SUIZA"'), {
    x: textHeaderX,
    y: 800,
    size: 10.2,
    font: fontBold,
    color: navy,
  });
  pagina.drawText(
    sanitizarWinAnsi('Pucallpa, Coronel Portillo, Ucayali  |  Sistema Integral de Gestion Documentaria (SIGD)'),
    {
      x: textHeaderX,
      y: 787,
      size: 7.7,
      font: fontRegular,
      color: textoGris,
    },
  );
  pagina.drawText(sanitizarWinAnsi('DOCUMENTO ELECTRONICO OFICIAL CON VALOR LEGAL (LEY N° 27269)'), {
    x: textHeaderX,
    y: 774,
    size: 7.2,
    font: fontBold,
    color: azul,
  });

  pagina.drawLine({
    start: { x: left, y: 762 },
    end: { x: right, y: 762 },
    thickness: 1.1,
    color: rgb(0.78, 0.83, 0.90),
  });

  // 3. Banner de título del documento
  const bannerY = 696;
  const bannerH = 56;
  pagina.drawRectangle({
    x: left,
    y: bannerY,
    width: contentW,
    height: bannerH,
    color: rgb(0.945, 0.965, 0.992),
    borderColor: rgb(0.76, 0.83, 0.92),
    borderWidth: 0.9,
  });
  pagina.drawRectangle({
    x: left,
    y: bannerY,
    width: 4.5,
    height: bannerH,
    color: navy,
  });

  const tipoUpper = datos.tipoDocumento.toUpperCase() as (typeof TIPOS_DOCUMENTO_CVD)[number];
  const etiquetaDoc = ETIQUETAS_TIPO_DOC[tipoUpper] ?? 'DOCUMENTO ELECTRÓNICO OFICIAL';
  pagina.drawText(sanitizarWinAnsi(etiquetaDoc), {
    x: left + 14,
    y: 737,
    size: 7.8,
    font: fontBold,
    color: azul,
  });
  pagina.drawText(sanitizarWinAnsi(datos.numeroDocumento).slice(0, 48), {
    x: left + 14,
    y: 719,
    size: 13.5,
    font: fontBold,
    color: navy,
  });
  pagina.drawText(sanitizarWinAnsi(`Codigo de Verificacion Digital (CVD): ${datos.cvd}`), {
    x: left + 14,
    y: 704,
    size: 8.3,
    font: fontBold,
    color: textoOscuro,
  });

  // 4. Tabla de metadatos oficiales (3 filas x 2 columnas)
  const tablaY = 602;
  const tablaH = 84;
  const midX = left + 232;
  pagina.drawRectangle({
    x: left,
    y: tablaY,
    width: contentW,
    height: tablaH,
    color: rgb(1, 1, 1),
    borderColor: rgb(0.80, 0.84, 0.90),
    borderWidth: 0.8,
  });
  pagina.drawLine({
    start: { x: midX, y: tablaY },
    end: { x: midX, y: tablaY + tablaH },
    thickness: 0.6,
    color: rgb(0.84, 0.88, 0.93),
  });
  pagina.drawLine({
    start: { x: left, y: tablaY + 56 },
    end: { x: right, y: tablaY + 56 },
    thickness: 0.6,
    color: rgb(0.84, 0.88, 0.93),
  });
  pagina.drawLine({
    start: { x: left, y: tablaY + 28 },
    end: { x: right, y: tablaY + 28 },
    thickness: 0.6,
    color: rgb(0.84, 0.88, 0.93),
  });

  dibujarCeldaTabla(
    pagina,
    fontBold,
    fontRegular,
    left + 10,
    tablaY + 84,
    'EXPEDIENTE VINCULADO (CUT)',
    datos.codigoExpediente ?? 'Emision directa institucional',
    36,
    true,
  );
  dibujarCeldaTabla(
    pagina,
    fontBold,
    fontRegular,
    midX + 10,
    tablaY + 84,
    'FECHA Y HORA DE EMISION',
    formatearFechaHoraPeru(datos.fechaEmisionIso),
    36,
  );
  dibujarCeldaTabla(
    pagina,
    fontBold,
    fontRegular,
    left + 10,
    tablaY + 56,
    'SOLICITANTE / ADMINISTRADO',
    datos.solicitanteNombre?.trim() || 'Interesado / Uso institucional',
    38,
  );
  dibujarCeldaTabla(
    pagina,
    fontBold,
    fontRegular,
    midX + 10,
    tablaY + 56,
    'DNI / DOC. DEL SOLICITANTE',
    datos.solicitanteDni?.trim() || 'No consignado',
    34,
  );
  dibujarCeldaTabla(
    pagina,
    fontBold,
    fontRegular,
    left + 10,
    tablaY + 28,
    'PROCEDIMIENTO / TRAMITE',
    datos.tramiteNombre?.trim() || etiquetaDoc,
    38,
  );
  dibujarCeldaTabla(
    pagina,
    fontBold,
    fontRegular,
    midX + 10,
    tablaY + 28,
    'SEDE / JURISDICCION',
    'Pucallpa - Coronel Portillo, Ucayali',
    36,
  );

  // 5. Sección I: ASUNTO
  pagina.drawText('I. ASUNTO', {
    x: left,
    y: 582,
    size: 8.8,
    font: fontBold,
    color: navy,
  });
  pagina.drawLine({
    start: { x: left, y: 577 },
    end: { x: right, y: 577 },
    thickness: 0.7,
    color: navy,
  });
  pagina.drawRectangle({
    x: left,
    y: 530,
    width: contentW,
    height: 43,
    color: rgb(0.975, 0.982, 0.992),
    borderColor: rgb(0.84, 0.88, 0.93),
    borderWidth: 0.6,
  });
  pagina.drawRectangle({ x: left, y: 530, width: 3, height: 43, color: azul });

  const lineasAsunto = envolverLineas(datos.asunto, 68).slice(0, 3);
  let yAsunto = 561;
  for (const linea of lineasAsunto) {
    pagina.drawText(linea, {
      x: left + 10,
      y: yAsunto,
      size: 9.2,
      font: fontBold,
      color: textoOscuro,
    });
    yAsunto -= 12;
  }

  // 6. Sección II: DISPOSICIÓN Y CONSTANCIA OFICIAL
  pagina.drawText('II. DISPOSICION Y CONSTANCIA OFICIAL', {
    x: left,
    y: 511,
    size: 8.8,
    font: fontBold,
    color: navy,
  });
  pagina.drawLine({
    start: { x: left, y: 506 },
    end: { x: right, y: 506 },
    thickness: 0.7,
    color: navy,
  });

  const motivoTexto =
    datos.motivoFirma?.trim() || 'Aprobacion y suscripcion digital oficial con DNIe';
  const cuerpoFormal =
    `El Instituto de Educacion Superior Tecnologico Publico "Suiza" emite el presente documento electronico ` +
    `${datos.codigoExpediente ? `en atencion al expediente ${datos.codigoExpediente}` : 'de caracter oficial'}` +
    `${datos.solicitanteNombre ? `, a favor de ${datos.solicitanteNombre.trim()}` : ''}` +
    `${datos.solicitanteDni ? ` (DNI N° ${datos.solicitanteDni.trim()})` : ''}. ` +
    `Motivo de suscripcion: ${motivoTexto}. Validez legal garantizada conforme a la Ley N° 27269 y el D.S. N° 070-2013-PCM.`;

  let yCuerpo = 491;
  for (const linea of envolverLineas(cuerpoFormal, 84).slice(0, 5)) {
    pagina.drawText(linea, {
      x: left,
      y: yCuerpo,
      size: 8.8,
      font: fontRegular,
      color: textoOscuro,
    });
    yCuerpo -= 13;
  }

  // 7. Sección III: AUTORIDAD EMISORA
  pagina.drawText('III. AUTORIDAD EMISORA', {
    x: left,
    y: 418,
    size: 8.8,
    font: fontBold,
    color: navy,
  });
  pagina.drawLine({
    start: { x: left, y: 413 },
    end: { x: right, y: 413 },
    thickness: 0.7,
    color: navy,
  });
  pagina.drawRectangle({
    x: left,
    y: 374,
    width: contentW,
    height: 34,
    color: rgb(0.975, 0.982, 0.992),
    borderColor: rgb(0.84, 0.88, 0.93),
    borderWidth: 0.6,
  });
  pagina.drawText(sanitizarWinAnsi(datos.firmanteNombre).slice(0, 68), {
    x: left + 12,
    y: 394,
    size: 10,
    font: fontBold,
    color: navy,
  });
  pagina.drawText(
    sanitizarWinAnsi(`${datos.firmanteCargo}  |  IESTP "Suiza" - Pucallpa`).slice(0, 82),
    {
      x: left + 12,
      y: 381,
      size: 8.3,
      font: fontRegular,
      color: textoGris,
    },
  );

  // 8. Sección IV: DATOS DEL CERTIFICADO DIGITAL ESCANEADO (DNIe - RENIEC)
  const cert = datos.certificadoInfo ?? null;
  const esReniec = cert?.esReniec ?? false;
  const dniCert = cert?.dni ?? datos.firmanteDni ?? null;
  const titularDnie = cert?.titularLimpio || datos.firmanteNombre;
  const tipoCert = cert?.tipoCertificado || 'Certificado Digital X.509';
  const emisorCert = cert?.issuerCn || 'Autoridad Certificadora X.509';
  const serialCert = cert?.serialNumber || 'Incrustado en firma CMS';
  const vigenciaCert = cert
    ? `${formatearFechaCortaPeru(cert.validFrom)} al ${formatearFechaCortaPeru(cert.validTo)}`
    : 'Certificado vigente al momento de firma';
  const huellaCert = cert?.fingerprint256
    ? `${cert.fingerprint256.replace(/:/g, '').slice(0, 32)}...`
    : 'Validado en firma CMS PKCS#7';

  const cardY = 216;
  const cardH = 148;
  pagina.drawRectangle({
    x: left,
    y: cardY,
    width: contentW,
    height: cardH,
    color: rgb(0.945, 0.985, 0.973),
    borderColor: rgb(0.45, 0.74, 0.67),
    borderWidth: 0.9,
  });
  pagina.drawRectangle({
    x: left,
    y: cardY,
    width: 4.5,
    height: cardH,
    color: esmeralda,
  });

  const tituloCard = esReniec
    ? 'IV. DATOS DEL CERTIFICADO DIGITAL ESCANEADO (DNIe - RENIEC)'
    : 'IV. DATOS DEL CERTIFICADO DIGITAL UTILIZADO (X.509)';
  pagina.drawText(sanitizarWinAnsi(tituloCard), {
    x: left + 12,
    y: 348,
    size: 8.6,
    font: fontBold,
    color: rgb(0.04, 0.34, 0.31),
  });
  pagina.drawLine({
    start: { x: left + 12, y: 341 },
    end: { x: right - 10, y: 341 },
    thickness: 0.6,
    color: rgb(0.68, 0.85, 0.80),
  });

  const col1X = left + 12;
  const col2X = left + 244;

  dibujarCeldaTabla(
    pagina,
    fontBold,
    fontRegular,
    col1X,
    336,
    'TITULAR DEL CERTIFICADO / DNIe',
    titularDnie,
    36,
    true,
  );
  dibujarCeldaTabla(
    pagina,
    fontBold,
    fontRegular,
    col2X,
    336,
    'N° DE DNI (CHIP DNIe)',
    dniCert ?? 'No consignado en certificado',
    32,
    true,
  );
  dibujarCeldaTabla(
    pagina,
    fontBold,
    fontRegular,
    col1X,
    307,
    'TIPO DE CERTIFICADO DIGITAL',
    tipoCert,
    36,
  );
  dibujarCeldaTabla(
    pagina,
    fontBold,
    fontRegular,
    col2X,
    307,
    'ENTIDAD CERTIFICADORA (CA)',
    emisorCert,
    34,
  );
  dibujarCeldaTabla(
    pagina,
    fontBold,
    fontRegular,
    col1X,
    278,
    'N° DE SERIE X.509',
    serialCert,
    34,
  );
  dibujarCeldaTabla(
    pagina,
    fontBold,
    fontRegular,
    col2X,
    278,
    'VIGENCIA DEL CERTIFICADO',
    vigenciaCert,
    34,
  );
  dibujarCeldaTabla(
    pagina,
    fontBold,
    fontRegular,
    col1X,
    249,
    'HUELLA SHA-256 DEL CERTIFICADO',
    huellaCert,
    36,
  );
  dibujarCeldaTabla(
    pagina,
    fontBold,
    fontRegular,
    col2X,
    249,
    'ESTANDAR DE FIRMA CRIPTOGRAFICA',
    'PAdES-BES (adbe.pkcs7.detached / SHA-256)',
    45,
  );

  // 9. Nota legal previa al sello PAdES-BES (zona y=42..116 reservada al sello)
  pagina.drawText(
    sanitizarWinAnsi(
      'Nota: La clave privada del DNIe permanecio dentro del chip criptografico durante la suscripcion.',
    ),
    {
      x: left,
      y: 194,
      size: 7.5,
      font: fontRegular,
      color: textoGris,
    },
  );
  pagina.drawText(
    sanitizarWinAnsi(
      'La integridad de este archivo PDF puede validarse mediante el sello digital inferior y el codigo QR lateral.',
    ),
    {
      x: left,
      y: 182,
      size: 7.5,
      font: fontRegular,
      color: textoGris,
    },
  );

  // 10. Pie institucional de verificación
  const urlBase = (datos.portalPublico ?? 'https://sigd-suiza.onrender.com').replace(/\/$/, '');
  const urlVerif = `${urlBase}/validador-cvd?cvd=${encodeURIComponent(datos.cvd)}`;

  pagina.drawLine({
    start: { x: left, y: 33 },
    end: { x: right, y: 33 },
    thickness: 0.6,
    color: rgb(0.80, 0.84, 0.90),
  });
  pagina.drawText(sanitizarWinAnsi(`Verificacion publica oficial: ${urlVerif}`).slice(0, 125), {
    x: left,
    y: 20,
    size: 6.7,
    font: fontRegular,
    color: textoGris,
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

      let infoCertPre: InfoCertificadoX509 | null = null;
      if (datos.certificatePem) {
        try {
          infoCertPre = extraerInfoCertificadoX509(datos.certificatePem);
        } catch {
          throw new ValidationError({
            invalidParams: [
              { name: 'certificatePem', reason: 'El certificado X.509 seleccionado no tiene formato PEM válido.' },
            ],
          });
        }
      }

      let metaExpediente: {
        solicitanteNombre: string | null;
        solicitanteDni: string | null;
        tramiteNombre: string | null;
      } = { solicitanteNombre: null, solicitanteDni: null, tramiteNombre: null };

      if (codigoExpediente) {
        try {
          const expMetaRes = await pool.query<{
            dni_solicitante: string | null;
            solicitante_nombre: string | null;
            tramite_nombre: string | null;
          }>(
            `SELECT e.dni_solicitante,
                    COALESCE(
                      NULLIF(TRIM(CONCAT_WS(' ', pn.nombres, pn.apellidos)), ''),
                      pj.razon_social
                    ) AS solicitante_nombre,
                    COALESCE(tv.nombre, td.nombre) AS tramite_nombre
               FROM sigd_tra.expediente e
               LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = e.solicitante_id
               LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = e.solicitante_id
               LEFT JOIN sigd_tupa.tramite_version tv ON tv.tramite_version_id = e.tramite_version_id
               LEFT JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = e.tipo_documental_id
              WHERE e.codigo_expediente = $1
              LIMIT 1`,
            [codigoExpediente],
          );
          const filaMeta = expMetaRes.rows[0];
          if (filaMeta) {
            metaExpediente = {
              solicitanteNombre: filaMeta.solicitante_nombre,
              solicitanteDni: filaMeta.dni_solicitante,
              tramiteNombre: filaMeta.tramite_nombre,
            };
          }
        } catch {
          // Continuar sin bloquear la firma si algún campo opcional no está disponible.
        }
      }

      const dniEfectivo = infoCertPre?.dni ?? datos.firmanteDni ?? null;
      const titularDnie = infoCertPre?.titularLimpio ?? null;
      const portalPublico = process.env['PORTAL_PUBLICO_URL'] ?? 'http://localhost:5173';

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
            firmanteDni: dniEfectivo,
            motivoFirma: datos.motivoFirma ?? null,
            fechaEmisionIso,
            portalPublico,
            solicitanteNombre: metaExpediente.solicitanteNombre,
            solicitanteDni: metaExpediente.solicitanteDni,
            tramiteNombre: metaExpediente.tramiteNombre,
            certificadoInfo: infoCertPre,
          });

      const pdfConCvd = await new CvdStampService(portalPublico).estampar(pdfBase, cvd);
      const preparado = await prepararPdfParaFirmaDnie(pdfConCvd, {
        cvd,
        firmanteNombre: datos.firmanteNombre,
        firmanteCargo: datos.firmanteCargo,
        firmanteDni: dniEfectivo,
        titularDnie,
        emisorCertificado: infoCertPre?.issuerCn ?? null,
        serialCertificado: infoCertPre?.serialNumber ?? null,
        tipoCertificado: infoCertPre?.tipoCertificado ?? null,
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

      const firmanteFinal = sesion.datos.firmanteNombre || infoCert.titularLimpio || infoCert.commonName;
      const entidadCertificadora =
        infoCert.esReniec && (infoCert.dni ?? datos.signerDni)
          ? `RENIEC (${infoCert.issuerCn}) - DNI ${infoCert.dni ?? datos.signerDni}`.slice(0, 160)
          : infoCert.issuerCn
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
              nombre: infoCert.titularLimpio || firmanteFinal,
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
