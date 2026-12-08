import React, { useEffect, useRef } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TextAlign from '@tiptap/extension-text-align';
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Heading2,
  Heading3,
  Italic,
  List,
  ListOrdered,
  Minus,
  Plus,
  Redo2,
  Table as TableIcon,
  Trash2,
  Underline as UnderlineIcon,
  Undo2,
} from 'lucide-react';
import type { ContenidoEstructuradoDoc } from '../../services/memorandos.service';

export interface EditorDocumentalEnriquecidoProps {
  valueJson: ContenidoEstructuradoDoc | null | undefined;
  fallbackText: string;
  documentKey: string;
  readOnly: boolean;
  admiteTablas: boolean;
  placeholder?: string;
  maxChars?: number;
  onChange: (datos: { json: ContenidoEstructuradoDoc; text: string }) => void;
}

/**
 * Convierte texto plano de borradores antiguos en una estructura AST compatible con TipTap.
 */
export function textoPlanoAContenidoEstructurado(cuerpo: string): ContenidoEstructuradoDoc {
  const limpio = (cuerpo ?? '').replace(/\r\n/g, '\n').trim();
  if (!limpio) {
    return { type: 'doc', content: [{ type: 'paragraph', content: [] }] };
  }
  const parrafos = limpio.split(/\n\s*\n/);
  return {
    type: 'doc',
    content: parrafos.map((p) => {
      const lineas = p.split('\n');
      const nodos: Array<Record<string, unknown>> = [];
      lineas.forEach((linea, idx) => {
        if (idx > 0) nodos.push({ type: 'hardBreak' });
        if (linea.length > 0) nodos.push({ type: 'text', text: linea });
      });
      return {
        type: 'paragraph',
        content: nodos,
      };
    }),
  };
}

function extraerTextoNodo(nodo: Record<string, unknown>): string {
  const tipo = String(nodo.type ?? '');
  if (tipo === 'text') return String(nodo.text ?? '');
  if (tipo === 'hardBreak') return '\n';
  const hijos = Array.isArray(nodo.content) ? (nodo.content as Array<Record<string, unknown>>) : [];
  if (tipo === 'paragraph' || tipo === 'heading') {
    return hijos.map(extraerTextoNodo).join('');
  }
  if (tipo === 'bulletList') {
    return hijos.map((li) => `• ${extraerTextoNodo(li)}`).join('\n');
  }
  if (tipo === 'orderedList') {
    const start = Number((nodo.attrs as { start?: number } | undefined)?.start ?? 1);
    return hijos.map((li, i) => `${start + i}. ${extraerTextoNodo(li)}`).join('\n');
  }
  if (tipo === 'listItem') {
    return hijos.map(extraerTextoNodo).join('\n');
  }
  if (tipo === 'table') {
    return hijos
      .map((row) => {
        const celdas = Array.isArray(row.content) ? (row.content as Array<Record<string, unknown>>) : [];
        return celdas.map((c) => extraerTextoNodo(c).replace(/\n+/g, ' ').trim()).join(' | ');
      })
      .join('\n');
  }
  if (tipo === 'tableCell' || tipo === 'tableHeader' || tipo === 'tableRow') {
    return hijos.map(extraerTextoNodo).join('\n');
  }
  if (tipo === 'doc') {
    return hijos
      .map(extraerTextoNodo)
      .filter((t) => t.trim().length > 0)
      .join('\n\n')
      .trim();
  }
  return hijos.map(extraerTextoNodo).join('');
}

export function extraerTextoPlanoDeAst(doc: ContenidoEstructuradoDoc | null | undefined): string {
  if (!doc || !Array.isArray(doc.content)) return '';
  return extraerTextoNodo(doc as unknown as Record<string, unknown>);
}

export function eliminarTablasDeAst(doc: ContenidoEstructuradoDoc): ContenidoEstructuradoDoc {
  const filtrado = (doc.content ?? []).filter((b) => b.type !== 'table');
  return {
    type: 'doc',
    content: filtrado.length > 0 ? filtrado : [{ type: 'paragraph', content: [] }],
  };
}

