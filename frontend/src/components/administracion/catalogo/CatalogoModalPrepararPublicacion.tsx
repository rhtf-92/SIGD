import type { PreparacionBorradorResponse } from '../../../services/catalogoInstitucionalService';

interface CatalogoModalPrepararPublicacionProps {
  preparacion: PreparacionBorradorResponse;
  onCerrar: () => void;
  onContinuarPublicacion: () => void;
}

export function CatalogoModalPrepararPublicacion({
  preparacion,
  onCerrar,
  onContinuarPublicacion,
}: CatalogoModalPrepararPublicacionProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl bg-white shadow-2xl overflow-hidden border border-slate-200">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-slate-50">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-100 text-indigo-800 text-base font-bold">
              🔐
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Preparación Institucional de Publicación
              </h3>
              <p className="text-xs text-slate-500">
                {preparacion.codigo_catalogo} {preparacion.anio}-V{preparacion.numero_version}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCerrar}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 transition"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4 text-xs">
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-indigo-950 text-sm">
                Integridad Criptográfica Verificada
              </span>
              <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-bold text-emerald-800">
                HASH CALCULADO
              </span>
            </div>
            <p className="text-slate-600">
              Se ha congelado y sellado el estado canónico de los {preparacion.total_conceptos} conceptos activos. Este hash garantiza que no existan modificaciones concurrentes silenciosas antes de la aprobación final.
            </p>
            <div className="rounded-lg bg-white p-2.5 font-mono text-[11px] text-slate-700 border border-indigo-100 break-all select-all">
              <span className="text-indigo-600 font-bold">SHA-256: </span>{preparacion.hash_integridad}
            </div>
            <div className="text-[10px] text-slate-500 flex justify-between items-center pt-1">
              <span>Validez de preparación: 24 horas</span>
              <span>Expira: {new Date(preparacion.fecha_expiracion).toLocaleString()}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <span className="text-xl font-bold text-slate-800 block">
                {preparacion.total_conceptos}
              </span>
              <span className="text-[11px] text-slate-500 font-medium">Conceptos Activos</span>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
              <span className="text-xl font-bold text-emerald-700 block">
                {preparacion.conceptos_nuevos?.length ?? 0}
              </span>
              <span className="text-[11px] text-emerald-700 font-medium">Nuevos / Incorporados</span>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
              <span className="text-xl font-bold text-amber-700 block">
                {preparacion.conceptos_modificados?.length ?? 0}
              </span>
              <span className="text-[11px] text-amber-700 font-medium">Modificados</span>
            </div>
            <div className="rounded-xl border border-red-200 bg-red-50 p-3">
              <span className="text-xl font-bold text-red-700 block">
                {preparacion.conceptos_retirados?.length ?? 0}
              </span>
              <span className="text-[11px] text-red-700 font-medium">Retirados</span>
            </div>
          </div>

          {preparacion.cambios_tarifas_requisitos && preparacion.cambios_tarifas_requisitos.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3 space-y-2">
              <strong className="text-amber-900 block font-semibold text-xs">
                ⚠️ Variaciones de Tarifas y Requisitos Detectadas ({preparacion.cambios_tarifas_requisitos.length}):
              </strong>
              <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                {preparacion.cambios_tarifas_requisitos.map((c: any) => (
                  <div key={c.codigo} className="rounded-lg bg-white p-2 border border-amber-100 text-[11px]">
                    <div className="flex justify-between font-bold text-slate-800">
                      <span>{c.codigo} - {c.nombre}</span>
                      {c.cambioTarifas && <span className="text-amber-700">Cambio Tarifa</span>}
                    </div>
                    {c.anterior?.monto_texto && c.nuevo?.monto_texto && (
                      <div className="text-slate-600">
                        Tarifa: {c.anterior.monto_texto} ➔ <strong className="text-emerald-700">{c.nuevo.monto_texto}</strong>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-slate-600 space-y-1">
            <strong className="block text-slate-800 font-semibold">Siguiente paso:</strong>
            <p>
              Para convertir este borrador en una publicación oficial vigente y generar su snapshot histórico inmutable WORM, debe registrar formalmente la Resolución Directoral de aprobación.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-6 py-3 bg-slate-50">
          <button
            type="button"
            onClick={onCerrar}
            className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
          >
            Cerrar Vista Previa
          </button>
          <button
            type="button"
            onClick={onContinuarPublicacion}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 transition flex items-center gap-1.5 shadow-xs"
          >
            <span>Continuar a Publicación Formal (R.D.)</span>
            <span>➔</span>
          </button>
        </div>
      </div>
    </div>
  );
}
