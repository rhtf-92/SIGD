import { z } from 'zod';
import { ValidationError } from '../../shared/domain/errors/index.js';

export type AlineacionTexto = 'left' | 'center' | 'right' | 'justify';

export interface MarcaTextoRico {
  type: 'bold' | 'italic' | 'underline';
}

export interface NodoTextoRico {
  type: 'text';
  text: string;
  marks?: MarcaTextoRico[];
}

export interface NodoSaltoLinea {
  type: 'hardBreak';
}

export type NodoEnLinea = NodoTextoRico | NodoSaltoLinea;

export interface NodoParrafoRico {
  type: 'paragraph';
  attrs?: {
    textAlign?: AlineacionTexto | null;
  };
  content?: NodoEnLinea[];
}

export interface NodoEncabezadoRico {
  type: 'heading';
  attrs?: {
    level?: 1 | 2 | 3 | 4;
    textAlign?: AlineacionTexto | null;
  };
  content?: NodoEnLinea[];
}

export interface NodoElementoListaRico {
  type: 'listItem';
  content: Array<NodoParrafoRico | NodoListaVinetasRico | NodoListaOrdenadaRico>;
}

export interface NodoListaVinetasRico {
  type: 'bulletList';
  content: NodoElementoListaRico[];
}

export interface NodoListaOrdenadaRico {
  type: 'orderedList';
  attrs?: {
    start?: number;
    type?: string | null;
  };
  content: NodoElementoListaRico[];
}

export type NodoBloqueCelda =
  | NodoParrafoRico
  | NodoEncabezadoRico
  | NodoListaVinetasRico
  | NodoListaOrdenadaRico;

export interface NodoCeldaTablaRico {
  type: 'tableHeader' | 'tableCell';
  attrs?: {
    colspan?: number;
    rowspan?: number;
    colwidth?: number[] | null;
    align?: AlineacionTexto | null;
  };
  content: NodoBloqueCelda[];
}

export interface NodoFilaTablaRico {
  type: 'tableRow';
  content: NodoCeldaTablaRico[];
}

export interface NodoTablaRico {
  type: 'table';
  content: NodoFilaTablaRico[];
}

export type NodoBloqueDocumento =
  | NodoParrafoRico
  | NodoEncabezadoRico
  | NodoListaVinetasRico
  | NodoListaOrdenadaRico
  | NodoTablaRico;

export interface ContenidoEstructuradoDoc {
  type: 'doc';
  content: NodoBloqueDocumento[];
}

const PATRONES_HTML_INSEGURO: RegExp[] = [
  /<\s*\/?\s*script\b/i,
  /<\s*\/?\s*(iframe|object|embed|applet|meta|link|base|form|svg|style)\b/i,
  /\bon(?:load|error|click|dblclick|mouseover|mouseout|mouseenter|focus|blur|submit|change|input|keydown|keyup|keypress|paste)\s*=/i,
  /\b(?:javascript|vbscript)\s*:/i,
  /\bdata\s*:\s*text\/html\b/i,
  /<\s*img\b[^>]*>/i,
];

/**
 * Detecta si una cadena contiene patrones HTML ejecutables, scripts o manejadores DOM inseguros.
 * Se conservan caracteres de texto legítimos (ej. "a < b", "R.D. N.º 010", comillas, tildes, ñ).
 */
export function contieneHtmlInseguro(valor: string | null | undefined): boolean {
  if (!valor) return false;
  return PATRONES_HTML_INSEGURO.some((re) => re.test(valor));
}

export function assertSinHtmlInseguro(
  valor: string | null | undefined,
  campo: string,
): void {
  if (contieneHtmlInseguro(valor)) {
    throw new ValidationError({
      invalidParams: [
        {
          name: campo,
          reason: `El campo ${campo} contiene etiquetas o atributos HTML/script inseguros no permitidos.`,
        },
      ],
    });
  }
}

const alineacionSchema = z
  .enum(['left', 'center', 'right', 'justify'])
  .optional()
  .nullable();

const marcaTextoSchema = z
  .object({
    type: z.enum(['bold', 'italic', 'underline']),
  })
  .strict();