export const EditorDocumentalEnriquecido: React.FC<EditorDocumentalEnriquecidoProps> = ({
  valueJson,
  fallbackText,
  documentKey,
  readOnly,
  admiteTablas,
  placeholder = 'Redacte el contenido institucional del documento...',
  maxChars = 20000,
  onChange,
}) => {
  const aplicandoExternoRef = useRef<boolean>(false);
  const ultimoKeyCargadoRef = useRef<string>('');
  const ultimoEditorRef = useRef<unknown>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const contenidoInicial: ContenidoEstructuradoDoc =
    valueJson && Array.isArray(valueJson.content) && valueJson.content.length > 0
      ? (admiteTablas ? valueJson : eliminarTablasDeAst(valueJson))
      : textoPlanoAContenidoEstructurado(fallbackText);

  const editor = useEditor(
    {
      editable: !readOnly,
      extensions: [
        StarterKit.configure({
          heading: { levels: [2, 3] },
          blockquote: false,
          codeBlock: false,
          code: false,
          horizontalRule: false,
        }),
        TextAlign.configure({
          types: ['heading', 'paragraph'],
        }),
        ...(admiteTablas
          ? [
              Table.configure({ resizable: false }),
              TableRow,
              TableHeader,
              TableCell,
            ]
          : []),
      ],
      content: contenidoInicial,
      editorProps: {
        attributes: {
          'aria-label': 'Editor de contenido documental',
          'data-testid': 'editor-documental-prosemirror',
          'data-placeholder': placeholder,
        },
      },
      onUpdate: ({ editor: ed }) => {
        if (aplicandoExternoRef.current || ed.isDestroyed) return;
        const json = ed.getJSON() as ContenidoEstructuradoDoc;
        const plain = extraerTextoPlanoDeAst(json);
        onChangeRef.current({ json, text: plain });
      },
    },
    [admiteTablas],
  );

  // Actualizar editabilidad dinámicamente
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (editor.isEditable !== !readOnly) {
      editor.setEditable(!readOnly);
    }
  }, [editor, readOnly]);

  // Sincronizar cuando cambia el documento cargado (ej. apertura de borrador o recarga tras conflicto 409)
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (ultimoKeyCargadoRef.current === documentKey && ultimoEditorRef.current === editor) return;
    ultimoKeyCargadoRef.current = documentKey;
    ultimoEditorRef.current = editor;

    const siguienteAst: ContenidoEstructuradoDoc =
      valueJson && Array.isArray(valueJson.content) && valueJson.content.length > 0
        ? (admiteTablas ? valueJson : eliminarTablasDeAst(valueJson))
        : textoPlanoAContenidoEstructurado(fallbackText);

    aplicandoExternoRef.current = true;
    try {
      editor.chain().setContent(siguienteAst, { emitUpdate: false }).run();
    } finally {
      aplicandoExternoRef.current = false;
    }
  }, [editor, documentKey, valueJson, fallbackText, admiteTablas]);

  const editorActivo = editor && !editor.isDestroyed ? editor : null;
  const charCount = editorActivo
    ? extraerTextoPlanoDeAst(editorActivo.getJSON() as ContenidoEstructuradoDoc).length
    : fallbackText.length;

  const btnToolbar = (
    activo: boolean,
    habilitado: boolean,
    titulo: string,
    onClick: () => void,
    children: React.ReactNode,
    testId?: string,
  ) => (
    <button
      type="button"
      title={titulo}
      aria-label={titulo}
      data-testid={testId}
      disabled={readOnly || !habilitado}
      onClick={onClick}
      className={`p-1.5 rounded text-xs transition inline-flex items-center justify-center ${
        activo
          ? 'bg-blue-100 text-blue-800 border border-blue-300 shadow-xs'
          : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 border border-transparent'
      } disabled:opacity-35 disabled:cursor-not-allowed`}
    >
      {children}
    </button>
  );

  return (
    <div
      className={`rounded-lg border overflow-hidden transition ${
        readOnly ? 'border-slate-200 bg-slate-50' : 'border-slate-300 bg-white focus-within:ring-2 focus-within:ring-blue-500/30 focus-within:border-blue-500'
      }`}
    >
      {/* Barra de Herramientas Profesional */}
      {!readOnly && editorActivo && (
        <div
          className="px-2.5 py-1.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-1"
          data-testid="editor-toolbar"
        >
          {/* Deshacer / Rehacer */}
          <div className="flex items-center gap-0.5 pr-1.5 border-r border-slate-200">
            {btnToolbar(false, editor.can().undo(), 'Deshacer (Ctrl+Z)', () => editor.chain().focus().undo().run(), <Undo2 className="w-3.5 h-3.5" />, 'btn-editor-undo')}
            {btnToolbar(false, editor.can().redo(), 'Rehacer (Ctrl+Y)', () => editor.chain().focus().redo().run(), <Redo2 className="w-3.5 h-3.5" />, 'btn-editor-redo')}
          </div>

          {/* Encabezados / Secciones */}
          <div className="flex items-center gap-0.5 pr-1.5 border-r border-slate-200">
            {btnToolbar(
              editor.isActive('heading', { level: 2 }),
              true,
              'Título de sección (H2)',
              () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
              <Heading2 className="w-3.5 h-3.5" />,
              'btn-editor-h2',
            )}
            {btnToolbar(
              editor.isActive('heading', { level: 3 }),
              true,
              'Subtítulo (H3)',
              () => editor.chain().focus().toggleHeading({ level: 3 }).run(),
              <Heading3 className="w-3.5 h-3.5" />,
              'btn-editor-h3',
            )}
          </div>

          {/* Formato en línea */}
          <div className="flex items-center gap-0.5 pr-1.5 border-r border-slate-200">
            {btnToolbar(
              editor.isActive('bold'),
              true,
              'Negrita (Ctrl+B)',
              () => editor.chain().focus().toggleBold().run(),
              <Bold className="w-3.5 h-3.5" />,
              'btn-editor-bold',
            )}
            {btnToolbar(
              editor.isActive('italic'),
              true,
              'Cursiva (Ctrl+I)',
              () => editor.chain().focus().toggleItalic().run(),
              <Italic className="w-3.5 h-3.5" />,
              'btn-editor-italic',
            )}
            {btnToolbar(
              editor.isActive('underline'),
              true,
              'Subrayado (Ctrl+U)',
              () => editor.chain().focus().toggleUnderline().run(),
              <UnderlineIcon className="w-3.5 h-3.5" />,
              'btn-editor-underline',
            )}
          </div>

          {/* Listas */}
          <div className="flex items-center gap-0.5 pr-1.5 border-r border-slate-200">
            {btnToolbar(
              editor.isActive('bulletList'),
              true,
              'Lista con viñetas',
              () => editor.chain().focus().toggleBulletList().run(),
              <List className="w-3.5 h-3.5" />,
              'btn-editor-bullet-list',
            )}
            {btnToolbar(
              editor.isActive('orderedList'),
              true,
              'Lista numerada',
              () => editor.chain().focus().toggleOrderedList().run(),
              <ListOrdered className="w-3.5 h-3.5" />,
              'btn-editor-ordered-list',
            )}
          </div>

          {/* Alineación */}
          <div className="flex items-center gap-0.5 pr-1.5 border-r border-slate-200">
            {btnToolbar(
              editor.isActive({ textAlign: 'left' }),
              true,
              'Alinear a la izquierda',
              () => editor.chain().focus().setTextAlign('left').run(),
              <AlignLeft className="w-3.5 h-3.5" />,
              'btn-editor-align-left',
            )}
            {btnToolbar(
              editor.isActive({ textAlign: 'center' }),
              true,
              'Centrar texto',
              () => editor.chain().focus().setTextAlign('center').run(),
              <AlignCenter className="w-3.5 h-3.5" />,
              'btn-editor-align-center',
            )}
            {btnToolbar(
              editor.isActive({ textAlign: 'right' }),
              true,
              'Alinear a la derecha',
              () => editor.chain().focus().setTextAlign('right').run(),
              <AlignRight className="w-3.5 h-3.5" />,
              'btn-editor-align-right',
            )}
            {btnToolbar(
              editor.isActive({ textAlign: 'justify' }),
              true,
              'Justificar',
              () => editor.chain().focus().setTextAlign('justify').run(),
              <AlignJustify className="w-3.5 h-3.5" />,
              'btn-editor-align-justify',
            )}
          </div>

          {/* Tablas (solo cuando el tipo documental lo permite: MEM / INF) */}
          {admiteTablas ? (
            <div className="flex items-center gap-0.5">
              {btnToolbar(
                editor.isActive('table'),
                true,
                'Insertar tabla (3×3)',
                () =>
                  editor
                    .chain()
                    .focus()
                    .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                    .run(),
                <TableIcon className="w-3.5 h-3.5" />,
                'btn-editor-table-insert',
              )}
              {editor.isActive('table') && (
                <>
                  {btnToolbar(
                    false,
                    editor.can().addRowAfter(),
                    'Agregar fila debajo',
                    () => editor.chain().focus().addRowAfter().run(),
                    <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold">
                      <Plus className="w-3 h-3" />F
                    </span>,
                    'btn-editor-table-add-row',
                  )}
                  {btnToolbar(
                    false,
                    editor.can().addColumnAfter(),
                    'Agregar columna a la derecha',
                    () => editor.chain().focus().addColumnAfter().run(),
                    <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold">
                      <Plus className="w-3 h-3" />C
                    </span>,
                    'btn-editor-table-add-col',
                  )}
                  {btnToolbar(
                    false,
                    editor.can().deleteRow(),
                    'Eliminar fila actual',
                    () => editor.chain().focus().deleteRow().run(),
                    <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold">
                      <Minus className="w-3 h-3" />F
                    </span>,
                    'btn-editor-table-del-row',
                  )}
                  {btnToolbar(
                    false,
                    editor.can().deleteTable(),
                    'Eliminar tabla',
                    () => editor.chain().focus().deleteTable().run(),
                    <Trash2 className="w-3.5 h-3.5 text-red-600" />,
                    'btn-editor-table-delete',
                  )}
                </>
              )}
            </div>
          ) : (
            <span className="text-[10px] text-slate-400 px-1.5" title="Los proveídos no admiten tablas por formato institucional">
              Sin tablas (PROV)
            </span>
          )}
        </div>
      )}

      {/* Área Editable ProseMirror */}
      <div className="sigd-tiptap-editor px-3.5 py-3 max-h-[460px] overflow-y-auto">
        <EditorContent editor={editorActivo} />
      </div>

      {/* Pie del editor */}
      <div className="px-3 py-1.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-500">
        <span>
          {readOnly
            ? 'Contenido congelado / solo lectura'
            : admiteTablas
              ? 'Formato enriquecido activo (negrita, cursiva, subrayado, listas, alineación y tablas)'
              : 'Formato enriquecido activo (negrita, cursiva, subrayado, listas y alineación)'}
        </span>
        <span className={charCount > maxChars ? 'text-red-600 font-semibold' : ''}>
          {charCount.toLocaleString('es-PE')} / {maxChars.toLocaleString('es-PE')}
        </span>
      </div>
    </div>
  );
};
