import { useEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Eraser,
  Heading2,
  Heading3,
  IndentDecrease,
  IndentIncrease,
  Italic,
  List,
  ListOrdered,
  Pilcrow,
  Redo2,
  Table,
  Underline,
  Undo2,
} from 'lucide-react';

export interface EditorTextoEnriquecidoProps {
  id?: string;
  label?: string;
  value: string;
  onChange: (htmlSanitizado: string) => void;
  placeholder?: string;
  disabled?: boolean;
  minHeightPx?: number;
}

const TAGS_PERMITIDOS = new Set([
  'P',
  'BR',
  'H2',
  'H3',
  'STRONG',
  'B',
  'EM',
  'I',
  'U',
  'UL',
  'OL',
  'LI',
  'BLOCKQUOTE',
  'TABLE',
  'THEAD',
  'TBODY',
  'TR',
  'TH',
  'TD',
  'DIV',
  'SPAN',
  'HR',
]);

const TAGS_ELIMINAR_CON_CONTENIDO = new Set([
  'SCRIPT',
  'STYLE',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'SVG',
  'MATH',
  'FORM',
  'NOSCRIPT',
  'TEMPLATE',
]);

/**
 * Sanitizador HTML client-side por lista blanca estricta (defensa en profundidad;
 * el backend también sanitiza nuevamente antes de persistir o renderizar PDF).
 */
