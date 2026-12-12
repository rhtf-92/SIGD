import type { Alineacion, BloqueResolucion, EstiloFuente, TramoTextoPdf } from './types.js';

/**
 * Normaliza texto para codificación WinAnsi (Windows-1252) de pdf-lib StandardFonts
 * PRESERVANDO íntegros tildes, eñes y signos españoles (áéíóúüñÁÉÍÓÚÜÑ¿¡°ºª«»–—•).
 */
export function normalizarTextoWinAnsi(valor: unknown): string {
  if (valor == null) return '';
  return String(valor)
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/…/g, '...')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^\x09\x0a\x20-\x7e\u00a1-\u00ff\u2022]/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const ENTIDADES_HTML: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  aacute: 'á',
  eacute: 'é',
  iacute: 'í',
  oacute: 'ó',
  uacute: 'ú',
  uuml: 'ü',
  ntilde: 'ñ',
  Aacute: 'Á',
  Eacute: 'É',
  Iacute: 'Í',
  Oacute: 'Ó',
  Uacute: 'Ú',
  Uuml: 'Ü',
  Ntilde: 'Ñ',
  iquest: '¿',
  iexcl: '¡',
  deg: '°',
  ordm: 'º',
  ordf: 'ª',
  laquo: '«',
  raquo: '»',
  ndash: '-',
  mdash: '-',
  bull: '•',
};

