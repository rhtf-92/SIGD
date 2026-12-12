import { useState } from 'react';
import { apiClient } from '../../api/client';
import { publicRequest, publicTrackingHeaders } from '../../services/radicacionPublicaService';

export interface EstadoOrdenPosterior {
  estado: string;
  ordenId?: string;
  codigo?: string;
  importe?: string;
  moneda?: string;
  concepto?: string;
  procedimiento?: string;
  fechaEmision?: string;
  fechaVencimiento?: string;
  documentoId?: string;
  mensaje: string;
}

export function OrdenPosteriorRadicacion({
  expedienteId,
  cut,
  publico,
  inicial,
}: {
  expedienteId: string;
  cut: string;
  publico: boolean;
  inicial?: EstadoOrdenPosterior;
}) {
  const [estado, setEstado] = useState<EstadoOrdenPosterior | undefined>(inicial);
  const [cantidad, setCantidad] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [descargando, setDescargando] = useState(false);
  const [error, setError] = useState('');

  async function reintentar() {
    setOcupado(true);
    setError('');
    try {
      const data = cantidad ? { cantidad: Number(cantidad) } : {};
      const response = publico
        ? await publicRequest<EstadoOrdenPosterior>(`/expedientes/${expedienteId}/orden-pago`, {
            method: 'POST',
            headers: publicTrackingHeaders(cut),
            body: JSON.stringify(data),
          })
        : await apiClient.post<EstadoOrdenPosterior>(`/api/v1/tramites/${expedienteId}/orden-pago`, data);
      setEstado(response.data);
    } catch {
      setError('No se pudo obtener la orden. Su expediente y CUT permanecen registrados; puede reintentar.');
    } finally {
      setOcupado(false);
    }
  }

  async function handleDescargarPdf() {
    if (descargando) return;
    setDescargando(true);
    setError('');
    try {
      const url = estado?.ordenId
        ? `/api/v1/tramites/ordenes/${estado.ordenId}/pdf`
        : `/api/v1/tramites/${expedienteId}/orden-pago/pdf`;

      const response = await apiClient.get<Blob>(url, {
        responseType: 'blob',
        headers: publico ? publicTrackingHeaders(cut) : undefined,
      });
      const blob = new Blob([response.data], { type: 'application/pdf' });
      const downloadUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = `Orden_Pago_${estado?.codigo || cut}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(downloadUrl);
    } catch (e) {
      console.error('Error al descargar orden de pago PDF:', e);
      setError('No se pudo descargar el PDF de la orden de pago. Puede imprimirla o consultarla en Tesorería.');
    } finally {
      setDescargando(false);
    }
  }

  async function handleImprimirPdf() {
    try {
      const url = estado?.ordenId
        ? `/api/v1/tramites/ordenes/${estado.ordenId}/pdf`
        : `/api/v1/tramites/${expedienteId}/orden-pago/pdf`;
      const response = await apiClient.get<Blob>(url, {
        responseType: 'blob',
        headers: publico ? publicTrackingHeaders(cut) : undefined,
      });
      const blob = new Blob([response.data], { type: 'application/pdf' });
      const blobUrl = window.URL.createObjectURL(blob);
      const ventana = window.open(blobUrl, '_blank');
      if (ventana) ventana.focus();
    } catch (e) {
      console.error('Error al abrir orden de pago para impresión:', e);
      window.print();
    }
  }

  if (estado?.estado === 'GRATUITO') {
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-left">
        <div className="flex items-center gap-2 text-emerald-800 font-bold text-sm">
          <span>✓</span>
          <span>Procedimiento Gratuito</span>
        </div>
        <p className="mt-1 text-xs text-emerald-700">
          Este trámite no está sujeto al pago de tasas TUPA. Su expediente pasa directamente a calificación.
        </p>
      </div>
    );
  }

  const tieneOrdenValida = Boolean(estado?.codigo && estado?.importe);

  return (
    <section
      aria-label="Orden de Pago Institucional"
      className="my-5 overflow-hidden rounded-2xl border-2 border-[#0052CC]/30 bg-gradient-to-b from-blue-50/90 via-white to-blue-50/40 p-5 sm:p-6 text-left shadow-md"
    >
      {/* Encabezado con insignia */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-blue-200/80 pb-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0052CC] text-white shadow-sm">
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <rect x="2" y="5" width="20" height="14" rx="2" />
              <line x1="2" y1="10" x2="22" y2="10" />
            </svg>
          </div>
          <div>
            <span className="inline-flex items-center rounded-full bg-blue-100 px-2.5 py-0.5 text-[11px] font-extrabold text-[#0047AB]">
              TESORERÍA INSTITUCIONAL
            </span>
            <h3 className="text-base sm:text-lg font-black text-slate-900">
              Orden de Pago Emitida para Expediente {cut}
            </h3>
          </div>
        </div>
        {tieneOrdenValida && (
          <span className="inline-flex items-center rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900 border border-amber-200">
            PENDIENTE DE COBRO EN CAJA
          </span>
        )}
      </div>

      {/* Mensaje de estado */}
      <p role="status" className="mt-3 text-xs sm:text-sm text-slate-700 leading-relaxed">
        {estado?.mensaje ?? 'Su expediente ha sido radicado. A continuación se presenta su Orden de Pago oficial.'}
      </p>

      {/* Detalle visual de la orden */}
      {tieneOrdenValida && (
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3 rounded-xl border border-blue-200/70 bg-white p-4 shadow-xs">
          <div className="border-b sm:border-b-0 sm:border-r border-slate-200 pb-2 sm:pb-0 sm:pr-3">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Número de Orden</span>
            <p className="mt-0.5 font-mono text-sm sm:text-base font-extrabold text-[#0052CC] break-all">
              {estado?.codigo}
            </p>
          </div>
          <div className="border-b sm:border-b-0 sm:border-r border-slate-200 pb-2 sm:pb-0 sm:px-3">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Monto Oficial TUPA</span>
            <p className="mt-0.5 text-lg sm:text-xl font-black text-slate-900">
              S/ {estado?.importe} <span className="text-xs font-semibold text-slate-600">{estado?.moneda ?? 'PEN'}</span>
            </p>
          </div>
          <div className="sm:pl-3">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Plazo de Vencimiento</span>
            <p className="mt-0.5 text-xs sm:text-sm font-semibold text-amber-800">
              15 días hábiles (LPAG Art. 143)
            </p>
          </div>
        </div>
      )}

      {/* Instrucciones al ciudadano */}
      <div className="mt-4 rounded-xl border border-blue-100 bg-blue-50/60 p-3.5 text-xs text-slate-700 space-y-1">
        <p className="font-semibold text-blue-900 flex items-center gap-1.5">
          <span>ℹ️</span> Instrucciones para realizar el pago:
        </p>
        <ul className="list-disc list-inside space-y-1 text-slate-600 pl-1">
          <li>El pago se efectúa exclusivamente en <strong>efectivo en la Ventanilla de Caja de Tesorería</strong> del IESTP «Suiza» (Av. Túpac Amaru Km. 4.5, Manantay - Pucallpa).</li>
          <li>Indique al tesorero su Código CUT (<strong className="font-mono text-slate-800">{cut}</strong>) o exhiba esta orden.</li>
          <li>Una vez verificado el efectivo, Caja emitirá su <strong>Comprobante / Recibo Oficial</strong> y su trámite continuará su curso regular.</li>
        </ul>
      </div>

      {/* Botonera de descarga e impresión */}
      <div className="mt-5 flex flex-wrap items-center gap-3">
        {tieneOrdenValida && (
          <>
            <button
              type="button"
              disabled={descargando}
              onClick={() => void handleDescargarPdf()}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#0038A8] to-[#0052CC] px-4 py-2.5 text-xs sm:text-sm font-bold text-white shadow-sm hover:from-[#002B80] hover:to-[#0047AB] transition cursor-pointer disabled:opacity-50"
            >
              <span>{descargando ? 'Descargando…' : '📄 Descargar Orden de Pago (PDF)'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleImprimirPdf()}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs sm:text-sm font-bold text-slate-700 shadow-xs hover:bg-slate-50 transition cursor-pointer"
            >
              <span>🖨️ Imprimir Orden</span>
            </button>
          </>
        )}

        {estado?.estado === 'REQUIERE_CANTIDAD' && (
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-800">
            <span>Cantidad de unidades:</span>
            <input
              type="number"
              min={1}
              max={10000}
              step={1}
              value={cantidad}
              onChange={(e) => setCantidad(e.target.value)}
              className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
            />
          </label>
        )}

        {(!tieneOrdenValida || estado?.estado === 'REQUIERE_CANTIDAD') && (
          <button
            type="button"
            disabled={ocupado}
            onClick={() => void reintentar()}
            className="inline-flex items-center gap-2 rounded-xl bg-[#0052CC] px-4 py-2 text-xs font-bold text-white hover:bg-[#0047AB] transition cursor-pointer"
          >
            {ocupado ? 'Consultando…' : 'Generar orden de pago'}
          </button>
        )}
      </div>

      {error && (
        <div role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs font-medium text-red-700">
          {error}
        </div>
      )}
    </section>
  );
}
