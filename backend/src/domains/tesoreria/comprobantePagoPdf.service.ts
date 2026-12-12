import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import QRCode from 'qrcode';
import { obtenerConfiguracionIdentidad } from '../../config/identidad.config.js';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { generarUrlPresigned } from '../../core/storage/s3-storage.service.js';
import { AppError } from '../../shared/domain/errors/index.js';

/** Ancho térmico estándar de 80 mm en puntos PDF (80 / 25.4 * 72 = 226.77 pt). */
export const ANCHO_TERMICO_80MM_PT = 226.77;
const MARGEN_X = 10;
const ANCHO_UTIL = ANCHO_TERMICO_80MM_PT - MARGEN_X * 2;

export interface DatosComprobantePagoPdf {
  pagoId?: string;
  referencia: string;
  numeroRecibo: string;
  fechaOperacion: Date | string;
  cut: string;
  codigoOrden: string;
  solicitanteNombre: string;
  solicitanteDocumento: string;
  concepto: string;
  procedimiento: string;
  cantidad?: number | null;
  precioUnitario?: string | null;
  importe: string;
  moneda: string;
  medio: string;
  medioDetalle?: string;
  efectivoRecibido?: string | null;
  vuelto?: string | null;
  estado: string;
  cajeroNombre?: string | null;
  demostracion?: boolean;
  reimpresion?: boolean;
  codigoAutorizacion?: string | null;
  institucionNombre?: string | null;
  institucionAbreviatura?: string | null;
  institucionRuc?: string | null;
  urlVerificacionBase?: string | null;
  claveS3?: string | null;
  bucketS3?: string | null;
}

export interface DatosInstitucionComprobante {
  nombre: string;
  abreviatura: string | null;
  ruc: string | null;
}

