import { useEffect, useState } from 'react';
import { descargarDocumentoSeguro } from '../../services/descargaDocumentoService';
import type { OrdenFinanciera } from '../../services/tesoreriaService';

export interface ComprobantePreviewModalProps {
  orden: OrdenFinanciera;
  onCerrar: () => void;
}

/**
 * Modal de vista previa, descarga, impresión térmica 80 mm y reimpresión idempotente de comprobantes.
 * Nunca genera un nuevo pago ni incrementa correlativos al consultar o reimprimir.
 */
export function ComprobantePreviewModal({ orden, onCerrar }: ComprobantePreviewModalProps) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [reimpresion, setReimpresion] = useState(false);
  const [formato, setFormato] = useState<'80mm' | 'original'>('80mm');

  const construirUrlEndpoint = (opts: { descargar?: boolean; formatoSel?: '80mm' | 'original'; reimp?: boolean }) => {
    const base = orden.cut
      ? `/api/v1/tesoreria/pasarela/expedientes/${encodeURIComponent(orden.cut)}/comprobante/pdf`
      : `/api/v1/tesoreria/ordenes/${encodeURIComponent(orden.id)}/comprobante/pdf`;
    const params = new URLSearchParams();
    params.set('formato', opts.formatoSel ?? formato);
    if (opts.descargar) params.set('descargar', '1');
    if (opts.reimp) params.set('reimpresion', '1');
    return `${base}?${params.toString()}`;
  };

  useEffect(() => {
    let cancelado = false;
    let urlActual: string | null = null;
    setCargando(true);
    setError('');

    const urlBase = construirUrlEndpoint({ formatoSel: formato, reimp: reimpresion });
    descargarDocumentoSeguro(
      urlBase,
      `Comprobante_${orden.cut ?? orden.codigo}.pdf`,
      { soloBlob: true },
    ).then((res) => {
      if (cancelado) {
        if (res.urlBlob) URL.revokeObjectURL(res.urlBlob);
        return;
      }
      if (!res.ok || !res.urlBlob) {
        setError(res.detalle || res.mensaje || 'No se pudo cargar la vista previa del comprobante.');
        setBlobUrl(null);
      } else {
        urlActual = res.urlBlob;
        setBlobUrl(res.urlBlob);
      }
    }).catch(() => {
      if (!cancelado) {
        setError('Error de conexión al recuperar la vista previa del comprobante.');
      }
    }).finally(() => {
      if (!cancelado) setCargando(false);
    });

    return () => {
      cancelado = true;
      if (urlActual) URL.revokeObjectURL(urlActual);
    };
  }, [orden.id, orden.cut, formato, reimpresion]);

  const imprimirComprobante = () => {
    if (!blobUrl) return;
    setAviso('Abriendo diálogo de impresión del comprobante existente (sin nuevo cobro ni nuevo correlativo).');
    const frame = document.getElementById('sigd-preview-comprobante-frame') as HTMLIFrameElement | null;
    if (frame?.contentWindow) {
      try {
        frame.contentWindow.focus();
        frame.contentWindow.print();
        return;
      } catch {
        // Fallback a pestaña nueva si el navegador restringe print() dentro de iframe
      }
    }
    window.open(blobUrl, '_blank', 'noopener,noreferrer');
  };

  const descargarPdf = async () => {
    setError('');
    setAviso('');
    const res = await descargarDocumentoSeguro(
      construirUrlEndpoint({ descargar: true, formatoSel: formato, reimp: reimpresion }),
      `Comprobante_80mm_${orden.cut ?? orden.codigo}.pdf`,
      { abrirEnPestaña: false },
    );
    if (!res.ok) {
      setError(res.detalle || res.mensaje || 'No se pudo descargar el comprobante.');
    } else {
      setAviso('PDF descargado sin generar cobro ni correlativo adicional.');
    }
  };

  const reimprimirMismoComprobante = () => {
    setAviso('Reimpresión solicitada sobre el mismo comprobante verificado (correlativo intacto).');
    setReimpresion(true);
    setFormato('80mm');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Vista previa de comprobante ${orden.referencia ?? orden.codigo}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
    >
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
              Comprobante interno de Tesorería · Formato térmico 80 mm
            </p>
            <h3 className="text-base font-bold text-slate-900">
              {orden.referencia ? `Recibo ${orden.referencia}` : orden.codigo} · {orden.cut ?? 'Sin CUT'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onCerrar}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Cerrar
          </button>
        </header>

        <div className="border-b border-emerald-200 bg-emerald-50 px-5 py-2 text-xs text-emerald-900">
          Operación ya pagada y verificada ({orden.referencia ?? 'Recibo emitido'} · S/ {orden.importe}). No constituye boleta ni factura electrónica SUNAT.
        </div>

        {aviso && (
          <p role="status" className="mx-5 mt-3 rounded border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
            {aviso}
          </p>
        )}
        {error && (
          <p role="alert" className="mx-5 mt-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => { setFormato('80mm'); setReimpresion(false); }}
              aria-pressed={formato === '80mm'}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                formato === '80mm'
                  ? 'border-[#006EC7] bg-[#006EC7] text-white'
                  : 'border-slate-300 bg-white text-slate-700'
              }`}
            >
              Ticket térmico 80 mm
            </button>
            {orden.documento_id && (
              <button
                type="button"
                onClick={() => { setFormato('original'); setReimpresion(false); }}
                aria-pressed={formato === 'original'}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                  formato === 'original'
                    ? 'border-[#006EC7] bg-[#006EC7] text-white'
                    : 'border-slate-300 bg-white text-slate-700'
                }`}
              >
                Archivo original almacenado
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!blobUrl || cargando}
              onClick={imprimirComprobante}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              Imprimir (80 mm)
            </button>
            <button
              type="button"
              disabled={cargando}
              onClick={() => void descargarPdf()}
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              Descargar PDF
            </button>
            <button
              type="button"
              disabled={cargando}
              onClick={reimprimirMismoComprobante}
              className="rounded-lg bg-[#006EC7] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#005294] disabled:opacity-50"
            >
              Reimprimir mismo comprobante
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto bg-slate-100 p-4">
          {cargando && (
            <p role="status" className="py-10 text-center text-sm text-slate-600">
              Generando vista previa autorizada del comprobante…
            </p>
          )}
          {!cargando && blobUrl && (
            <iframe
              id="sigd-preview-comprobante-frame"
              title="Vista previa PDF de comprobante de pago"
              src={blobUrl}
              className="mx-auto h-[58vh] w-full max-w-md rounded border border-slate-300 bg-white shadow-sm"
            />
          )}
        </div>
      </div>
    </div>
  );
}
