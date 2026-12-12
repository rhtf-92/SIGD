import { useEffect, useState } from 'react';
import { vueltoVisual } from './CajaTesoreria';
import type { OrdenFinanciera } from '../../services/tesoreriaService';

interface ModalCobroPresencialProps {
  orden: OrdenFinanciera;
  busy: boolean;
  onCerrar: () => void;
  onConfirmar: (efectivoRecibido: string) => void;
}

export function ModalCobroPresencial({
  orden,
  busy,
  onCerrar,
  onConfirmar,
}: ModalCobroPresencialProps) {
  const [efectivoRecibido, setEfectivoRecibido] = useState<string>('');
  const [confirmado, setConfirmado] = useState<boolean>(false);

  // Cerrar con Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onCerrar();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [busy, onCerrar]);

  const vuelto = vueltoVisual(orden.importe, efectivoRecibido);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (vuelto !== null && confirmado && !busy) {
      onConfirmar(efectivoRecibido);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-cobro-titulo"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4"
    >
      <div className="relative flex w-full max-w-lg max-h-[90vh] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
        {/* Cabecera fija del Modal */}
        <div className="shrink-0 flex items-start justify-between border-b border-slate-100 px-5 py-4 sm:px-6">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-[#004D9E] border border-slate-300">
              M10 · Tesorería Institucional
            </span>
            <h2 id="modal-cobro-titulo" className="mt-1.5 text-lg sm:text-xl font-bold text-slate-900">
              Cobro Presencial en Caja
            </h2>
            <p className="text-xs text-slate-500">
              Recepción presencial de tasa administrativa en efectivo del IESTP «Suiza».
            </p>
          </div>
          <button
            type="button"
            onClick={onCerrar}
            disabled={busy}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition disabled:opacity-40 cursor-pointer"
            aria-label="Cerrar ventana de cobro"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          {/* Cuerpo con scroll interno */}
          <div className="flex-1 overflow-y-auto px-5 py-4 sm:px-6 space-y-4">
            {/* Ficha Resumen de la Orden */}
            <div className="space-y-2.5 rounded-xl bg-slate-50 p-3.5 border border-slate-200 text-sm">
              <div className="flex items-center justify-between border-b border-slate-200/60 pb-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">CUT:</span>
                <span className="font-mono font-bold text-[#004D9E] bg-white px-2.5 py-0.5 rounded border border-slate-300 shadow-2xs">
                  {orden.cut || 'EXP-PENDIENTE'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 border-b border-slate-200/60 pb-2">
                <div>
                  <span className="block text-xs text-slate-500">Titular / Solicitante:</span>
                  <span className="font-semibold text-slate-800">
                    {orden.nombre_solicitante || 'Solicitante Registrado'}
                  </span>
                </div>
                <div>
                  <span className="block text-xs text-slate-500">Documento / DNI:</span>
                  <span className="font-mono text-slate-800">
                    {orden.documento_solicitante || '—'}
                  </span>
                </div>
              </div>

              <div className="border-b border-slate-200/60 pb-2">
                <span className="block text-xs text-slate-500">Procedimiento TUPA:</span>
                <span className="font-medium text-slate-900">
                  {orden.procedimiento} · {orden.denominacion || orden.concepto}
                </span>
              </div>

              <div className="flex items-center justify-between pt-0.5">
                <span className="text-sm font-semibold text-slate-700">Tarifa Oficial a Cobrar:</span>
                <span className="text-2xl font-black text-[#004D9E]">
                  S/ {orden.importe} <span className="text-xs font-bold text-slate-500">PEN</span>
                </span>
              </div>
            </div>

            {/* Efectivo en caja */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="efectivoRecibido" className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                  Efectivo Recibido (S/):
                </label>
                <button
                  type="button"
                  onClick={() => setEfectivoRecibido(orden.importe)}
                  className="text-xs font-bold text-[#004D9E] hover:underline cursor-pointer"
                >
                  Cobrar importe exacto (S/ {orden.importe})
                </button>
              </div>
              <div className="relative">
                <span className="absolute left-3.5 top-2.5 text-sm font-bold text-slate-400">S/</span>
                <input
                  id="efectivoRecibido"
                  name="efectivoRecibido"
                  type="text"
                  inputMode="decimal"
                  autoFocus
                  placeholder={orden.importe}
                  value={efectivoRecibido}
                  onChange={e => setEfectivoRecibido(e.target.value.trim())}
                  required
                  className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-base font-semibold text-slate-900 focus:border-[#004D9E] focus:outline-none focus:ring-2 focus:ring-[#004D9E]/20 transition"
                />
              </div>
            </div>

            {/* Cálculo del Vuelto */}
            <div
              aria-live="polite"
              className={
                "rounded-lg p-3 text-sm font-medium transition-colors border " +
                (vuelto !== null
                  ? "bg-slate-100 text-slate-900 border-slate-300"
                  : efectivoRecibido
                  ? "bg-amber-50 text-amber-900 border-amber-200"
                  : "bg-slate-50 text-slate-600 border-slate-200")
              }
            >
              {vuelto !== null ? (
                <div className="flex items-center justify-between">
                  <span>Vuelto a entregar al administrado:</span>
                  <span className="text-base font-extrabold text-slate-900">S/ {vuelto}</span>
                </div>
              ) : efectivoRecibido ? (
                <span>El efectivo ingresado es insuficiente o no tiene dos decimales válidos.</span>
              ) : (
                <span>Ingrese el efectivo recibido o seleccione «Cobrar importe exacto».</span>
              )}
            </div>

            {/* Checkbox de Confirmación */}
            <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-700 cursor-pointer hover:bg-slate-50 transition">
              <input
                type="checkbox"
                checked={confirmado}
                onChange={e => setConfirmado(e.target.checked)}
                required
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#004D9E] focus:ring-[#004D9E]"
              />
              <span>
                Confirmo la recepción efectiva del dinero en la ventanilla de Tesorería. En entorno de demostración, este registro es un ensayo verificado sin dinero real.
              </span>
            </label>
          </div>

          {/* Footer fijo con botones siempre visibles */}
          <div className="shrink-0 flex items-center justify-end gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3.5 sm:px-6">
            <button
              type="button"
              onClick={onCerrar}
              disabled={busy}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 transition disabled:opacity-40 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={busy || vuelto === null || !confirmado}
              className="inline-flex items-center gap-2 rounded-lg bg-[#004D9E] px-5 py-2 text-sm font-bold text-white shadow-xs hover:bg-[#003B7A] transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              {busy ? (
                <>
                  <span className="animate-spin text-sm">⏳</span>
                  <span>Registrando cobro…</span>
                </>
              ) : (
                <>
                  <span>✓</span>
                  <span>Confirmar cobro y emitir recibo</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
