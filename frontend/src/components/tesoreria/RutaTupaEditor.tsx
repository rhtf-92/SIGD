import { useState } from "react";

export type AreaRutaTesoreria =
  | "DIRECCION"
  | "MESA_PARTES"
  | "TESORERIA"
  | "SECRETARIA_ACADEMICA"
  | "UNIDAD_ADMINISTRATIVA"
  | "AREA_ACADEMICA"
  | "PROYECTOS_PRODUCTIVOS"
  | "ENTREGA";

export interface RutaAtencionTesoreria {
  id: string;
  version: string;
  codigo: string;
  variante: string;
  seccion: string;
  concepto: string;
  unidad: string;
  montoUnitario: string | null;
  modoImporte: "FIJO" | "CONTRACTUAL" | "REVISION";
  estado: "PENDIENTE_APROBACION" | "APROBADA";
  etapas: Array<{ area: AreaRutaTesoreria; orden: number }>;
  observacion: string | null;
  actualizadoEn: string;
  aprobadoEn: string | null;
}

const AREAS: Array<{ id: AreaRutaTesoreria; label: string }> = [
  { id: "DIRECCION", label: "Dirección" },
  { id: "MESA_PARTES", label: "Mesa de Partes" },
  { id: "TESORERIA", label: "Tesorería" },
  { id: "SECRETARIA_ACADEMICA", label: "Secretaría Académica" },
  { id: "UNIDAD_ADMINISTRATIVA", label: "Unidad Administrativa" },
  { id: "AREA_ACADEMICA", label: "Área Académica" },
  { id: "PROYECTOS_PRODUCTIVOS", label: "Proyectos Productivos" },
  { id: "ENTREGA", label: "Entrega y cierre" },
];

interface Props {
  ruta: RutaAtencionTesoreria;
  puedeConfigurar: boolean;
  puedeAprobar: boolean;
  guardando: boolean;
  onGuardar: (id: string, etapas: RutaAtencionTesoreria["etapas"], observacion: string) => Promise<void>;
  onAprobar: (id: string) => Promise<void>;
}

export default function RutaTupaEditor({ ruta, puedeConfigurar, puedeAprobar, guardando, onGuardar, onAprobar }: Props) {
  const [etapas, setEtapas] = useState(ruta.etapas);
  const [observacion, setObservacion] = useState(ruta.observacion ?? "");

  function cambiarEtapa(index: number, area: AreaRutaTesoreria) {
    setEtapas((actuales) => actuales.map((etapa, etapaIndex) => etapaIndex === index ? { area, orden: index + 1 } : etapa));
  }

  function eliminarEtapa(index: number) {
    setEtapas((actuales) => actuales.filter((_, etapaIndex) => etapaIndex !== index).map((etapa, orden) => ({ ...etapa, orden: orden + 1 })));
  }

  function agregarEtapa() {
    if (etapas.length >= AREAS.length) return;
    const usada = new Set(etapas.map((etapa) => etapa.area));
    const siguiente = AREAS.find((area) => !usada.has(area.id));
    if (siguiente) setEtapas((actuales) => [...actuales, { area: siguiente.id, orden: actuales.length + 1 }]);
  }

  return (
    <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-blue-800">{ruta.codigo}{ruta.variante ? ` · ${ruta.variante.replaceAll("_", " ")}` : ""} · {ruta.version}</p>
          <h3 className="mt-1 font-bold text-slate-900">{ruta.concepto}</h3>
          <p className="mt-1 text-sm text-slate-600">Unidad de cobro: {ruta.unidad}</p>
        </div>
        <span className={`w-fit rounded-full px-3 py-1 text-xs font-bold ${ruta.estado === "APROBADA" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"}`}>
          {ruta.estado === "APROBADA" ? "Aprobada" : "Pendiente de aprobación institucional"}
        </span>
      </div>

      <ol className="mt-4 space-y-2" aria-label={`Etapas de la ruta ${ruta.codigo}`}>
        {etapas.map((etapa, index) => (
          <li key={`${ruta.id}-${index}`} className="flex flex-wrap items-center gap-2">
            <span className="w-8 text-sm font-bold text-slate-500">{index + 1}.</span>
            <select
              value={etapa.area}
              disabled={!puedeConfigurar || guardando}
              onChange={(event) => cambiarEtapa(index, event.target.value as AreaRutaTesoreria)}
              aria-label={`Área de la etapa ${index + 1} para ${ruta.codigo}`}
              className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-50"
            >
              {AREAS.map((area) => <option key={area.id} value={area.id}>{area.label}</option>)}
            </select>
            {puedeConfigurar && (
              <button type="button" disabled={guardando} onClick={() => eliminarEtapa(index)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                Quitar
              </button>
            )}
          </li>
        ))}
        {etapas.length === 0 && <li className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Ruta sin configurar. Las secuencias requieren revisión institucional antes de usarse.</li>}
      </ol>

      {puedeConfigurar && (
        <>
          <button type="button" disabled={guardando || etapas.length >= AREAS.length} onClick={agregarEtapa} className="mt-3 rounded-lg border border-blue-300 px-3 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-50 disabled:opacity-50">
            Agregar etapa
          </button>
          <label className="mt-4 block">
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Nota para revisión</span>
            <textarea value={observacion} onChange={(event) => setObservacion(event.target.value)} maxLength={500} rows={2} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" />
          </label>
        </>
      )}

      <p className="mt-4 text-xs leading-5 text-slate-500">La ruta debe incluir Tesorería y un área institucional siguiente. Guardar deja el borrador pendiente; tras la aprobación del Director, la verificación del pago puede derivar el mismo CUT al siguiente destino.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {puedeConfigurar && (
          <button type="button" disabled={guardando || etapas.length === 0} onClick={() => void onGuardar(ruta.id, etapas.map((etapa, orden) => ({ ...etapa, orden: orden + 1 })), observacion)} className="rounded-lg bg-blue-800 px-4 py-2 text-sm font-bold text-white hover:bg-blue-900 disabled:opacity-50">
            {guardando ? "Guardando…" : "Guardar para aprobación"}
          </button>
        )}
        {puedeAprobar && ruta.estado === "PENDIENTE_APROBACION" && etapas.length > 0 && (
          <button type="button" disabled={guardando} onClick={() => void onAprobar(ruta.id)} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-50">
            Aprobar ruta institucional
          </button>
        )}
      </div>
    </article>
  );
}
