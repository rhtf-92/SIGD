import { useEffect, useState } from "react";
import { apiClient } from "../../api/client";
import type { AreaOrganica, DetalleAreaOrganica } from "../../types/tablasMaestras";

interface Props {
  area: AreaOrganica;
  onClose: () => void;
  onAbrirResponsables?: (area: AreaOrganica) => void;
}

const ETIQUETA_TIPO_UNIDAD: Record<DetalleAreaOrganica["tipoUnidad"], string> = {
  DIRECCION: "Órgano de Dirección",
  COORDINACION_PROGRAMA: "Coordinación de Programa de Estudios",
  UNIDAD_ORGANICA: "Unidad Orgánica",
  UNIDAD_OPERATIVA: "Unidad Operativa / Apoyo",
};

const ETIQUETA_COMPOSICION: Record<DetalleAreaOrganica["composicionFlexible"], string> = {
  SIN_PERSONAL: "Sin personal asignado vigente",
  UNIPERSONAL: "Área unipersonal operativa",
  RESPONSABLE_Y_APOYO: "Responsable vigente y personal de apoyo",
  EQUIPO_OPERATIVO: "Equipo operativo sin responsable formal",
};

function formatearFecha(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("es-PE");
}

export default function DetalleAreaModal({ area, onClose, onAbrirResponsables }: Props) {
  const [detalle, setDetalle] = useState<DetalleAreaOrganica | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let activo = true;
    setCargando(true);
    setError("");
    apiClient
      .get<{ data: DetalleAreaOrganica }>(`/api/v1/admin/organigrama/areas/${encodeURIComponent(area.id)}/detalle`)
      .then((res) => {
        if (activo) setDetalle(res.data?.data ?? null);
      })
      .catch((err: any) => {
        if (activo) {
          setError(
            err?.response?.data?.detail ||
              err?.response?.data?.message ||
              err?.message ||
              "No se pudo cargar el detalle del área desde PostgreSQL.",
          );
        }
      })
      .finally(() => {
        if (activo) setCargando(false);
      });
    return () => {
      activo = false;
    };
  }, [area.id]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Detalle de área ${area.nombre}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl space-y-5">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-blue-100 px-2 py-0.5 font-mono text-xs font-bold text-blue-800">
                {area.codigo}
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                  (detalle?.vigente ?? area.estado === "Activo")
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-slate-200 text-slate-700"
                }`}
              >
                {(detalle?.vigente ?? area.estado === "Activo") ? "Área activa" : "Área inactiva"}
              </span>
              {detalle?.pendienteConfirmacionInstitucional && (
                <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
                  Dependencia pendiente de confirmación institucional
                </span>
              )}
            </div>
            <h2 className="mt-1.5 text-xl font-bold text-slate-900">{detalle?.nombre ?? area.nombre}</h2>
            <p className="mt-0.5 font-mono text-xs text-slate-500">Ruta jerárquica: {detalle?.path ?? area.ruta}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar detalle de área"
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            Cerrar ✕
          </button>
        </div>

        {cargando && <p className="py-6 text-center text-sm text-slate-500">Consultando detalle orgánico en PostgreSQL…</p>}

        {error && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
            {error}
          </div>
        )}

        {detalle && !cargando && (
          <div className="space-y-5 text-sm">
            {/* Resumen general */}
            <div className="grid gap-3 md:grid-cols-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="text-[11px] font-semibold uppercase text-slate-500">Tipo de unidad</div>
                <div className="mt-1 font-semibold text-slate-900">{ETIQUETA_TIPO_UNIDAD[detalle.tipoUnidad]}</div>
                <div className="mt-0.5 text-xs text-slate-500">Nivel jerárquico: {detalle.nivel}</div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="text-[11px] font-semibold uppercase text-slate-500">Composición flexible</div>
                <div className="mt-1 font-semibold text-slate-900">{ETIQUETA_COMPOSICION[detalle.composicionFlexible]}</div>
                <div className="mt-0.5 text-xs text-slate-500">
                  Personal vigente: {detalle.personalAsignado.length}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="text-[11px] font-semibold uppercase text-slate-500">Unidad superior</div>
                <div className="mt-1 font-semibold text-slate-900">
                  {detalle.unidadSuperior ? `${detalle.unidadSuperior.codigo} — ${detalle.unidadSuperior.nombre}` : "Nivel raíz institucional"}
                </div>
              </div>
            </div>

            {/* Responsable vigente */}
            <section className="rounded-xl border border-slate-200 p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">Responsable vigente</h3>
                {onAbrirResponsables && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onAbrirResponsables(area);
                    }}
                    className="rounded-lg border border-blue-300 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer"
                  >
                    Gestionar responsable / encargatura
                  </button>
                )}
              </div>
              {detalle.sinResponsableDesignado ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
                  Área sin responsable designado
                </div>
              ) : (
                <ul className="space-y-1.5 text-xs">
                  {detalle.responsablesVigentes.map((r) => (
                    <li key={`${r.idUsuario}-${r.cargo}`} className="flex flex-wrap items-center gap-2 rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2">
                      <span className="font-bold text-emerald-900">{r.nombreCompleto}</span>
                      <span className="text-emerald-800">({r.cargo})</span>
                      {r.documentoSustento && <span className="font-mono text-[11px] text-emerald-700">Sustento: {r.documentoSustento}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Programa relacionado */}
            {detalle.programaRelacionado && (
              <section className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-800">Programa de estudios relacionado</h3>
                <div className="text-sm font-bold text-indigo-950">
                  {detalle.programaRelacionado.codigo} — {detalle.programaRelacionado.nombre}
                </div>
                {detalle.programaRelacionado.denominacionesHistoricas.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {detalle.programaRelacionado.denominacionesHistoricas.map((h, i) => (
                      <span key={i} className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] text-amber-900">
                        Histórico: {h.nombreHistorico}
                        {h.codigoHistorico ? ` (${h.codigoHistorico})` : ""}
                      </span>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* Unidades dependientes */}
            <section className="rounded-xl border border-slate-200 p-4 space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                Unidades dependientes ({detalle.unidadesDependientes.length})
              </h3>
              {detalle.unidadesDependientes.length === 0 ? (
                <p className="text-xs text-slate-500">Esta unidad no tiene subunidades dependientes directas.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {detalle.unidadesDependientes.map((h) => (
                    <span
                      key={h.id}
                      className={`rounded-lg border px-2.5 py-1 text-xs ${
                        h.vigente ? "border-slate-200 bg-slate-50 text-slate-800" : "border-slate-200 bg-slate-100 text-slate-500 line-through"
                      }`}
                    >
                      <strong className="font-mono">{h.codigo}</strong> — {h.nombre} ({h.personalAsignadoCount} pers.)
                    </span>
                  ))}
                </div>
              )}
            </section>

            {/* Personal asignado vigente y cargos */}
            <section className="rounded-xl border border-slate-200 p-4 space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                Personal asignado vigente ({detalle.personalAsignado.length})
              </h3>
              {detalle.cargosPresentes.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {detalle.cargosPresentes.map((c) => (
                    <span key={c.cargoCodigo} className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                      {c.cargoNombre}: {c.cantidad}
                    </span>
                  ))}
                </div>
              )}
              {detalle.personalAsignado.length === 0 ? (
                <p className="text-xs text-slate-500">No registra asignaciones de personal vigentes en esta unidad.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
                      <tr>
                        <th className="px-3 py-2">Persona</th>
                        <th className="px-3 py-2">Cargo</th>
                        <th className="px-3 py-2">Vigencia</th>
                        <th className="px-3 py-2">Condición</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {detalle.personalAsignado.map((p) => (
                        <tr key={p.idAsignacion}>
                          <td className="px-3 py-2 font-semibold text-slate-900">{p.nombreCompleto}</td>
                          <td className="px-3 py-2 text-slate-700">{p.cargoNombre}</td>
                          <td className="px-3 py-2 font-mono text-slate-600">
                            {formatearFecha(p.vigenteDesde)} → {p.vigenteHasta ? formatearFecha(p.vigenteHasta) : "Indefinida"}
                          </td>
                          <td className="px-3 py-2">
                            {p.esResponsable ? (
                              <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800">Responsable</span>
                            ) : (
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600">Asignado vigente</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Historial */}
            <section className="rounded-xl border border-slate-200 p-4 space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                Historial de asignaciones y responsables ({detalle.historialAsignaciones.length} / {detalle.historialResponsables.length})
              </h3>
              {detalle.historialAsignaciones.length === 0 && detalle.historialResponsables.length === 0 ? (
                <p className="text-xs text-slate-500">Sin registros históricos todavía.</p>
              ) : (
                <div className="space-y-2 text-xs">
                  {detalle.historialAsignaciones.map((h) => (
                    <div key={h.idAsignacion} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-100 bg-slate-50/70 px-3 py-1.5">
                      <span>
                        <strong>{h.nombreCompleto}</strong> — {h.cargoNombre}
                        {h.motivoFinalizacion ? ` · Motivo: ${h.motivoFinalizacion}` : ""}
                      </span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${h.esVigente ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"}`}>
                        {h.esVigente ? "Asignación vigente" : "Asignación finalizada"} ({formatearFecha(h.vigenteDesde)})
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