export function sanitizarHtmlCliente(rawHtml: string): string {
  if (!rawHtml || !rawHtml.trim()) return '';
  if (typeof window === 'undefined' || typeof DOMParser === 'undefined') {
    return rawHtml
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${rawHtml}</div>`, 'text/html');
  const root = doc.body.firstElementChild;
  if (!root) return '';

  const limpiarNodo = (nodo: Node): string => {
    if (nodo.nodeType === Node.TEXT_NODE) {
      return (nodo.textContent ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    }
    if (nodo.nodeType !== Node.ELEMENT_NODE) return '';
    const el = nodo as HTMLElement;
    const tag = el.tagName.toUpperCase();
    if (TAGS_ELIMINAR_CON_CONTENIDO.has(tag)) return '';

    const hijos = Array.from(el.childNodes).map(limpiarNodo).join('');
    if (!TAGS_PERMITIDOS.has(tag)) {
      return hijos;
    }

    if (tag === 'BR') return '<br />';
    if (tag === 'HR') return '<hr />';

    const tagOut = tag === 'B' ? 'strong' : tag === 'I' ? 'em' : tag.toLowerCase();
    const estilosSeguros: string[] = [];
    const align = el.style?.textAlign?.toLowerCase();
    if (align && ['left', 'center', 'right', 'justify'].includes(align)) {
      estilosSeguros.push(`text-align: ${align}`);
    }
    const marginLeft = el.style?.marginLeft || el.style?.paddingLeft;
    if (marginLeft) {
      const m = /^(\d{1,3})px$/i.exec(marginLeft.trim());
      if (m) {
        const px = Math.min(120, Math.max(0, Number(m[1])));
        if (px > 0) estilosSeguros.push(`margin-left: ${px}px`);
      }
    }

    const styleAttr = estilosSeguros.length > 0 ? ` style="${estilosSeguros.join('; ')}"` : '';
    return `<${tagOut}${styleAttr}>${hijos}</${tagOut}>`;
  };

  return Array.from(root.childNodes).map(limpiarNodo).join('').trim();
}

function convertirTextoPlanoAHtml(texto: string): string {
  const limpio = texto.replace(/\r\n?/g, '\n').trim();
  if (!limpio) return '';
  return limpio
    .split(/\n{2,}/)
    .map((par) => {
      const esc = par
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\n/g, '<br />');
      return `<p>${esc}</p>`;
    })
    .join('');
}

export function extraerTextoPlanoEditor(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export default function EditorTextoEnriquecido({
  id = 'editor-docucore-cuerpo',
  label = 'Contenido principal del documento',
  value,
  onChange,
  placeholder = 'Redacte el contenido institucional del documento. Puede aplicar negrita, cursiva, subrayado, subtítulos, alineación, listas, sangría y tablas...',
  disabled = false,
  minHeightPx = 220,
}: EditorTextoEnriquecidoProps) {
  const editableRef = useRef<HTMLDivElement | null>(null);
  const ultimoHtmlEmitidoRef = useRef<string>(value);
  const [historial, setHistorial] = useState<string[]>([value]);
  const [indiceHistorial, setIndiceHistorial] = useState<number>(0);
  const [mostrarDialogoTabla, setMostrarDialogoTabla] = useState(false);
  const [filasTabla, setFilasTabla] = useState(3);
  const [columnasTabla, setColumnasTabla] = useState(3);
  const [avisoPegado, setAvisoPegado] = useState('');

  // Sincronizar cambios externos (ej. al cargar un borrador o limpiar editor) sin mover el cursor al escribir
  useEffect(() => {
    const el = editableRef.current;
    if (!el) return;
    if (value !== ultimoHtmlEmitidoRef.current && el.innerHTML !== value) {
      const htmlInicial = value.includes('<') ? value : convertirTextoPlanoAHtml(value);
      el.innerHTML = htmlInicial;
      ultimoHtmlEmitidoRef.current = value;
      setHistorial([htmlInicial]);
      setIndiceHistorial(0);
    }
  }, [value]);

  const registrarCambio = (htmlBruto: string, guardarEnHistorial = true) => {
    const limpio = sanitizarHtmlCliente(htmlBruto);
    ultimoHtmlEmitidoRef.current = limpio;
    onChange(limpio);
    if (guardarEnHistorial) {
      setHistorial((prev) => {
        const base = prev.slice(0, indiceHistorial + 1);
        if (base[base.length - 1] === limpio) return base;
        const siguiente = [...base, limpio].slice(-40);
        setIndiceHistorial(siguiente.length - 1);
        return siguiente;
      });
    }
  };

  const ejecutarComando = (comando: string, valor?: string) => {
    if (disabled) return;
    const el = editableRef.current;
    if (!el) return;
    el.focus();
    try {
      document.execCommand(comando, false, valor);
    } catch {
      // fallback silencioso si algún entorno headless no implementa el comando
    }
    registrarCambio(el.innerHTML);
  };

  const aplicarEncabezado = (etiqueta: 'H2' | 'H3' | 'P') => {
    if (disabled) return;
    const el = editableRef.current;
    if (!el) return;
    el.focus();
    try {
      document.execCommand('formatBlock', false, `<${etiqueta}>`);
    } catch {
      try {
        document.execCommand('formatBlock', false, etiqueta);
      } catch {
        // noop
      }
    }
    registrarCambio(el.innerHTML);
  };

  const deshacer = () => {
    if (disabled || indiceHistorial <= 0) return;
    const nuevoIndice = indiceHistorial - 1;
    const htmlPrevio = historial[nuevoIndice] ?? '';
    setIndiceHistorial(nuevoIndice);
    if (editableRef.current) {
      editableRef.current.innerHTML = htmlPrevio;
    }
    ultimoHtmlEmitidoRef.current = htmlPrevio;
    onChange(htmlPrevio);
  };

  const rehacer = () => {
    if (disabled || indiceHistorial >= historial.length - 1) return;
    const nuevoIndice = indiceHistorial + 1;
    const htmlSiguiente = historial[nuevoIndice] ?? '';
    setIndiceHistorial(nuevoIndice);
    if (editableRef.current) {
      editableRef.current.innerHTML = htmlSiguiente;
    }
    ultimoHtmlEmitidoRef.current = htmlSiguiente;
    onChange(htmlSiguiente);
  };

  const insertarTabla = () => {
    if (disabled) return;
    const el = editableRef.current;
    if (!el) return;
    const cols = Math.min(6, Math.max(2, columnasTabla));
    const filas = Math.min(12, Math.max(2, filasTabla));

    const encabezados = Array.from({ length: cols }, (_, i) => `<th>Columna ${i + 1}</th>`).join('');
    const cuerpoFilas = Array.from({ length: filas - 1 }, (_, r) => {
      const celdas = Array.from({ length: cols }, (_, c) => `<td>Dato ${r + 1}.${c + 1}</td>`).join('');
      return `<tr>${celdas}</tr>`;
    }).join('');
    const tablaHtml = `<table><thead><tr>${encabezados}</tr></thead><tbody>${cuerpoFilas}</tbody></table><p><br /></p>`;

    el.focus();
    let insertada = false;
    try {
      insertada = document.execCommand('insertHTML', false, tablaHtml);
    } catch {
      insertada = false;
    }
    if (!insertada) {
      el.innerHTML = `${el.innerHTML}${tablaHtml}`;
    }
    registrarCambio(el.innerHTML);
    setMostrarDialogoTabla(false);
  };

  const manejarPegadoSeguro = (e: React.ClipboardEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (disabled) return;
    const el = editableRef.current;
    if (!el) return;

    const htmlPegado = e.clipboardData.getData('text/html');
    const textoPlano = e.clipboardData.getData('text/plain');
    const contenidoSeguro = htmlPegado
      ? sanitizarHtmlCliente(htmlPegado)
      : convertirTextoPlanoAHtml(textoPlano);

    if (!contenidoSeguro) return;
    try {
      document.execCommand('insertHTML', false, contenidoSeguro);
    } catch {
      el.innerHTML = `${el.innerHTML}${contenidoSeguro}`;
    }
    registrarCambio(el.innerHTML);
    setAvisoPegado('Contenido pegado de forma segura (sin scripts ni estilos externos).');
    window.setTimeout(() => setAvisoPegado(''), 3500);
  };

  const limpiarFormato = () => {
    if (disabled) return;
    const el = editableRef.current;
    if (!el) return;
    el.focus();
    try {
      document.execCommand('removeFormat', false);
    } catch {
      // noop
    }
    registrarCambio(el.innerHTML);
  };

  const conteoCaracteres = extraerTextoPlanoEditor(value).length;
  const btnCls =
    'inline-flex items-center justify-center rounded border border-transparent p-1.5 text-slate-700 hover:border-slate-300 hover:bg-white disabled:opacity-40 cursor-pointer';

  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium text-slate-700">
          {label} *
        </label>
        <span className="text-[11px] text-slate-500">
          {conteoCaracteres} caracteres · Formato enriquecido seguro (HTML sanitizado → PDF A4)
        </span>
      </div>

      <div className="min-w-0 overflow-hidden rounded-lg border border-slate-300 bg-white focus-within:border-[#006EC7] focus-within:ring-1 focus-within:ring-[#006EC7]">
        {/* Barra de herramientas */}
        <div
          role="toolbar"
          aria-label="Herramientas de formato documental"
          className="flex flex-wrap items-center gap-1 border-b border-slate-200 bg-slate-50 px-2 py-1.5"
        >
          <button type="button" title="Negrita (Ctrl+B)" aria-label="Negrita" disabled={disabled} onClick={() => ejecutarComando('bold')} className={btnCls}>
            <Bold className="h-4 w-4" />
          </button>
          <button type="button" title="Cursiva (Ctrl+I)" aria-label="Cursiva" disabled={disabled} onClick={() => ejecutarComando('italic')} className={btnCls}>
            <Italic className="h-4 w-4" />
          </button>
          <button type="button" title="Subrayado (Ctrl+U)" aria-label="Subrayado" disabled={disabled} onClick={() => ejecutarComando('underline')} className={btnCls}>
            <Underline className="h-4 w-4" />
          </button>

          <span className="mx-0.5 h-4 w-px bg-slate-300" aria-hidden="true" />

          <button type="button" title="Subtítulo principal (H2)" aria-label="Subtítulo H2" disabled={disabled} onClick={() => aplicarEncabezado('H2')} className={btnCls}>
            <Heading2 className="h-4 w-4" />
          </button>
          <button type="button" title="Subtítulo secundario (H3)" aria-label="Subtítulo H3" disabled={disabled} onClick={() => aplicarEncabezado('H3')} className={btnCls}>
            <Heading3 className="h-4 w-4" />
          </button>
          <button type="button" title="Párrafo normal" aria-label="Párrafo normal" disabled={disabled} onClick={() => aplicarEncabezado('P')} className={btnCls}>
            <Pilcrow className="h-4 w-4" />
          </button>

          <span className="mx-0.5 h-4 w-px bg-slate-300" aria-hidden="true" />

          <button type="button" title="Alinear a la izquierda" aria-label="Alinear a la izquierda" disabled={disabled} onClick={() => ejecutarComando('justifyLeft')} className={btnCls}>
            <AlignLeft className="h-4 w-4" />
          </button>
          <button type="button" title="Centrar" aria-label="Centrar texto" disabled={disabled} onClick={() => ejecutarComando('justifyCenter')} className={btnCls}>
            <AlignCenter className="h-4 w-4" />
          </button>
          <button type="button" title="Alinear a la derecha" aria-label="Alinear a la derecha" disabled={disabled} onClick={() => ejecutarComando('justifyRight')} className={btnCls}>
            <AlignRight className="h-4 w-4" />
          </button>
          <button type="button" title="Justificar" aria-label="Justificar texto" disabled={disabled} onClick={() => ejecutarComando('justifyFull')} className={btnCls}>
            <AlignJustify className="h-4 w-4" />
          </button>

          <span className="mx-0.5 h-4 w-px bg-slate-300" aria-hidden="true" />

          <button type="button" title="Lista con viñetas" aria-label="Lista con viñetas" disabled={disabled} onClick={() => ejecutarComando('insertUnorderedList')} className={btnCls}>
            <List className="h-4 w-4" />
          </button>
          <button type="button" title="Lista numerada" aria-label="Lista numerada" disabled={disabled} onClick={() => ejecutarComando('insertOrderedList')} className={btnCls}>
            <ListOrdered className="h-4 w-4" />
          </button>
          <button type="button" title="Aumentar sangría" aria-label="Aumentar sangría" disabled={disabled} onClick={() => ejecutarComando('indent')} className={btnCls}>
            <IndentIncrease className="h-4 w-4" />
          </button>
          <button type="button" title="Disminuir sangría" aria-label="Disminuir sangría" disabled={disabled} onClick={() => ejecutarComando('outdent')} className={btnCls}>
            <IndentDecrease className="h-4 w-4" />
          </button>

          <span className="mx-0.5 h-4 w-px bg-slate-300" aria-hidden="true" />

          <button
            type="button"
            title="Insertar tabla"
            aria-label="Insertar tabla"
            disabled={disabled}
            onClick={() => setMostrarDialogoTabla((v) => !v)}
            className={`${btnCls} ${mostrarDialogoTabla ? 'border-[#006EC7] bg-blue-50 text-[#006EC7]' : ''}`}
          >
            <Table className="h-4 w-4" />
          </button>
          <button type="button" title="Limpiar formato" aria-label="Limpiar formato" disabled={disabled} onClick={limpiarFormato} className={btnCls}>
            <Eraser className="h-4 w-4" />
          </button>

          <span className="mx-0.5 h-4 w-px bg-slate-300" aria-hidden="true" />

          <button type="button" title="Deshacer" aria-label="Deshacer" disabled={disabled || indiceHistorial <= 0} onClick={deshacer} className={btnCls}>
            <Undo2 className="h-4 w-4" />
          </button>
          <button type="button" title="Rehacer" aria-label="Rehacer" disabled={disabled || indiceHistorial >= historial.length - 1} onClick={rehacer} className={btnCls}>
            <Redo2 className="h-4 w-4" />
          </button>
        </div>

        {/* Panel rápido de inserción de tabla */}
        {mostrarDialogoTabla && (
          <div className="flex flex-wrap items-center gap-3 border-b border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-950">
            <span className="font-semibold">Insertar tabla:</span>
            <label className="inline-flex items-center gap-1">
              Filas
              <input
                type="number"
                min={2}
                max={12}
                value={filasTabla}
                onChange={(e) => setFilasTabla(Number(e.target.value) || 2)}
                className="w-14 rounded border border-blue-300 bg-white px-1.5 py-0.5 text-xs"
              />
            </label>
            <label className="inline-flex items-center gap-1">
              Columnas
              <input
                type="number"
                min={2}
                max={6}
                value={columnasTabla}
                onChange={(e) => setColumnasTabla(Number(e.target.value) || 2)}
                className="w-14 rounded border border-blue-300 bg-white px-1.5 py-0.5 text-xs"
              />
            </label>
            <button
              type="button"
              onClick={insertarTabla}
              className="rounded bg-[#006EC7] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#005294] cursor-pointer"
            >
              Insertar ahora
            </button>
            <button
              type="button"
              onClick={() => setMostrarDialogoTabla(false)}
              className="text-xs text-slate-600 underline cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        )}

        {/* Área editable enriquecida */}
        <div className="relative">
          {conteoCaracteres === 0 && (
            <div className="pointer-events-none absolute inset-x-3 top-2.5 select-none text-sm text-slate-400">
              {placeholder}
            </div>
          )}
          <div
            id={id}
            ref={editableRef}
            role="textbox"
            aria-multiline="true"
            aria-label={label}
            contentEditable={!disabled}
            suppressContentEditableWarning
            onInput={(e) => registrarCambio((e.currentTarget as HTMLDivElement).innerHTML)}
            onPaste={manejarPegadoSeguro}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
                e.preventDefault();
                deshacer();
              } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
                e.preventDefault();
                rehacer();
              }
            }}
            style={{ minHeight: `${minHeightPx}px` }}
            className="w-full max-w-full overflow-x-auto px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 outline-none [&_h2]:mt-2 [&_h2]:mb-1 [&_h2]:text-base [&_h2]:font-bold [&_h3]:mt-1.5 [&_h3]:mb-1 [&_h3]:text-sm [&_h3]:font-bold [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:mb-2 [&_table]:my-2 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-slate-300 [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-slate-400 [&_th]:bg-slate-100 [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_th]:font-semibold [&_ul]:list-disc [&_ul]:pl-6"
          />
        </div>
      </div>

      {avisoPegado && (
        <p role="status" className="text-xs text-emerald-700">
          {avisoPegado}
        </p>
      )}
    </div>
  );
}
