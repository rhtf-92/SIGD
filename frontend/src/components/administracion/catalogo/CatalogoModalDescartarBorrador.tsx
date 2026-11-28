import React, { useState } from 'react';
import type { CatalogoBorrador } from '../../../services/catalogoInstitucionalService';

interface CatalogoModalDescartarBorradorProps {
  borrador: CatalogoBorrador;
  onCerrar: () => void;
  onConfirmarDescarte: (borradorId: string, motivo: string) => Promise<void>;
}

export function CatalogoModalDescartarBorrador({
  borrador,
  onCerrar,
  onConfirmarDescarte,
}: CatalogoModalDescartarBorradorProps) {
  const [motivo, setMotivo] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const codigoLabel = `${borrador.codigo_catalogo || 'TUPA'} ${borrador.anio}-V${borrador.numero_version}`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const motivoLimpio = motivo.trim();
    if (motivoLimpio.length < 3) {
      setError('Debe ingresar obligatoriamente el motivo del descarte (mínimo 3 caracteres).');
      return;
    }
    setError(null);
    setEnviando(true);
    try {
      await onConfirmarDescarte(borrador.borrador_id, motivoLimpio);
      onCerrar();
    } catch (err: any) {
      setError(
        err?.problemDetails?.detail ||
          err?.response?.data?.detail ||
          err?.response?.data?.message ||
          err?.message ||
          'No se pudo descartar el borrador.',
      );
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="titulo-modal-descartar-borrador"
    >
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-2xl bg-white shadow-2xl overflow-hidden border border-slate-200">
        <div className="flex items-center justify-between border-b border-rose-200 px-6 py-4 bg-rose-50/80">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-600 text-white text-lg font-bold shadow-xs">
              🗑️
            </span>
            <div>
              <h3 id="titulo-modal-descartar-borrador" className="text-base font-extrabold text-slate-900">
                Descartar Borrador de Catálogo
              </h3>
              <p className="text-xs font-bold text-rose-800">
                {codigoLabel} · Estado actual: {borrador.estado}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCerrar}
            disabled={enviando}
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-200 hover:text-slate-700 transition cursor-pointer"
            aria-label="Cerrar modal"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-4 text-xs">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Versión seleccionada
              </span>
              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-extrabold text-amber-900">
                Año {borrador.anio} · Versión V{borrador.numero_version}
              </span>
            </div>
            <p className="font-bold text-slate-900 text-sm">{borrador.denominacion}</p>
            <p className="text-[11px] text-slate-600">
              Conceptos registrados: <strong>{borrador.total_conceptos ?? 0}</strong>
            </p>
          </div>

          <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-rose-950 leading-relaxed space-y-1">
            <strong className="block font-extrabold text-rose-900">
              Advertencia de inhabilitación permanente:
            </strong>
            <p>
              Al confirmar, esta versión cambiará a estado <code>DESCARTADO</code> y{' '}
              <strong>no podrá utilizarse, editarse ni publicarse como versión activa</strong>.
            </p>
            <p className="text-[11px] text-rose-800">
              No se eliminarán registros físicos; su información se conservará íntegramente para auditoría WORM y la numeración correlativa continuará con V{borrador.numero_version + 1} sin reutilizar V{borrador.numero_version}.
            </p>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-rose-800 font-bold">
              ⚠️ {error}
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="motivo-descarte-borrador" className="block font-black text-slate-800 uppercase tracking-wider text-[11px]">
              Motivo obligatorio del descarte <span className="text-rose-600">*</span>
            </label>
            <textarea
              id="motivo-descarte-borrador"
              rows={3}
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Ej.: Borrador generado por error operativo / Revisión reemplazada por nueva actualización normativa..."
              className="w-full rounded-xl border border-slate-300 p-3 text-xs text-slate-800 outline-none focus:border-rose-600 focus:ring-1 focus:ring-rose-600"
              required
            />
            <p className="text-[10px] text-slate-500">
              Se registrará su usuario, fecha, hora y este motivo en la bitácora de auditoría institucional.
            </p>
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onCerrar}
              disabled={enviando}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 font-bold text-slate-700 hover:bg-slate-100 transition cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={enviando || motivo.trim().length < 3}
              className="rounded-xl bg-rose-600 px-4 py-2 font-bold text-white shadow-xs hover:bg-rose-700 disabled:opacity-50 transition cursor-pointer"
            >
              {enviando ? 'Descartando...' : 'Confirmar Descarte'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