export function decodificarEntidadesHtml(texto: string): string {
  return texto
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number.parseInt(n, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCharCode(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => {
      const code = Number.parseInt(h, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCharCode(code) : '';
    })
    .replace(/&([a-zA-Z]+);/g, (orig, nombre) => ENTIDADES_HTML[nombre] ?? orig);
}

const ETIQUETAS_PERMITIDAS = new Set([
  'h1', 'h2', 'h3', 'p', 'div', 'br', 'hr',
  'strong', 'b', 'em', 'i', 'u',
  'ul', 'ol', 'li', 'blockquote',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'span',
]);

function sanitizarEstiloSeguro(rawStyle: string): string {
  const declaraciones: string[] = [];
  for (const parte of rawStyle.split(';')) {
    const idx = parte.indexOf(':');
    if (idx === -1) continue;
    const prop = parte.slice(0, idx).trim().toLowerCase();
    const val = parte.slice(idx + 1).trim().toLowerCase();
    if (prop === 'text-align' && ['left', 'center', 'right', 'justify'].includes(val)) {
      declaraciones.push(`text-align:${val}`);
    } else if ((prop === 'margin-left' || prop === 'padding-left') && /^\d{1,3}(px|pt|em|rem)$/.test(val)) {
      declaraciones.push(`${prop}:${val}`);
    }
  }
  return declaraciones.join(';');
}

/**
 * Sanitizador HTML estricto basado en lista blanca para prevenir XSS, inyección de scripts,
 * manejadores de eventos HTML (`on*`), `javascript:` y manipulaciones de metadatos.
 */
export function sanitizarHtmlDocumental(entrada: string): string {
  if (!entrada) return '';
  let html = String(entrada);

  // 1. Eliminar por completo etiquetas peligrosas y su contenido interno
  html = html.replace(/<!--[\s\S]*?-->/g, '');
  html = html.replace(/<(script|style|iframe|object|embed|applet|svg|math|form|input|button|select|textarea|meta|link|base)\b[\s\S]*?<\/\1>/gi, '');
  html = html.replace(/<(script|style|iframe|object|embed|applet|svg|math|form|input|button|select|textarea|meta|link|base)\b[^>]*\/?>/gi, '');

  // 2. Filtrar el resto de etiquetas con lista blanca y atributos mínimos seguros
  html = html.replace(/<\/?([a-zA-Z0-9]+)(\s[^>]*)?>/g, (completo, tagRaw: string, attrsRaw?: string) => {
    const tag = tagRaw.toLowerCase();
    if (!ETIQUETAS_PERMITIDAS.has(tag)) {
      return '';
    }
    const esCierre = completo.startsWith('</');
    if (esCierre) {
      return tag === 'br' || tag === 'hr' ? '' : `</${tag}>`;
    }
    if (tag === 'br' || tag === 'hr') {
      return `<${tag}>`;
    }
    let attrsLimpios = '';
    if (attrsRaw) {
      const styleMatch = attrsRaw.match(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      const rawStyle = styleMatch?.[1] ?? styleMatch?.[2] ?? '';
      const estiloSeguro = rawStyle ? sanitizarEstiloSeguro(rawStyle) : '';
      if (estiloSeguro) {
        attrsLimpios += ` style="${estiloSeguro}"`;
      }
      const alignMatch = attrsRaw.match(/\balign\s*=\s*(?:"(left|center|right|justify)"|'(left|center|right|justify)'|(left|center|right|justify))/i);
      const alignVal = (alignMatch?.[1] ?? alignMatch?.[2] ?? alignMatch?.[3] ?? '').toLowerCase();
      if (alignVal && !estiloSeguro.includes('text-align:')) {
        attrsLimpios += ` style="text-align:${alignVal}"`;
      }
    }
    return `<${tag}${attrsLimpios}>`;
  });

  // 3. Defensa adicional contra esquemas ejecutables remanentes
  html = html.replace(/\b(?:javascript|vbscript|data)\s*:/gi, '');
  return html.trim();
}

export function extraerTextoPlanoDeHtml(html: string): string {
  const limpio = sanitizarHtmlDocumental(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h1|h2|h3|li|tr|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return normalizarTextoWinAnsi(decodificarEntidadesHtml(limpio));
}

function detectarAlineacion(attrs: string, porDefecto: Alineacion = 'justificado'): Alineacion {
  const m = attrs.match(/text-align\s*:\s*(left|center|right|justify)/i);
  if (!m) return porDefecto;
  const v = m[1].toLowerCase();
  if (v === 'left') return 'izquierda';
  if (v === 'center') return 'centro';
  if (v === 'right') return 'derecha';
  return 'justificado';
}

function detectarSangriaPx(attrs: string): number {
  const m = attrs.match(/(?:margin-left|padding-left)\s*:\s*(\d{1,3})(px|pt|em|rem)/i);
  if (!m) return 0;
  const n = Number.parseInt(m[1], 10);
  const unit = m[2].toLowerCase();
  if (unit === 'em' || unit === 'rem') return Math.min(n * 18, 96);
  if (unit === 'pt') return Math.min(n, 96);
  return Math.min(Math.round(n * 0.75), 96);
}

function combinarEstilo(bold: boolean, italic: boolean): EstiloFuente {
  if (bold && italic) return 'negritaCursiva';
  if (bold) return 'negrita';
  if (italic) return 'cursiva';
  return 'normal';
}

function extraerTramosInline(fragmentoHtml: string): TramoTextoPdf[] {
  const tramos: TramoTextoPdf[] = [];
  let bold = 0;
  let italic = 0;
  let underline = 0;

  const regex = /(<\/?(?:strong|b|em|i|u|br|span)\b[^>]*>)|([^<]+)/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(fragmentoHtml)) !== null) {
    if (match[1]) {
      const tag = match[1].toLowerCase();
      if (tag.startsWith('<br')) {
        tramos.push({ texto: '\n', estilo: combinarEstilo(bold > 0, italic > 0), subrayado: underline > 0 });
      } else if (/^<(strong|b)\b/.test(tag)) bold += 1;
      else if (/^<\/(strong|b)>/.test(tag)) bold = Math.max(0, bold - 1);
      else if (/^<(em|i)\b/.test(tag)) italic += 1;
      else if (/^<\/(em|i)>/.test(tag)) italic = Math.max(0, italic - 1);
      else if (/^<u\b/.test(tag)) underline += 1;
      else if (/^<\/u>/.test(tag)) underline = Math.max(0, underline - 1);
    } else if (match[2]) {
      const texto = normalizarTextoWinAnsi(decodificarEntidadesHtml(match[2]).replace(/\s+/g, ' '));
      if (texto) {
        tramos.push({
          texto,
          estilo: combinarEstilo(bold > 0, italic > 0),
          subrayado: underline > 0,
        });
      }
    }
  }
  return tramos;
}

function parsearTablaHtml(tablaHtml: string): BloqueResolucion | null {
  const filasRaw: Array<{ celdas: string[]; esHeader: boolean }> = [];
  const trRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let trMatch: RegExpExecArray | null;
  while ((trMatch = trRegex.exec(tablaHtml)) !== null) {
    const trBody = trMatch[1];
    const celdas: string[] = [];
    let tieneTh = false;
    const cellRegex = /<(th|td)\b[^>]*>([\s\S]*?)<\/\1>/gi;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellRegex.exec(trBody)) !== null) {
      if (cellMatch[1].toLowerCase() === 'th') tieneTh = true;
      const txt = extraerTextoPlanoDeHtml(cellMatch[2]).replace(/\n+/g, ' ').trim();
      celdas.push(txt || '—');
    }
    if (celdas.length > 0) {
      filasRaw.push({ celdas, esHeader: tieneTh });
    }
  }
  if (filasRaw.length === 0) return null;

  const numCols = Math.max(...filasRaw.map((f) => f.celdas.length));
  const normalizarFila = (celdas: string[]): string[] => {
    const out = celdas.slice(0, numCols);
    while (out.length < numCols) out.push('');
    return out;
  };

  let columnas: string[];
  let filas: string[][];
  if (filasRaw[0].esHeader || filasRaw.length > 1) {
    columnas = normalizarFila(filasRaw[0].celdas);
    filas = filasRaw.slice(1).map((f) => normalizarFila(f.celdas));
  } else {
    columnas = Array.from({ length: numCols }, (_v, idx) => `Columna ${idx + 1}`);
    filas = [normalizarFila(filasRaw[0].celdas)];
  }
  if (filas.length === 0) {
    filas = [Array.from({ length: numCols }, () => '—')];
  }

  return {
    tipo: 'tabla',
    columnas,
    filas,
    cuerpo: 9.5,
    espacioAntes: 6,
    espacioDespues: 8,
  };
}

