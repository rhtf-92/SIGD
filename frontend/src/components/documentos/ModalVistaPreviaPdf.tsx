import React, { useEffect, useState } from 'react';
import {
  memorandosService,
  type EstadoDocumentoInterno,
} from '../../services/memorandos.service';

interface Props {
  documentoId: string | null;
  asunto?: string;
  estado?: EstadoDocumentoInterno;
  numeroDocumento?: string | null;
  isOpen: boolean;
  onClose: () => void;
}

export const ModalVistaPreviaPdf: React.FC<Props> = ({
  documentoId,
  asunto,
  estado = 'BORRADOR',
  numeroDocumento,
  isOpen,
  onClose,
}) => {
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [cargando, setCargando] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const esFirmadoOEmitido = estado === 'FIRMADO' || estado === 'EMITIDO';
  const esPreparadoCongelado = estado === 'PENDIENTE_FIRMA';

  useEffect(() => {
    let active = true;
    let currentUrl: string | null = null;

    if (isOpen && documentoId) {
      setCargando(true);
      setError(null);
      const cargarPdf = async (): Promise<Blob> => {
        if (esFirmadoOEmitido) {
          try {
            return await memorandosService.descargarPdfFirmado(documentoId);
          } catch (errFirmado: unknown) {
            const errHttp = errFirmado as { status?: number; response?: { status?: number } };
            const status = errHttp?.status ?? errHttp?.response?.status;
            if (status === 404 || status === 409) {
              return await memorandosService.descargarVistaPreviaPdf(documentoId);
            }
            throw errFirmado;
          }
        }
        return esPreparadoCongelado
          ? await memorandosService.descargarPdfPreparado(documentoId)
          : await memorandosService.descargarVistaPreviaPdf(documentoId);
      };

      cargarPdf()
        .then((blob) => {
          if (!active) return;
          currentUrl = URL.createObjectURL(blob);
          setPdfUrl(currentUrl);
          setCargando(false);
        })
        .catch((err) => {
          if (!active) return;
          setError(
            err instanceof Error
              ? err.message
              : 'No se pudo cargar el PDF institucional del memorando.',
          );
          setCargando(false);
        });
    } else {
      setPdfUrl(null);
      setError(null);
    }

    return () => {
      active = false;
      if (currentUrl) {
        URL.revokeObjectURL(currentUrl);
      }
    };
  }, [isOpen, documentoId, esPreparadoCongelado, esFirmadoOEmitido]);

  if (!isOpen) return null;

  const nombreDescarga = numeroDocumento
    ? `${numeroDocumento.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`
    : `memorando-borrador-${documentoId?.slice(0, 8)}.pdf`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-preview-title"
    >
      <div className="relative flex flex-col w-full max-w-5xl h-[92vh] bg-white rounded-xl shadow-2xl overflow-hidden border border-slate-200">
        {/* Cabecera del Modal */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center space-x-3">
            <div
              className={`flex items-center justify-center w-9 h-9 rounded-lg font-bold ${
                esFirmadoOEmitido
                  ? 'bg-emerald-100 text-emerald-800'
                  : esPreparadoCongelado
                    ? 'bg-indigo-100 text-indigo-800'
                    : 'bg-amber-100 text-amber-800'
              }`}
            >
              PDF
            </div>
            <div>
              <h2 id="modal-preview-title" className="text-base font-semibold text-slate-800">
                {esFirmadoOEmitido
                  ? `Documento Firmado PAdES A4 — ${numeroDocumento ?? 'Numerado'}`
                  : esPreparadoCongelado
                    ? `Documento Preparado A4 — ${numeroDocumento ?? 'Numerado'}`
                    : 'Vista Previa Institucional A4 — Borrador'}
              </h2>
              <p className="text-xs text-slate-500 truncate max-w-lg">
                {asunto || 'Documento sin asunto'}
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-2">
            {pdfUrl && (
              <a
                href={pdfUrl}
                download={nombreDescarga}
                className="inline-flex items-center px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition"
              >
                Descargar PDF
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/60 transition"
              aria-label="Cerrar modal"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* Banner de Estado Documental */}
        {estado === 'EMITIDO' ? (
          <div className="flex items-center justify-between px-6 py-2.5 bg-emerald-50 border-b border-emerald-200 text-emerald-950 text-xs">
            <div className="flex items-center space-x-2">
              <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold bg-emerald-200 text-emerald-950 uppercase tracking-wide">
                EMITIDO
              </span>
              <span className="font-medium">
                Documento firmado digitalmente y emitido oficialmente — Código CVD activo para validación pública.
              </span>
            </div>
            <span className="font-mono text-[11px] font-semibold text-emerald-800">
              {numeroDocumento}
            </span>
          </div>
        ) : estado === 'FIRMADO' ? (
          <div className="flex items-center justify-between px-6 py-2.5 bg-sky-50 border-b border-sky-200 text-sky-950 text-xs">
            <div className="flex items-center space-x-2">
              <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold bg-sky-200 text-sky-950 uppercase tracking-wide">
                FIRMADO
              </span>
              <span className="font-medium">
                Firma PAdES verificada e inmutable (WORM). La validación pública del CVD permanecerá inactiva hasta la emisión oficial.
              </span>
            </div>
            <span className="font-mono text-[11px] font-semibold text-sky-800">
              {numeroDocumento}
            </span>
          </div>
        ) : esPreparadoCongelado ? (
          <div className="flex items-center justify-between px-6 py-2.5 bg-indigo-50 border-b border-indigo-200 text-indigo-950 text-xs">
            <div className="flex items-center space-x-2">
              <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold bg-indigo-200 text-indigo-950 uppercase tracking-wide">
                {estado}
              </span>
              <span className="font-medium">
                Versión congelada y numerada — Pendiente de suscripción digital con DNIe. Sin emisión oficial aún.
              </span>
            </div>
            <span className="font-mono text-[11px] font-semibold text-indigo-800">
              {numeroDocumento}
            </span>
          </div>
        ) : (
          <div className="flex items-center justify-between px-6 py-2.5 bg-amber-50 border-b border-amber-200 text-amber-900 text-xs">
            <div className="flex items-center space-x-2">
              <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold bg-amber-200 text-amber-950 uppercase tracking-wide">
                Borrador
              </span>
              <span className="font-medium">
                Documento preliminar en elaboración — Sin validez jurídica ni numeración oficial definitiva.
              </span>
            </div>
            <span className="text-[11px] text-amber-700">D.S. N.º 011-2026-PCM</span>
          </div>
        )}

        {/* Visor de Contenido */}
        <div className="flex-1 bg-slate-100 flex items-center justify-center p-2 relative overflow-hidden">
          {cargando && (
            <div className="flex flex-col items-center space-y-3">
              <div className="w-8 h-8 border-3 border-blue-600 border-t-transparent rounded-full animate-spin" />
              <p className="text-xs font-medium text-slate-600">
                {esFirmadoOEmitido
                  ? 'Verificando integridad SHA-256 y cargando PDF firmado...'
                  : esPreparadoCongelado
                    ? 'Verificando hash y cargando PDF congelado...'
                    : 'Generando vista previa A4...'}
              </p>
            </div>
          )}

          {error && (
            <div className="max-w-md p-4 bg-white rounded-lg border border-red-200 shadow-sm text-center">
              <div className="text-red-500 font-bold mb-1 text-sm">Error al cargar PDF</div>
              <p className="text-xs text-slate-600 mb-3">{error}</p>
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded transition"
              >
                Cerrar
              </button>
            </div>
          )}

          {!cargando && !error && pdfUrl && (
            <iframe
              key={pdfUrl}
              src={`${pdfUrl}#toolbar=0&navpanes=0`}
              title="Visor de Memorando A4"
              className="w-full h-full rounded border border-slate-300 shadow-inner bg-white"
            />
          )}
        </div>

        {/* Pie del Modal */}
        <div className="flex items-center justify-between px-6 py-3 border-t border-slate-200 bg-slate-50 text-xs text-slate-500">
          <div>
            Identificador interno: <code className="font-mono text-slate-700">{documentoId}</code>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 transition"
          >
            Cerrar ventana
          </button>
        </div>
      </div>
    </div>
  );
};

export default ModalVistaPreviaPdf;