const nodoTextoSchema = z
  .object({
    type: z.literal('text'),
    text: z
      .string()
      .max(15000, { message: 'Un nodo de texto excede el máximo permitido.' })
      .refine((txt) => !contieneHtmlInseguro(txt), {
        message: 'El contenido contiene expresiones o etiquetas HTML/script inseguras no permitidas.',
      }),
    marks: z.array(marcaTextoSchema).max(4).optional(),
  })
  .strict();

const nodoHardBreakSchema = z
  .object({
    type: z.literal('hardBreak'),
  })
  .strict();

const nodoEnLineaSchema = z.discriminatedUnion('type', [
  nodoTextoSchema,
  nodoHardBreakSchema,
]);

const nodoParrafoSchema = z
  .object({
    type: z.literal('paragraph'),
    attrs: z
      .object({
        textAlign: alineacionSchema,
      })
      .strict()
      .optional(),
    content: z.array(nodoEnLineaSchema).max(500).optional(),
  })
  .strict();

const nodoEncabezadoSchema = z
  .object({
    type: z.literal('heading'),
    attrs: z
      .object({
        level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
        textAlign: alineacionSchema,
      })
      .strict()
      .optional(),
    content: z.array(nodoEnLineaSchema).max(200).optional(),
  })
  .strict();

const nodoListaVinetasSchema: z.ZodType<NodoListaVinetasRico> = z.lazy(() =>
  z
    .object({
      type: z.literal('bulletList'),
      content: z.array(nodoElementoListaSchema).min(1).max(200),
    })
    .strict(),
);

const nodoListaOrdenadaSchema: z.ZodType<NodoListaOrdenadaRico> = z.lazy(() =>
  z
    .object({
      type: z.literal('orderedList'),
      attrs: z
        .object({
          start: z.number().int().min(1).max(999).optional(),
          type: z.string().max(30).nullable().optional(),
        })
        .strict()
        .optional(),
      content: z.array(nodoElementoListaSchema).min(1).max(200),
    })
    .strict(),
);

const nodoElementoListaSchema: z.ZodType<NodoElementoListaRico> = z.lazy(() =>
  z
    .object({
      type: z.literal('listItem'),
      content: z
        .array(z.union([nodoParrafoSchema, nodoListaVinetasSchema, nodoListaOrdenadaSchema]))
        .min(1)
        .max(100),
    })
    .strict(),
);

const nodoCeldaTablaSchema = z
  .object({
    type: z.enum(['tableHeader', 'tableCell']),
    attrs: z
      .object({
        colspan: z.number().int().min(1).max(12).optional(),
        rowspan: z.number().int().min(1).max(50).optional(),
        colwidth: z.array(z.number().positive().max(2000)).max(12).nullable().optional(),
        align: alineacionSchema,
      })
      .strict()
      .optional(),
    content: z
      .array(
        z.union([
          nodoParrafoSchema,
          nodoEncabezadoSchema,
          nodoListaVinetasSchema,
          nodoListaOrdenadaSchema,
        ]),
      )
      .min(1)
      .max(60),
  })
  .strict();

const nodoFilaTablaSchema = z
  .object({
    type: z.literal('tableRow'),
    content: z.array(nodoCeldaTablaSchema).min(1).max(12),
  })
  .strict();

const nodoTablaSchema = z
  .object({
    type: z.literal('table'),
    content: z.array(nodoFilaTablaSchema).min(1).max(150),
  })
  .strict();

const nodoBloqueDocumentoSchema = z.union([
  nodoParrafoSchema,
  nodoEncabezadoSchema,
  nodoListaVinetasSchema,
  nodoListaOrdenadaSchema,
  nodoTablaSchema,
]);

export const contenidoEstructuradoSchema: z.ZodType<ContenidoEstructuradoDoc> = z
  .object({
    type: z.literal('doc'),
    content: z.array(nodoBloqueDocumentoSchema).min(1).max(500),
  })
  .strict();

/**
 * Determina si un tipo documental admite inserción de tablas estructuradas.
 * MEM e INF admiten tablas; PROV (disposición breve de pase) no las admite.
 */
export function admiteTablasTipoDocumental(codigoTipo: string | null | undefined): boolean {
  const norm = (codigoTipo ?? 'MEM').trim().toUpperCase();
  return norm !== 'PROV';
}