/**
 * Convierte contenido HTML sanitizado (o texto plano) en bloques tipográficos A4 para PDF,
 * conservando encabezados, negrita, cursiva, subrayado, alineación, sangrías, listas y tablas.
 */
export function convertirContenidoABloquesPdf(contenidoRaw: string): BloqueResolucion[] {
  const sanitizado = sanitizarHtmlDocumental(contenidoRaw);
  if (!sanitizado) return [];

  const tieneEtiquetasBloque = /<(h1|h2|h3|p|div|ul|ol|table|blockquote|hr)\b/i.test(sanitizado);
  if (!tieneEtiquetasBloque) {
    const tramos = extraerTramosInline(sanitizado);
    const textoPlano = extraerTextoPlanoDeHtml(sanitizado);
    if (!textoPlano) return [];
    const bloques: BloqueResolucion[] = [];
    for (const parrafo of textoPlano.split(/\n{2,}/)) {
      const p = parrafo.trim();
      if (!p) continue;
      if (bloques.length === 0 && tramos.some((t) => t.estilo !== 'normal' || t.subrayado) && !textoPlano.includes('\n\n')) {
        bloques.push({ tipo: 'parrafo', texto: p, tramos, alineacion: 'justificado' });
      } else {
        bloques.push({ tipo: 'parrafo', texto: p, alineacion: 'justificado' });
      }
    }
    return bloques;
  }

  const bloques: BloqueResolucion[] = [];
  const blockRegex = /<(table)\b[^>]*>[\s\S]*?<\/\1>|<(ul|ol)\b[^>]*>[\s\S]*?<\/\2>|<(h1|h2|h3|p|div|blockquote)\b([^>]*)>([\s\S]*?)<\/\3>|<hr\b[^>]*\/?>/gi;
  let match: RegExpExecArray | null;
  let ultimoIndice = 0;

  while ((match = blockRegex.exec(sanitizado)) !== null) {
    if (match.index > ultimoIndice) {
      const suelto = extraerTextoPlanoDeHtml(sanitizado.slice(ultimoIndice, match.index));
      if (suelto) {
        bloques.push({ tipo: 'parrafo', texto: suelto, alineacion: 'justificado' });
      }
    }
    ultimoIndice = blockRegex.lastIndex;

    const full = match[0];
    if (/^<hr\b/i.test(full)) {
      bloques.push({ tipo: 'separador', grosor: 0.6, espacio: 8 });
      continue;
    }
    if (match[1]?.toLowerCase() === 'table') {
      const tbl = parsearTablaHtml(full);
      if (tbl) bloques.push(tbl);
      continue;
    }
    if (match[2]) {
      const esOrdenada = match[2].toLowerCase() === 'ol';
      const items: string[] = [];
      const liRegex = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
      let liMatch: RegExpExecArray | null;
      while ((liMatch = liRegex.exec(full)) !== null) {
        const txt = extraerTextoPlanoDeHtml(liMatch[1]).replace(/\n+/g, ' ').trim();
        if (txt) items.push(txt);
      }
      if (items.length > 0) {
        bloques.push({
          tipo: 'lista',
          items,
          marcador: esOrdenada ? 'numeros' : 'vinetas',
          espacioAntes: 4,
          espacioDespues: 6,
        });
      }
      continue;
    }
    if (match[3]) {
      const tag = match[3].toLowerCase();
      const attrs = match[4] ?? '';
      const inner = match[5] ?? '';
      if (tag === 'h1' || tag === 'h2' || tag === 'h3') {
        const texto = extraerTextoPlanoDeHtml(inner).replace(/\n+/g, ' ').trim();
        if (texto) {
          bloques.push({
            tipo: 'encabezado',
            nivel: tag === 'h1' ? 1 : tag === 'h2' ? 2 : 3,
            texto,
            alineacion: detectarAlineacion(attrs, 'izquierda'),
          });
        }
      } else if (tag === 'blockquote') {
        const texto = extraerTextoPlanoDeHtml(inner);
        if (texto) {
          bloques.push({
            tipo: 'parrafo',
            texto,
            estilo: 'cursiva',
            sangriaIzquierda: Math.max(24, detectarSangriaPx(attrs)),
            alineacion: detectarAlineacion(attrs, 'justificado'),
          });
        }
      } else {
        const tramos = extraerTramosInline(inner);
        const texto = extraerTextoPlanoDeHtml(inner);
        if (texto) {
          bloques.push({
            tipo: 'parrafo',
            texto,
            tramos: tramos.length > 0 ? tramos : undefined,
            alineacion: detectarAlineacion(attrs, 'justificado'),
            sangriaIzquierda: detectarSangriaPx(attrs) || undefined,
          });
        }
      }
    }
  }

  if (ultimoIndice < sanitizado.length) {
    const resto = extraerTextoPlanoDeHtml(sanitizado.slice(ultimoIndice));
    if (resto) {
      bloques.push({ tipo: 'parrafo', texto: resto, alineacion: 'justificado' });
    }
  }

  return bloques;
}
