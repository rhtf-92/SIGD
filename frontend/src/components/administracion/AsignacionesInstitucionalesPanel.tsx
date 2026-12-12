import { useState } from "react";
import {
  useAsignacionesQuery,
  useCatalogosOperativosQuery,
  useCrearAsignacionMutation,
  useFinalizarAsignacionMutation,
  type AsignacionInstitucionalItem,
} from "../../services/asignacionesService";

function formatearFechaLocalInput(fecha: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${fecha.getFullYear()}-${pad(fecha.getMonth() + 1)}-${pad(fecha.getDate())}T${pad(fecha.getHours())}:${pad(fecha.getMinutes())}`;
}

function extraerErrorApi(err: unknown, respaldo: string): string {
  const anyErr = err as any;
  return (
    anyErr?.problemDetails?.detail ||
    anyErr?.problemDetails?.message ||
    anyErr?.response?.data?.detail ||
    anyErr?.response?.data?.message ||
    (err instanceof Error ? err.message : respaldo)
  );
}

export default function AsignacionesInstitucionalesPanel() {
  const [filtroArea, setFiltroArea] = useState("");
  const [filtroUsuario, setFiltroUsuario] = useState("");
  const [filtroEstado, setFiltroEstado] = useState<"TODAS" | "VIGENTES" | "PROGRAMADAS" | "FINALIZADAS">("TODAS");

  const [mostrarForm, setMostrarForm] = useState(false);
  const [usuarioId, setUsuarioId] = useState("");
  const [areaId, setAreaId] = useState("");
  const [cargoId, setCargoId] = useState("");
  const [vigenteDesde, setVigenteDesde] = useState(() => formatearFechaLocalInput(new Date()));
  const [vigenteHasta, setVigenteHasta] = useState("");
  const [documentoSustento, setDocumentoSustento] = useState("");
  const [observaciones, setObservaciones] = useState("");

  const [finalizandoTarget, setFinalizandoTarget] = useState<AsignacionInstitucionalItem | null>(null);
  const [motivoFin, setMotivoFin] = useState("");
  const [fechaFinInput, setFechaFinInput] = useState(() => formatearFechaLocalInput(new Date()));

  const [mensajeOk, setMensajeOk] = useState("");
  const [mensajeError, setMensajeError] = useState("");

  const { data: catalogos } = useCatalogosOperativosQuery(true);
  const { data: asignaciones = [], isLoading, error } = useAsignacionesQuery({
    areaId: filtroArea || undefined,
    usuarioId: filtroUsuario || undefined,
    estado: filtroEstado,
  });

  const crearMut = useCrearAsignacionMutation();
  const finalizarMut = useFinalizarAsignacionMutation();

  const personas = catalogos?.personas ?? [];
  const areas = catalogos?.areas ?? [];
  const cargos = catalogos?.cargos ?? [];

  async function manejarCrear(e: React.FormEvent) {
    e.preventDefault();
    setMensajeOk("");
    setMensajeError("");
    if (!usuarioId || !areaId || !cargoId) {
      setMensajeError("Debe seleccionar persona, unidad orgánica y cargo institucional.");
      return;
    }
    try {
      await crearMut.mutateAsync({
        usuarioId,
        areaId,
        cargoId,
        vigenteDesde: new Date(vigenteDesde).toISOString(),
        vigenteHasta: vigenteHasta ? new Date(vigenteHasta).toISOString() : null,
        documentoSustento: documentoSustento.trim() || null,
        observaciones: observaciones.trim() || null,
      });
      setMensajeOk("Asignación institucional registrada correctamente sin alterar roles ni permisos RBAC.");
      setDocumentoSustento("");
      setObservaciones("");
      setVigenteHasta("");
      setMostrarForm(false);
    } catch (err) {
      setMensajeError(extraerErrorApi(err, "No se pudo registrar la asignación."));
    }
  }

  async function manejarFinalizar(e: React.FormEvent) {
    e.preventDefault();
    if (!finalizandoTarget) return;
    setMensajeOk("");
    setMensajeError("");
    try {
      await finalizarMut.mutateAsync({
        idAsignacion: finalizandoTarget.idAsignacion,
        fechaFin: new Date(fechaFinInput).toISOString(),
        motivoFinalizacion: motivoFin.trim(),
      });
      setMensajeOk("Asignación finalizada preservando su historial en PostgreSQL.");
      setFinalizandoTarget(null);
      setMotivoFin("");
    } catch (err) {
      setMensajeError(extraerErrorApi(err, "No se pudo finalizar la asignación."));
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Asignaciones de Personal por Área y Cargo
            </h3>
            <p className="mt-1 text-xs text-slate-600">
              Una misma persona puede mantener múltiples asignaciones institucionales vigentes (por ejemplo, docente y coordinador) sin duplicar cuentas ni otorgar permisos automáticos.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setMensajeOk("");
              setMensajeError("");
              setMostrarForm((prev) => !prev);
            }}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-bold text-white hover:bg-blue-800 cursor-pointer"
          >
            {mostrarForm ? "Cerrar formulario" : "+ Nueva asignación"}
          </button>
        </div>

        {mensajeOk && (
          <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
            {mensajeOk}
          </div>
        )}
        {mensajeError && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">
            {mensajeError}
          </div>
        )}

        {mostrarForm && (
          <form onSubmit={manejarCrear} className="mt-5 grid gap-4 border-t border-slate-200 pt-5 md:grid-cols-3 text-xs">
            <div>
              <label className="mb-1 block font-bold text-slate-700">Persona / Cuenta activa *</label>
              <select
                value={usuarioId}
                onChange={(e) => setUsuarioId(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              >
                <option value="">Seleccione persona...</option>
                {personas.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombreCompleto} (@{p.username})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-bold text-slate-700">Área / Unidad orgánica *</label>
              <select
                value={areaId}
                onChange={(e) => setAreaId(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              >
                <option value="">Seleccione área...</option>
                {areas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.codigo} — {a.nombre}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-bold text-slate-700">Cargo institucional *</label>
              <select
                value={cargoId}
                onChange={(e) => setCargoId(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              >
                <option value="">Seleccione cargo...</option>
                {cargos.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre} ({c.codigo})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-bold text-slate-700">Fecha inicio vigencia *</label>
              <input
                type="datetime-local"
                value={vigenteDesde}
                onChange={(e) => setVigenteDesde(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-bold text-slate-700">Fecha término (opcional)</label>
              <input
                type="datetime-local"
                value={vigenteHasta}
                onChange={(e) => setVigenteHasta(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-bold text-slate-700">Documento sustento (opcional)</label>
              <input
                value={documentoSustento}
                onChange={(e) => setDocumentoSustento(e.target.value)}
                placeholder="Ej. MEMO N° 018-2026-DG"
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div className="md:col-span-3">
              <label className="mb-1 block font-bold text-slate-700">Observaciones (opcional)</label>
              <input
                value={observaciones}
                onChange={(e) => setObservaciones(e.target.value)}
                placeholder="Detalle de la asignación funcional..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div className="md:col-span-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMostrarForm(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={crearMut.isPending}
                className="rounded-lg bg-blue-700 px-4 py-2 font-bold text-white hover:bg-blue-800 disabled:opacity-50"
              >
                {crearMut.isPending ? "Guardando..." : "Registrar asignación"}
              </button>
            </div>
          </form>
        )}

        <div className="mt-5 grid gap-3 border-t border-slate-100 pt-4 md:grid-cols-3 text-xs">
          <div>
            <label className="mb-1 block font-bold text-slate-600 uppercase">Filtrar por persona</label>
            <select
              value={filtroUsuario}
              onChange={(e) => setFiltroUsuario(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            >
              <option value="">Todas las personas</option>
              {personas.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nombreCompleto}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block font-bold text-slate-600 uppercase">Filtrar por área</label>
            <select
              value={filtroArea}
              onChange={(e) => setFiltroArea(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            >
              <option value="">Todas las áreas</option>
              {areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.codigo} — {a.nombre}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block font-bold text-slate-600 uppercase">Estado temporal</label>
            <select
              value={filtroEstado}
              onChange={(e) => setFiltroEstado(e.target.value as any)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            >
              <option value="TODAS">Historial completo (Todas)</option>
              <option value="VIGENTES">Solo vigentes</option>
              <option value="PROGRAMADAS">Futuras / Programadas</option>
              <option value="FINALIZADAS">Finalizadas</option>
            </select>
          </div>
        </div>
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="border-b border-slate-200 bg-slate-50/60 px-6 py-3.5">
          <h4 className="text-sm font-bold text-slate-900">
            Historial y Asignaciones Vigentes ({asignaciones.length})
          </h4>
        </div>
        {error && (
          <div className="p-4 text-xs text-red-700 bg-red-50">
            {extraerErrorApi(error, "No se pudo consultar asignaciones institucionales.")}
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500">
              <tr>
                <th className="px-5 py-3">Persona</th>
                <th className="px-5 py-3">Área</th>
                <th className="px-5 py-3">Cargo</th>
                <th className="px-5 py-3">Vigencia</th>
                <th className="px-5 py-3">Estado</th>
                <th className="px-5 py-3">Responsable Unidad</th>
                <th className="px-5 py-3 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="px-5 py-8 text-center text-slate-500">
                    Cargando asignaciones desde PostgreSQL...
                  </td>
                </tr>
              ) : asignaciones.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-8 text-center text-slate-500">
                    No existen asignaciones que coincidan con los filtros seleccionados.
                  </td>
                </tr>
              ) : (
                asignaciones.map((asig) => (
                  <tr key={asig.idAsignacion} className="hover:bg-slate-50/80">
                    <td className="px-5 py-3.5">
                      <div className="font-bold text-slate-900">{asig.nombreCompleto}</div>
                      <div className="font-mono text-[11px] text-slate-500">@{asig.username}</div>
                    </td>
                    <td className="px-5 py-3.5">
                      <span className="rounded bg-blue-50 px-1.5 py-0.5 font-mono font-bold text-blue-700 mr-1.5">
                        {asig.areaCodigo}
                      </span>
                      <span className="text-slate-800">{asig.areaNombre}</span>
                    </td>
                    <td className="px-5 py-3.5 font-medium text-slate-800">{asig.cargoNombre}</td>
                    <td className="px-5 py-3.5 text-slate-600">
                      <div>Desde: {new Date(asig.vigenteDesde).toLocaleString("es-PE")}</div>
                      <div>Hasta: {asig.vigenteHasta ? new Date(asig.vigenteHasta).toLocaleString("es-PE") : "Indefinida"}</div>
                      {asig.documentoSustento && <div className="text-[11px] text-slate-500">Doc: {asig.documentoSustento}</div>}
                    </td>
                    <td className="px-5 py-3.5">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 font-semibold ${
                          asig.estadoTemporal === "VIGENTE"
                            ? "bg-emerald-100 text-emerald-700"
                            : asig.estadoTemporal === "PROGRAMADA"
                              ? "bg-blue-100 text-blue-700"
                              : "bg-slate-200 text-slate-700"
                        }`}
                      >
                        {asig.estadoTemporal}
                      </span>
                    </td>
                    <td className="px-5 py-3.5">
                      {asig.esResponsableFormalVigente ? (
                        <span className="rounded bg-indigo-50 border border-indigo-200 px-2 py-0.5 font-semibold text-indigo-800">
                          Titular designado
                        </span>
                      ) : (
                        <span className="text-slate-500">Personal asignado</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      {asig.estadoTemporal !== "FINALIZADA" ? (
                        <button
                          type="button"
                          onClick={() => {
                            setFinalizandoTarget(asig);
                            setFechaFinInput(formatearFechaLocalInput(new Date()));
                            setMotivoFin("");
                          }}
                          className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 font-semibold text-amber-800 hover:bg-amber-100 cursor-pointer"
                        >
                          Finalizar
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400">Cerrada</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {finalizandoTarget && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-slate-900">Finalizar asignación institucional</h3>
            <p className="text-xs text-slate-600">
              {finalizandoTarget.nombreCompleto} — {finalizandoTarget.cargoNombre} en {finalizandoTarget.areaCodigo}. Se conservará el registro histórico en PostgreSQL.
            </p>
            <form onSubmit={manejarFinalizar} className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-bold text-slate-700">Fecha de finalización</label>
                <input
                  type="datetime-local"
                  value={fechaFinInput}
                  onChange={(e) => setFechaFinInput(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-bold text-slate-700">Motivo de finalización *</label>
                <textarea
                  value={motivoFin}
                  onChange={(e) => setMotivoFin(e.target.value)}
                  required
                  minLength={5}
                  rows={3}
                  placeholder="Ej. Término de rotación interna o cambio de función..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setFinalizandoTarget(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 font-semibold text-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={finalizarMut.isPending}
                  className="rounded-lg bg-amber-700 px-4 py-2 font-bold text-white hover:bg-amber-800 disabled:opacity-50"
                >
                  {finalizarMut.isPending ? "Finalizando..." : "Confirmar finalización"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
