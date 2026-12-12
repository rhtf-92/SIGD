import React, { useEffect, useState } from 'react';
import { apiClient } from '../../api/client';

export interface AdjuntoDocumentoUI {
  adjuntoId: string;
  documentoId: string;
  versionDocumento: number;
  nombreOriginal: string;
  mimeTypeValidado: string;
  categoriaAdjunto: string;
  tamanoBytes: number;
  descripcion: string | null;
  bloqueadoPorFirmaOEnvio: boolean;
  creadoEn: string;
}

interface Props {
  documentoId: string | null;
  soloLectura?: boolean;
}

const CATEGORIAS_ADJUNTO = [
  { valor: 'PDF_DOCUMENTAL', etiqueta: 'Documento PDF' },
  { valor: 'INFORME_TECNICO', etiqueta: 'Informe técnico' },
  { valor: 'COTIZACION', etiqueta: 'Cotización' },
  { valor: 'FOTOGRAFIA', etiqueta: 'Fotografía / Imagen' },
  { valor: 'INVENTARIO', etiqueta: 'Inventario / Lista' },
  { valor: 'EVIDENCIA_DOCUMENTAL', etiqueta: 'Evidencia documental' },
  { valor: 'OTRO_AUTORIZADO', etiqueta: 'Otro archivo autorizado' },
];

function formatearTamano(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatearFechaPeru(iso: string): string {
  try {
    return new Intl.DateTimeFormat('es-PE', {
      timeZone: 'America/Lima',
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function AdjuntosDocumentalesPanel({ documentoId, soloLectura = false }: Props) {
  const [adjuntos, setAdjuntos] = useState<AdjuntoDocumentoUI[]>([]);
  const [categoria, setCategoria] = useState('EVIDENCIA_DOCUMENTAL');
  const [descripcion, setDescripcion] = useState('');
  const [subiendo, setSubiendo] = useState(false);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');

  const cargar = async (id: string) => {
    try {
      const res = await apiClient.get(`/api/v1/docucore/documentos/${id}/adjuntos`);
      setAdjuntos(Array.isArray(res.data?.adjuntos) ? res.data.adjuntos : []);
    } catch {
      setAdjuntos([]);
    }
  };

  useEffect(() => {
    if (documentoId) {
      void cargar(documentoId);
    } else {
      setAdjuntos([]);
    }
  }, [documentoId]);

  const manejarSeleccionArchivo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !documentoId) return;

    if (file.size > 25 * 1024 * 1024) {
      setError('El archivo supera el tamaño máximo permitido de 25 MB.');
      return;
    }

    setError('');
    setAviso('');
    setSubiendo(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
        reader.readAsDataURL(file);
      });

      await apiClient.post(`/api/v1/docucore/documentos/${documentoId}/adjuntos`, {
        nombreOriginal: file.name,
        mimeType: file.type || undefined,
        contenidoBase64: base64,
        categoriaAdjunto: categoria,
        descripcion: descripcion.trim() || undefined,
      });

      setDescripcion('');
      setAviso(`Archivo «${file.name}» adjuntado correctamente.`);
      await cargar(documentoId);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string; detail?: string } } })?.response?.data?.message ||
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        'No se pudo adjuntar el archivo seleccionado.';
      setError(msg);
    } finally {
      setSubiendo(false);
    }
  };

  const descargar = async (adj: AdjuntoDocumentoUI) => {
    if (!documentoId) return;
    setError('');
    try {
      const res = await apiClient.get(
        `/api/v1/docucore/documentos/${documentoId}/adjuntos/${adj.adjuntoId}/descargar`,
        { responseType: 'blob' },
      );
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = adj.nombreOriginal;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError('No se pudo descargar el archivo adjunto.');
    }
  };

  const retirar = async (adj: AdjuntoDocumentoUI) => {
    if (!documentoId) return;
    setError('');
    setAviso('');
    try {
      await apiClient.delete(`/api/v1/docucore/documentos/${documentoId}/adjuntos/${adj.adjuntoId}`);
      setAviso(`Archivo «${adj.nombreOriginal}» retirado del borrador.`);
      await cargar(documentoId);
    } catch {
      setError('No fue posible retirar el archivo adjunto.');
    }
  };

  return (
    <section
      aria-label="Archivos adjuntos del documento"
      className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4"
    >
      <div>
        <h3 className="text-sm font-bold text-slate-900">Archivos adjuntos</h3>
        <p className="text-xs text-slate-600">
          Adjunte PDF, imágenes, cotizaciones o evidencias (máximo 25 MB por archivo). Quedan vinculados a esta versión antes de confirmar o firmar.
        </p>
      </div>

      {!documentoId ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Guarde primero el borrador del documento para poder adjuntar archivos reales.
        </p>
      ) : (
        <>
          {!soloLectura && (
            <div className="grid gap-2 rounded-lg border border-slate-200 bg-white p-3 text-xs sm:grid-cols-12">
              <label className="sm:col-span-4">
                <span className="font-medium text-slate-700">Tipo de evidencia</span>
                <select
                  value={categoria}
                  onChange={(e) => setCategoria(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  {CATEGORIAS_ADJUNTO.map((c) => (
                    <option key={c.valor} value={c.valor}>
                      {c.etiqueta}
                    </option>
                  ))}
                </select>
              </label>

              <label className="sm:col-span-5">
                <span className="font-medium text-slate-700">Descripción breve (opcional)</span>
                <input
                  type="text"
                  value={descripcion}
                  onChange={(e) => setDescripcion(e.target.value)}
                  placeholder="Ej. Foto de bidones vacíos / Cotización N.° 01"
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </label>

              <div className="flex items-end sm:col-span-3">
                <label className="inline-flex w-full cursor-pointer items-center justify-center rounded-lg bg-[#006EC7] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#005294]">
                  {subiendo ? 'Adjuntando...' : 'Adjuntar archivo'}
                  <input
                    type="file"
                    disabled={subiendo}
                    accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx"
                    onChange={(e) => void manejarSeleccionArchivo(e)}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          )}

          {error && (
            <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {error}
            </p>
          )}
          {aviso && (
            <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
              {aviso}
            </p>
          )}

          {adjuntos.length === 0 ? (
            <p className="text-xs text-slate-500">Este documento aún no tiene archivos adjuntos.</p>
          ) : (
            <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
              {adjuntos.map((adj) => (
                <li key={adj.adjuntoId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-slate-900">{adj.nombreOriginal}</p>
                    <p className="text-[11px] text-slate-600">
                      {formatearTamano(adj.tamanoBytes)} · {formatearFechaPeru(adj.creadoEn)}
                      {adj.descripcion ? ` · ${adj.descripcion}` : ''}
                      {adj.bloqueadoPorFirmaOEnvio ? ' · Protegido en versión definitiva' : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void descargar(adj)}
                      className="rounded border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      Descargar
                    </button>
                    {!soloLectura && !adj.bloqueadoPorFirmaOEnvio && (
                      <button
                        type="button"
                        onClick={() => void retirar(adj)}
                        className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
                      >
                        Retirar
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