const sanitizar = (texto: unknown): string => {
  if (texto == null) return '';
  return String(texto)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[«»“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7e]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

function fmtFechaHora(f: Date | string): string {
  try {
    const d = new Date(f);
    if (Number.isNaN(d.getTime())) return sanitizar(f);
    return sanitizar(
      new Intl.DateTimeFormat('es-PE', {
        timeZone: 'America/Lima',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }).format(d),
    );
  } catch {
    return sanitizar(f);
  }
}

function envolverTexto(texto: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const limpio = sanitizar(texto);
  if (!limpio) return [];
  const palabras = limpio.split(' ');
  const lineas: string[] = [];
  let actual = '';

  const partirPalabraLarga = (palabra: string): string[] => {
    const fragmentos: string[] = [];
    let chunk = '';
    for (const ch of palabra) {
      if (font.widthOfTextAtSize(chunk + ch, size) <= maxWidth || chunk.length === 0) {
        chunk += ch;
      } else {
        fragmentos.push(chunk);
        chunk = ch;
      }
    }
    if (chunk) fragmentos.push(chunk);
    return fragmentos;
  };

  for (const palabra of palabras) {
    if (font.widthOfTextAtSize(palabra, size) > maxWidth) {
      if (actual) {
        lineas.push(actual);
        actual = '';
      }
      const trozos = partirPalabraLarga(palabra);
      for (let i = 0; i < trozos.length - 1; i++) {
        lineas.push(trozos[i]);
      }
      actual = trozos[trozos.length - 1] ?? '';
      continue;
    }
    const candidato = actual ? `${actual} ${palabra}` : palabra;
    if (font.widthOfTextAtSize(candidato, size) <= maxWidth) {
      actual = candidato;
    } else {
      if (actual) lineas.push(actual);
      actual = palabra;
    }
  }
  if (actual) lineas.push(actual);
  return lineas;
}

/**
 * Consulta la institución activa desde sigd_org.institucion (sin inventar RUC ni razón social).
 */
export async function consultarInstitucionComprobante(
  clientOrPool: Pool | PoolClient,
): Promise<DatosInstitucionComprobante | null> {
  const codigo = obtenerConfiguracionIdentidad().institucionCodigoPorDefecto;
  try {
    const res = await clientOrPool.query<{
      nombre: string;
      abreviatura: string | null;
      ruc: string | null;
    }>(
      `SELECT nombre, abreviatura, ruc
         FROM sigd_org.institucion
        WHERE codigo = $1 AND activo = TRUE
        LIMIT 1`,
      [codigo],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      nombre: row.nombre,
      abreviatura: row.abreviatura ?? null,
      ruc: row.ruc?.trim() || null,
    };
  } catch {
    return null;
  }
}

export function calcularHashVerificacionComprobante(d: Pick<DatosComprobantePagoPdf, 'referencia' | 'codigoOrden' | 'cut' | 'importe' | 'numeroRecibo'>): string {
  return createHash('sha256')
    .update(`${d.referencia}|${d.codigoOrden}|${d.cut}|${d.importe}|${d.numeroRecibo}`)
    .digest('hex');
}

/**
 * Construye un payload QR estrictamente libre de datos personales privados (sin DNI, correo ni teléfono).
 */
export function construirPayloadQrComprobante(d: DatosComprobantePagoPdf): string {
  const base = (
    d.urlVerificacionBase
    || process.env.SIGD_PUBLIC_BASE_URL
    || 'https://sigd.iestpsuiza.edu.pe'
  ).replace(/\/+$/, '');
  const cvd = calcularHashVerificacionComprobante(d).slice(0, 16);
  const cut = sanitizar(d.cut || 'EXP-PENDIENTE');
  const recibo = sanitizar(d.numeroRecibo || d.referencia);
  return `${base}/consulta?cut=${encodeURIComponent(cut)}&r=${encodeURIComponent(recibo)}&v=${cvd}`;
}

type ElementoLayout =
  | { tipo: 'texto'; lineas: string[]; size: number; bold?: boolean; mono?: boolean; align?: 'left' | 'center'; gapBottom?: number }
  | { tipo: 'par'; etiqueta: string; valor: string; size: number; boldValor?: boolean; gapBottom?: number }
  | { tipo: 'separador'; gapBottom?: number }
  | { tipo: 'caja'; titulo: string; subtitulo?: string; sizeTitulo: number; sizeSub?: number; gapBottom?: number }
  | { tipo: 'espacio'; altura: number }
  | { tipo: 'qr'; size: number; gapBottom?: number };

/**
 * Genera el comprobante interno de pago de Tesorería en formato térmico compacto 80 mm monocromático.
 * - Ancho fijo: 80 mm (226.77 pt), alto dinámico según contenido.
 * - Monocromático (negro sobre blanco), legible en impresoras térmicas de caja y PDF.
 * - Incluye QR seguro de verificación (sin PII), aviso DEMO cuando corresponda,
 *   y aclaración expresa de que no es boleta ni factura electrónica SUNAT.
 */
export async function generarBytesComprobantePagoPdf(d: DatosComprobantePagoPdf): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Comprobante Interno de Pago ${sanitizar(d.referencia || d.numeroRecibo)} - ${sanitizar(d.cut)}`);
  pdf.setAuthor(sanitizar(d.institucionAbreviatura || d.institucionNombre || 'Tesorería Institucional - SIGD'));

  const fechaObj = new Date(d.fechaOperacion);
  if (!Number.isNaN(fechaObj.getTime())) {
    pdf.setCreationDate(fechaObj);
    pdf.setModificationDate(fechaObj);
  }

  const fontRegular = await pdf.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdf.embedFont(StandardFonts.Courier);
  const negro = rgb(0, 0, 0);

  const hashCvd = calcularHashVerificacionComprobante(d);
  const payloadQr = construirPayloadQrComprobante(d);
  let qrImage = null;
  try {
    const qrPng = await QRCode.toBuffer(payloadQr, {
      type: 'png',
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 172,
      color: { dark: '#000000', light: '#FFFFFF' },
    });
    qrImage = await pdf.embedPng(qrPng);
  } catch {
    qrImage = null;
  }

  const elementos: ElementoLayout[] = [];

  const nombreInst = sanitizar(
    d.institucionNombre || process.env.SIGD_INSTITUCION_NOMBRE || 'INSTITUCION EDUCATIVA - SIGD',
  ).toUpperCase();
  const abrevInst = sanitizar(d.institucionAbreviatura || '');
  const rucInst = sanitizar(d.institucionRuc || '');

  elementos.push({
    tipo: 'texto',
    lineas: envolverTexto(nombreInst, fontBold, 8.2, ANCHO_UTIL),
    size: 8.2,
    bold: true,
    align: 'center',
    gapBottom: 2,
  });
  if (abrevInst && !nombreInst.includes(abrevInst.toUpperCase())) {
    elementos.push({
      tipo: 'texto',
      lineas: [abrevInst.toUpperCase()],
      size: 7.5,
      bold: true,
      align: 'center',
      gapBottom: 2,
    });
  }
  if (rucInst) {
    elementos.push({
      tipo: 'texto',
      lineas: [`RUC: ${rucInst}`],
      size: 7.5,
      bold: true,
      align: 'center',
      gapBottom: 2,
    });
  }
  elementos.push({
    tipo: 'texto',
    lineas: ['TESORERIA - CAJA INSTITUCIONAL'],
    size: 7.8,
    bold: true,
    align: 'center',
    gapBottom: 1,
  });
  elementos.push({
    tipo: 'texto',
    lineas: ['COMPROBANTE INTERNO DE PAGO'],
    size: 7.5,
    bold: false,
    align: 'center',
    gapBottom: 4,
  });

  if (d.demostracion) {
    elementos.push({
      tipo: 'caja',
      titulo: 'DEMOSTRACION - SIN VALIDEZ LEGAL',
      subtitulo: 'Sin movimiento de dinero real',
      sizeTitulo: 7.4,
      sizeSub: 6.8,
      gapBottom: 4,
    });
  }

  if (d.reimpresion) {
    elementos.push({
      tipo: 'texto',
      lineas: ['*** REIMPRESION DEL COMPROBANTE ORIGINAL ***'],
      size: 6.8,
      bold: true,
      align: 'center',
      gapBottom: 4,
    });
  }

  elementos.push({ tipo: 'separador', gapBottom: 4 });

  const numeroMostrar = sanitizar(d.numeroRecibo) || sanitizar(d.referencia);
  elementos.push({ tipo: 'par', etiqueta: 'RECIBO Nro:', valor: numeroMostrar, size: 8, boldValor: true, gapBottom: 2 });
  if (d.referencia && sanitizar(d.referencia) !== numeroMostrar) {
    elementos.push({ tipo: 'par', etiqueta: 'REFERENCIA:', valor: sanitizar(d.referencia), size: 7.4, boldValor: true, gapBottom: 2 });
  }
  elementos.push({ tipo: 'par', etiqueta: 'FECHA/HORA:', valor: fmtFechaHora(d.fechaOperacion), size: 7.2, gapBottom: 2 });
  elementos.push({ tipo: 'par', etiqueta: 'ESTADO:', valor: sanitizar(d.estado || 'VERIFICADO'), size: 7.4, boldValor: true, gapBottom: 3 });

  elementos.push({ tipo: 'separador', gapBottom: 4 });

  elementos.push({
    tipo: 'texto',
    lineas: envolverTexto(`SOLICITANTE: ${d.solicitanteNombre}`, fontRegular, 7.3, ANCHO_UTIL),
    size: 7.3,
    gapBottom: 2,
  });
  if (d.solicitanteDocumento && sanitizar(d.solicitanteDocumento) !== 'No registrado') {
    elementos.push({ tipo: 'par', etiqueta: 'DOC. IDENTIDAD:', valor: sanitizar(d.solicitanteDocumento), size: 7.2, gapBottom: 2 });
  }
  elementos.push({ tipo: 'par', etiqueta: 'CUT:', valor: sanitizar(d.cut), size: 7.6, boldValor: true, gapBottom: 2 });
  elementos.push({
    tipo: 'texto',
    lineas: envolverTexto(`ORDEN: ${d.codigoOrden}`, fontRegular, 7, ANCHO_UTIL),
    size: 7,
    gapBottom: 3,
  });

  elementos.push({ tipo: 'separador', gapBottom: 4 });

  elementos.push({
    tipo: 'texto',
    lineas: envolverTexto(`CONCEPTO: ${d.concepto}`, fontBold, 7.3, ANCHO_UTIL),
    size: 7.3,
    bold: true,
    gapBottom: 2,
  });
  if (d.procedimiento && sanitizar(d.procedimiento) !== sanitizar(d.concepto)) {
    elementos.push({
      tipo: 'texto',
      lineas: envolverTexto(`PROCEDIMIENTO: ${d.procedimiento}`, fontRegular, 7, ANCHO_UTIL),
      size: 7,
      gapBottom: 2,
    });
  }
  if (d.cantidad != null && d.cantidad > 0 && d.precioUnitario) {
    elementos.push({
      tipo: 'par',
      etiqueta: 'CANT. x P. UNIT.:',
      valor: `${d.cantidad} x S/ ${sanitizar(d.precioUnitario)}`,
      size: 7.2,
      gapBottom: 2,
    });
  }

  elementos.push({
    tipo: 'caja',
    titulo: `TOTAL: S/ ${sanitizar(d.importe)} ${sanitizar(d.moneda || 'PEN')}`,
    sizeTitulo: 9.8,
    gapBottom: 4,
  });

  const medioTexto = sanitizar(d.medioDetalle || (d.medio === 'CAJA' ? 'Efectivo en Caja de Tesoreria' : d.medio));
  elementos.push({
    tipo: 'texto',
    lineas: envolverTexto(`MEDIO DE PAGO: ${medioTexto}`, fontRegular, 7.1, ANCHO_UTIL),
    size: 7.1,
    gapBottom: 2,
  });
  if (d.efectivoRecibido) {
    elementos.push({
      tipo: 'par',
      etiqueta: 'EFECTIVO RECIBIDO:',
      valor: `S/ ${sanitizar(d.efectivoRecibido)} ${sanitizar(d.moneda || 'PEN')}`,
      size: 7.2,
      gapBottom: 1.5,
    });
    elementos.push({
      tipo: 'par',
      etiqueta: 'VUELTO:',
      valor: `S/ ${sanitizar(d.vuelto || '0.00')} ${sanitizar(d.moneda || 'PEN')}`,
      size: 7.2,
      gapBottom: 2,
    });
  }
  elementos.push({
    tipo: 'texto',
    lineas: envolverTexto(`CAJERO: ${d.cajeroNombre || 'Cajero de Turno - Tesoreria'}`, fontRegular, 7.1, ANCHO_UTIL),
    size: 7.1,
    gapBottom: 4,
  });

  elementos.push({ tipo: 'separador', gapBottom: 5 });

  if (qrImage) {
    elementos.push({ tipo: 'qr', size: 84, gapBottom: 4 });
  }

  elementos.push({
    tipo: 'texto',
    lineas: ['VERIFICACION SEGURA (SIN DATOS PRIVADOS)'],
    size: 6.4,
    bold: true,
    align: 'center',
    gapBottom: 1.5,
  });
  elementos.push({
    tipo: 'texto',
    lineas: [`CVD: ${hashCvd.slice(0, 24).toUpperCase()}`],
    size: 6.6,
    mono: true,
    align: 'center',
    gapBottom: 4,
  });

  elementos.push({ tipo: 'separador', gapBottom: 4 });

  elementos.push({
    tipo: 'texto',
    lineas: envolverTexto(
      'Comprobante interno de recaudo TUPA. No constituye boleta de venta ni factura electronica SUNAT.',
      fontRegular,
      6.4,
      ANCHO_UTIL,
    ),
    size: 6.4,
    align: 'center',
    gapBottom: 2,
  });
  elementos.push({
    tipo: 'texto',
    lineas: ['Emitido por SIGD RENATO - Conserve este ticket'],
    size: 6.2,
    align: 'center',
    gapBottom: 0,
  });

  // Calcular altura exacta necesaria
  const medirElemento = (el: ElementoLayout): number => {
    const gap = 'gapBottom' in el ? (el.gapBottom ?? 0) : 0;
    if (el.tipo === 'espacio') return el.altura;
    if (el.tipo === 'separador') return 6 + gap;
    if (el.tipo === 'qr') return el.size + gap;
    if (el.tipo === 'par') return el.size + 3 + gap;
    if (el.tipo === 'caja') {
      const h = el.sizeTitulo + (el.subtitulo ? (el.sizeSub ?? 7) + 4 : 0) + 10;
      return h + gap;
    }
    return el.lineas.length * (el.size + 2.4) + gap;
  };

  const alturaContenido = elementos.reduce((acc, el) => acc + medirElemento(el), 0);
  const alturaPagina = Math.max(320, Math.ceil(alturaContenido + 24));
  const page = pdf.addPage([ANCHO_TERMICO_80MM_PT, alturaPagina]);

  let cursorY = alturaPagina - 12;

  for (const el of elementos) {
    if (el.tipo === 'espacio') {
      cursorY -= el.altura;
      continue;
    }

    if (el.tipo === 'separador') {
      const linea = '- - - - - - - - - - - - - - - - - - - - - -';
      const w = fontMono.widthOfTextAtSize(linea, 6.2);
      page.drawText(linea, {
        x: Math.max(MARGEN_X, (ANCHO_TERMICO_80MM_PT - w) / 2),
        y: cursorY - 5,
        size: 6.2,
        font: fontMono,
        color: negro,
      });
      cursorY -= 6 + (el.gapBottom ?? 0);
      continue;
    }

    if (el.tipo === 'qr' && qrImage) {
      const x = (ANCHO_TERMICO_80MM_PT - el.size) / 2;
      page.drawImage(qrImage, {
        x,
        y: cursorY - el.size,
        width: el.size,
        height: el.size,
      });
      cursorY -= el.size + (el.gapBottom ?? 0);
      continue;
    }

    if (el.tipo === 'caja') {
      const hCaja = el.sizeTitulo + (el.subtitulo ? (el.sizeSub ?? 7) + 4 : 0) + 10;
      page.drawRectangle({
        x: MARGEN_X,
        y: cursorY - hCaja,
        width: ANCHO_UTIL,
        height: hCaja,
        borderColor: negro,
        borderWidth: 1,
      });
      const wTit = fontBold.widthOfTextAtSize(el.titulo, el.sizeTitulo);
      const yTit = el.subtitulo ? cursorY - el.sizeTitulo - 4 : cursorY - (hCaja + el.sizeTitulo) / 2 + 2;
      page.drawText(el.titulo, {
        x: Math.max(MARGEN_X + 3, (ANCHO_TERMICO_80MM_PT - wTit) / 2),
        y: yTit,
        size: el.sizeTitulo,
        font: fontBold,
        color: negro,
      });
      if (el.subtitulo) {
        const subSize = el.sizeSub ?? 6.8;
        const wSub = fontRegular.widthOfTextAtSize(el.subtitulo, subSize);
        page.drawText(el.subtitulo, {
          x: Math.max(MARGEN_X + 3, (ANCHO_TERMICO_80MM_PT - wSub) / 2),
          y: yTit - subSize - 3,
          size: subSize,
          font: fontRegular,
          color: negro,
        });
      }
      cursorY -= hCaja + (el.gapBottom ?? 0);
      continue;
    }

    if (el.tipo === 'par') {
      const yLinea = cursorY - el.size;
      page.drawText(el.etiqueta, {
        x: MARGEN_X,
        y: yLinea,
        size: el.size,
        font: fontRegular,
        color: negro,
      });
      const fontVal = el.boldValor ? fontBold : fontRegular;
      const wVal = fontVal.widthOfTextAtSize(el.valor, el.size);
      page.drawText(el.valor, {
        x: Math.max(MARGEN_X + 60, ANCHO_TERMICO_80MM_PT - MARGEN_X - wVal),
        y: yLinea,
        size: el.size,
        font: fontVal,
        color: negro,
      });
      cursorY -= el.size + 3 + (el.gapBottom ?? 0);
      continue;
    }

    if (el.tipo === 'texto') {
      const f = el.mono ? fontMono : el.bold ? fontBold : fontRegular;
      for (const linea of el.lineas) {
        const yLinea = cursorY - el.size;
        const w = f.widthOfTextAtSize(linea, el.size);
        const x = el.align === 'center' ? Math.max(MARGEN_X, (ANCHO_TERMICO_80MM_PT - w) / 2) : MARGEN_X;
        page.drawText(linea, {
          x,
          y: yLinea,
          size: el.size,
          font: f,
          color: negro,
        });
        cursorY -= el.size + 2.4;
      }
      cursorY -= el.gapBottom ?? 0;
    }
  }

  return pdf.save();
}

/**
 * Consulta la base de datos para obtener los datos completos del comprobante de pago oficial verificado.
 * Permite buscar por CUT, orden_id, pago_id, código de orden o referencia de recibo.
 */
export async function obtenerDatosComprobantePago(
  clientOrPool: Pool | PoolClient,
  cutOrId: string,
): Promise<DatosComprobantePagoPdf | null> {
  const query = `
    SELECT p.id as pago_id, p.referencia, p.numero_recibo, p.fecha_operacion, p.medio, p.entidad,
           p.efectivo_recibido::text as efectivo_recibido, p.vuelto::text as vuelto,
           p.importe_aplicado::text as importe_aplicado, p.estado as estado_pago,
           p.demostracion, p.documento_id,
           o.id as orden_id, o.codigo as orden_codigo, o.concepto as orden_concepto,
           o.importe::text as orden_importe, o.moneda as orden_moneda,
           COALESCE(e.codigo_expediente, et.codigo_expediente, 'EXP-PENDIENTE') as cut,
           COALESCE(pn.nombre_completo, pj.razon_social, 'Solicitante Institucional') as solicitante_nombre,
           COALESCE(per.id_documento, 'No registrado') as solicitante_documento,
           COALESCE(t.codigo, 'TUPA') as tupa_codigo,
           COALESCE(t.denominacion, o.concepto) as tupa_denominacion,
           COALESCE(u_cajero_pn.nombre_completo, u_cajero.usuario, 'Cajero de Turno - Tesorería') as cajero_nombre,
           d.clave as documento_clave, d.bucket as documento_bucket
    FROM sigd_tes.pago p
    JOIN sigd_tes.orden_pago o ON o.id = p.orden_id
    LEFT JOIN sigd_tes.aplicacion_pago a ON a.orden_id = o.id
    LEFT JOIN sigd_doc.expediente e ON (e.expediente_id = a.expediente_id OR e.expediente_id = o.clave_solicitud)
    LEFT JOIN sigd_tra.expediente et ON (et.expediente_id = a.expediente_id OR et.expediente_id = o.clave_solicitud)
    LEFT JOIN sigd_auth.persona per ON per.id_persona = o.persona_id
    LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = o.persona_id
    LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = o.persona_id
    LEFT JOIN sigd_doc.tipo_tramite_tupa t ON t.tipo_tramite_id = o.tipo_tramite_id
    LEFT JOIN sigd_auth.cuenta_usuario u_cajero ON u_cajero.id_usuario = p.registrado_por
    LEFT JOIN sigd_auth.persona_natural u_cajero_pn ON u_cajero_pn.id_persona = u_cajero.id_persona
    LEFT JOIN sigd_tes.documento d ON d.id = p.documento_id
    WHERE (
      e.codigo_expediente = $1
      OR et.codigo_expediente = $1
      OR o.codigo = $1
      OR p.referencia = $1
      OR ($2::uuid IS NOT NULL AND (p.id = $2::uuid OR o.id = $2::uuid OR p.documento_id = $2::uuid))
    ) AND p.estado = 'VERIFICADO'
    ORDER BY p.fecha_operacion DESC
    LIMIT 1
  `;

  let uuidVal: string | null = null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cutOrId)) {
    uuidVal = cutOrId;
  }

  const [res, institucion] = await Promise.all([
    clientOrPool.query(query, [cutOrId, uuidVal]),
    consultarInstitucionComprobante(clientOrPool),
  ]);
  const row = res.rows[0];
  if (!row) return null;

  const proc = row.tupa_codigo && row.tupa_denominacion
    ? `${row.tupa_codigo} - ${row.tupa_denominacion}`
    : row.orden_concepto;

  return {
    pagoId: row.pago_id,
    referencia: row.referencia,
    numeroRecibo: String(row.numero_recibo ?? ''),
    fechaOperacion: row.fecha_operacion,
    cut: row.cut,
    codigoOrden: row.orden_codigo,
    solicitanteNombre: row.solicitante_nombre,
    solicitanteDocumento: row.solicitante_documento,
    concepto: row.orden_concepto,
    procedimiento: proc,
    cantidad: 1,
    precioUnitario: row.importe_aplicado || row.orden_importe,
    importe: row.importe_aplicado || row.orden_importe,
    moneda: row.orden_moneda || 'PEN',
    medio: row.medio,
    medioDetalle: row.medio === 'CAJA' ? 'Efectivo en Caja de Tesoreria' : row.medio,
    efectivoRecibido: row.efectivo_recibido,
    vuelto: row.vuelto,
    estado: row.estado_pago,
    cajeroNombre: row.cajero_nombre,
    demostracion: Boolean(row.demostracion),
    institucionNombre: institucion?.nombre ?? null,
    institucionAbreviatura: institucion?.abreviatura ?? null,
    institucionRuc: institucion?.ruc ?? null,
    claveS3: row.documento_clave,
    bucketS3: row.documento_bucket,
  };
}

/**
 * Almacena el comprobante interno térmico 80 mm en S3/MinIO y en sigd_tes.documento
 */
export async function registrarComprobantePagoDocumento(
  c: PoolClient,
  actorId: string,
  d: DatosComprobantePagoPdf,
): Promise<{ documentoId: string; sha256: string; bytes: Buffer }> {
  const bytesUint8 = await generarBytesComprobantePagoPdf(d);
  const bytes = Buffer.from(bytesUint8);
  const sha = createHash('sha256').update(bytes).digest('hex');
  const config = obtenerConfiguracionS3();
  const key = `tesoreria/recibos/${randomUUID()}.pdf`;

  const putUrl = generarUrlPresigned(key, config, {
    metodo: 'PUT',
    contentType: 'application/pdf',
    expiraSegundos: 60,
  });

  let put: Response;
  try {
    put = await fetch(putUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/pdf' },
      body: new Uint8Array(bytes),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new AppError({
      code: 'STORAGE_NO_DISPONIBLE',
      message: 'No se pudo almacenar el comprobante de pago en el almacenamiento institucional.',
      status: 503,
    });
  }
  await put.body?.cancel();
  if (!put.ok) {
    throw new AppError({
      code: 'STORAGE_NO_DISPONIBLE',
      message: `El almacenamiento institucional rechazó la carga del comprobante (HTTP ${put.status}).`,
      status: 503,
    });
  }

  const ins = await c.query<{ id: string }>(
    `INSERT INTO sigd_tes.documento(propietario_id, nombre, bucket, clave, sha256, bytes, paginas)
     VALUES ($1, $2, $3, $4, $5, $6, 1) RETURNING id`,
    [actorId, `${d.referencia}.pdf`, config.bucket, key, sha, bytes.length],
  );

  return {
    documentoId: ins.rows[0].id,
    sha256: sha,
    bytes,
  };
}