export function contieneTablasEnContenido(
  doc: ContenidoEstructuradoDoc | null | undefined,
): boolean {
  if (!doc || !Array.isArray(doc.content)) return false;
  return doc.content.some((bloque) => bloque.type === 'table');
}

function extraerTextoEnLinea(nodos?: NodoEnLinea[]): string {
  if (!Array.isArray(nodos)) return '';
  return nodos
    .map((n) => (n.type === 'hardBreak' ? '\n' : n.text))
    .join('');
}

function extraerLineasBloque(
  bloque: NodoBloqueDocumento | NodoElementoListaRico,
  nivelLista = 0,
  indiceOrdenado = 1,
): string[] {
  if (bloque.type === 'paragraph' || bloque.type === 'heading') {
    return [extraerTextoEnLinea(bloque.content)];
  }
  if (bloque.type === 'bulletList') {
    const out: string[] = [];
    const pref = '  '.repeat(nivelLista);
    for (const item of bloque.content) {
      out.push(...extraerLineasListaItem(item, `${pref}• `, nivelLista));
    }
    return out;
  }
  if (bloque.type === 'orderedList') {
    const out: string[] = [];
    const pref = '  '.repeat(nivelLista);
    const start = bloque.attrs?.start ?? 1;
    bloque.content.forEach((item, idx) => {
      out.push(...extraerLineasListaItem(item, `${pref}${start + idx}. `, nivelLista));
    });
    return out;
  }
  if (bloque.type === 'table') {
    const filas: string[] = [];
    for (const fila of bloque.content) {
      const celdas = fila.content.map((celda) =>
        celda.content
          .flatMap((b) => extraerLineasBloque(b, 0, 1))
          .join(' ')
          .trim(),
      );
      filas.push(celdas.join(' | '));
    }
    return filas;
  }
  if (bloque.type === 'listItem') {
    return extraerLineasListaItem(bloque, `${indiceOrdenado}. `, nivelLista);
  }
  return [];
}

function extraerLineasListaItem(
  item: NodoElementoListaRico,
  prefijo: string,
  nivelLista: number,
): string[] {
  const out: string[] = [];
  item.content.forEach((sub, idx) => {
    if (sub.type === 'paragraph') {
      const txt = extraerTextoEnLinea(sub.content);
      out.push(idx === 0 ? `${prefijo}${txt}` : `${'  '.repeat(nivelLista + 1)}${txt}`);
    } else {
      out.push(...extraerLineasBloque(sub, nivelLista + 1));
    }
  });
  return out;
}

/**
 * Extrae una representación textual canónica limpia del AST estructurado.
 */
export function extraerTextoPlanoDeContenidoEstructurado(
  doc: ContenidoEstructuradoDoc | null | undefined,
): string {
  if (!doc || !Array.isArray(doc.content)) return '';
  const bloques: string[] = [];
  for (const bloque of doc.content) {
    const lineas = extraerLineasBloque(bloque);
    const texto = lineas.join('\n').trimRight();
    if (texto.trim().length > 0) {
      bloques.push(texto);
    }
  }
  return bloques.join('\n\n').trim();
}

/**
 * Convierte borradores heredados de texto plano en una estructura TipTap compatible.
 */
export function textoPlanoAContenidoEstructurado(
  cuerpoPlano: string | null | undefined,
): ContenidoEstructuradoDoc {
  const limpio = (cuerpoPlano ?? '').replace(/\r\n/g, '\n').trim();
  if (!limpio) {
    return { type: 'doc', content: [{ type: 'paragraph', content: [] }] };
  }
  const parrafos = limpio.split(/\n\s*\n/);
  const bloques: NodoBloqueDocumento[] = parrafos.map((p) => {
    const lineas = p.split('\n');
    const content: NodoEnLinea[] = [];
    lineas.forEach((linea, idx) => {
      if (idx > 0) content.push({ type: 'hardBreak' });
      if (linea.length > 0) content.push({ type: 'text', text: linea });
    });
    return {
      type: 'paragraph',
      content,
    };
  });
  return {
    type: 'doc',
    content: bloques.length > 0 ? bloques : [{ type: 'paragraph', content: [] }],
  };
}
