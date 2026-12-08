import React, { useEffect, useRef, useState } from 'react';
import { Download, Eye, FileText, Loader2, RefreshCw } from 'lucide-react';
import {
  motorDocumentalService,
  type VistaPreviaEnVivoPayload,
} from '../../services/motorDocumental.service';
import {
  memorandosService,
  type EstadoDocumentoInterno,
} from '../../services/memorandos.service';

export interface PanelVistaPreviaA4Props {
  documentoId?: string;
  estadoDocumento: EstadoDocumentoInterno;
  esCongelado: boolean;
  esFirmadoPades?: boolean;
  plantillaCodigo?: string | null;
  numeroDocumento?: string | null;
  payloadVistaPrevia: VistaPreviaEnVivoPayload | null;
  versionGuardadaKey: string;
}

export const PanelVistaPreviaA4: React.FC<PanelVistaPreviaA4Props> = ({
  documentoId,
  estadoDocumento,
  esCongelado,
  esFirmadoPades,
  numeroDocumento,
  payloadVistaPrevia,
  versionGuardadaKey,
}) => {
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [cargando, setCargando] = useState<boolean>(false);
  const [errorPreview, setErrorPreview] = useState<string | null>(null);
  const [ultimoSyncTs, setUltimoSyncTs] = useState<string | null>(null);
  const [triggerManual, setTriggerManual] = useState<number>(0);

  const blobUrlActualRef = useRef<string | null>(null);

  const actualizarBlobUrl = (blob: Blob) => {
    if (blobUrlActualRef.current) {
      URL.revokeObjectURL(blobUrlActualRef.current);
    }
    const nextUrl = URL.createObjectURL(blob);
    blobUrlActualRef.current = nextUrl;
    setPdfUrl(nextUrl);
  };

  useEffect(() => {
    return () => {
      if (blobUrlActualRef.current) {
        URL.revokeObjectURL(blobUrlActualRef.current);
        blobUrlActualRef.current = null;
      }
    };
  }, []);

  const payloadSerializado = payloadVistaPrevia ? JSON.stringify(payloadVistaPrevia) : '';

  useEffect(() => {
    if (!esCongelado && !payloadVistaPrevia?.area_emisora_id) {
      return;
    }

    const controller = new AbortController();
    const delayMs = esCongelado ? 50 : 380;

    const timer = window.setTimeout(async () => {
      setCargando(true);
      setErrorPreview(null);
      try {
        let blob: Blob;
        if (esCongelado && documentoId) {
          if ((estadoDocumento === 'FIRMADO' || estadoDocumento === 'EMITIDO') && esFirmadoPades !== false) {
            try {
              blob = await memorandosService.descargarPdfFirmado(
                documentoId,
                controller.signal,
              );
            } catch (errFirmado: unknown) {
              if (controller.signal.aborted) return;
              const errHttp = errFirmado as { status?: number; response?: { status?: number } };
              const status = errHttp?.status ?? errHttp?.response?.status;
              if (status === 404 || status === 409) {
                blob = await motorDocumentalService.descargarVistaPreviaPdfCongelado(
                  documentoId,
                  controller.signal,
                );
              } else {
                throw errFirmado;
              }
            }
          } else {
            blob = await motorDocumentalService.descargarVistaPreviaPdfCongelado(
              documentoId,
              controller.signal,
            );
          }
        } else if (payloadVistaPrevia) {
          blob = await motorDocumentalService.obtenerVistaPreviaPdfEnVivo(
            payloadVistaPrevia,
            controller.signal,
          );
        } else {
          return;
        }
        if (controller.signal.aborted) return;
        actualizarBlobUrl(blob);
        setUltimoSyncTs(
          new Date().toLocaleTimeString('es-PE', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          }),
        );
      } catch (err: unknown) {
        if (controller.signal.aborted) return;
        const msg =
          err instanceof Error
            ? err.message
            : 'No se pudo generar la vista previa A4 en este momento.';
        setErrorPreview(msg);
      } finally {
        if (!controller.signal.aborted) {
          setCargando(false);
        }
      }
    }, delayMs);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [esCongelado, documentoId, estadoDocumento, payloadSerializado, versionGuardadaKey, triggerManual]);

  const descargarPdfPreview = () => {
    if (!pdfUrl) return;
    const link = document.createElement('a');
    link.href = pdfUrl;
    link.download = numeroDocumento
      ? `${numeroDocumento.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`
      : `vista-previa-${payloadVistaPrevia?.tipo_documental_codigo ?? 'DOC'}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  return (
    <div
      className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col"
      data-testid="panel-vista-previa-a4"
    >
      {/* Cabecera del panel de vista previa */}
      <div className="px-4 py-3 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <FileText className="w-4 h-4 text-sky-300 shrink-0" />
          <div className="min-w-0">
            <h2 className="text-xs font-bold tracking-wide uppercase truncate">
              Vista Previa A4
            </h2>
            <p className="text-[11px] text-slate-300">
              {esCongelado
                ? estadoDocumento === 'EMITIDO'
                  ? 'Documento emitido'
                  : estadoDocumento === 'FIRMADO'
                    ? 'Documento firmado digitalmente'
                    : 'Versión preparada'
                : 'Vista previa en vivo'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold ${
              cargando
                ? 'bg-amber-500/20 text-amber-200 border border-amber-400/30'
                : errorPreview
                  ? 'bg-red-500/20 text-red-200 border border-red-400/30'
                  : 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/30'
            }`}
            data-testid="preview-sync-status"
          >
            {cargando ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin" />
                Renderizando PDF...
              </>
            ) : errorPreview ? (
              'Error de vista previa'
            ) : ultimoSyncTs ? (
              `Sincronizada · ${ultimoSyncTs}`
            ) : (
              'Esperando datos...'
            )}
          </span>

          <button
            type="button"
            onClick={() => setTriggerManual((v) => v + 1)}
            title="Actualizar vista previa PDF A4"
            className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${cargando ? 'animate-spin' : ''}`} />
          </button>

          {pdfUrl && (
            <button
              type="button"
              onClick={descargarPdfPreview}
              title="Descargar copia PDF vista previa"
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold transition"
            >
              <Download className="w-3 h-3" />
              PDF
            </button>
          )}
        </div>
      </div>

      {/* Cuerpo del visor PDF */}
      <div className="bg-slate-100 relative min-h-[600px] lg:h-[calc(100vh-12rem)] flex flex-col">
        {errorPreview && (
          <div className="m-3 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
            <strong>Aviso de vista previa:</strong> {errorPreview}
          </div>
        )}

        {!pdfUrl && !errorPreview && (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-500 gap-2">
            <Eye className="w-8 h-8 text-slate-400" />
            <p className="text-xs font-medium">
              {cargando
                ? 'Generando documento PDF A4 institucional...'
                : 'Seleccione el área emisora para visualizar la maquetación A4 en vivo.'}
            </p>
          </div>
        )}

        {pdfUrl && (
          <iframe
            key={pdfUrl}
            title="Vista previa PDF institucional A4 en tiempo real"
            src={`${pdfUrl}#view=FitH`}
            className="w-full flex-1 border-0 bg-slate-200"
            data-testid="iframe-vista-previa-a4"
          />
        )}
      </div>
    </div>
  );
};
