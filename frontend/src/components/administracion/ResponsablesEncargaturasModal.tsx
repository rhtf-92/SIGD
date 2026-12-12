import { useState } from "react";
import type { AreaOrganica } from "../../types/tablasMaestras";
import { useAuthStore } from "../../stores/authStore";
import {
  ETIQUETAS_TIPO_ENCARGATURA,
  useAsignacionesQuery,
  useCatalogosOperativosQuery,
  useCerrarEncargaturaMutation,
  useCerrarResponsableMutation,
  useCrearEncargaturaMutation,
  useDesignarResponsableMutation,
  useEncargaturasUnidadQuery,
  useResponsablesUnidadQuery,
  type EncargaturaUnidadItem,
  type ResponsableUnidadFormalItem,
  type TipoEncargaturaUnidad,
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

interface Props {
  area: AreaOrganica;
  onClose: () => void;
  onChanged?: () => Promise<void> | void;
}

export default function ResponsablesEncargaturasModal({ area, onClose, onChanged }: Props) {
  const usuarioAutenticado = useAuthStore((s) => s.usuario);
  const [pestana, setPestana] = useState<"RESPONSABLES" | "ENCARGATURAS">("RESPONSABLES");
  const [mensajeOk, setMensajeOk] = useState("");
  const [mensajeError, setMensajeError] = useState("");

  // Form Bloque B (Titular formal)
  const [idAsignacionResp, setIdAsignacionResp] = useState("");
  const [docSustentoResp, setDocSustentoResp] = useState("");
  const [desdeResp, setDesdeResp] = useState(() => formatearFechaLocalInput(new Date()));
  const [hastaResp, setHastaResp] = useState("");
  const [obsResp, setObsResp] = useState("");
  const [cierreRespTarget, setCierreRespTarget] = useState<{ item: ResponsableUnidadFormalItem; accion: "FINALIZAR" | "REVOCAR" } | null>(null);
  const [motivoCierreResp, setMotivoCierreResp] = useState("");

  // Form Bloque C (Encargatura temporal)
  const [encargadoId, setEncargadoId] = useState("");
  const [cargoEncId, setCargoEncId] = useState("");
  const [autoridadId, setAutoridadId] = useState("");
  const [tipoEncargatura, setTipoEncargatura] = useState<TipoEncargaturaUnidad>("VACACIONES");
  const [motivoEncargatura, setMotivoEncargatura] = useState("");
  const [docSustentoEnc, setDocSustentoEnc] = useState("");
  const [fechaInicioEnc, setFechaInicioEnc] = useState(() => formatearFechaLocalInput(new Date()));
  const [fechaFinEnc, setFechaFinEnc] = useState(() => formatearFechaLocalInput(new Date(Date.now() + 7 * 86400_000)));
  const [cierreEncTarget, setCierreEncTarget] = useState<{ item: EncargaturaUnidadItem; accion: "FINALIZAR" | "REVOCAR" } | null>(null);
  const [motivoCierreEnc, setMotivoCierreEnc] = useState("");

  const { data: catalogos } = useCatalogosOperativosQuery(true);
  const { data: asignacionesArea = [] } = useAsignacionesQuery({ areaId: area.id, estado: "VIGENTES" }, true);
  const { data: responsables = [], isLoading: cargandoResp } = useResponsablesUnidadQuery(area.id, true);
  const { data: encargaturas = [], isLoading: cargandoEnc } = useEncargaturasUnidadQuery(area.id, true);

  const designarMut = useDesignarResponsableMutation();
  const cerrarRespMut = useCerrarResponsableMutation();
  const crearEncMut = useCrearEncargaturaMutation();
  const cerrarEncMut = useCerrarEncargaturaMutation();

  const responsableVigente = responsables.find((r) => r.esEfectivo) ?? null;
  const encargaturaEfectiva = encargaturas.find((e) => e.esEfectiva) ?? null;
  const personas = catalogos?.personas ?? [];
  const cargos = catalogos?.cargos ?? [];

  async function manejarDesignarResponsable(e: React.FormEvent) {
    e.preventDefault();
    setMensajeOk("");
    setMensajeError("");
    try {
      await designarMut.mutateAsync({
        areaId: area.id,
        idAsignacion: idAsignacionResp,
        tipoResponsabilidad: "TITULAR",
        documentoSustento: docSustentoResp.trim(),
        vigenteDesde: new Date(desdeResp).toISOString(),
        vigenteHasta: hastaResp ? new Date(hastaResp).toISOString() : null,
        observaciones: obsResp.trim() || null,
      });
      setMensajeOk("Responsable titular formal designado exitosamente.");
      setIdAsignacionResp("");
      setDocSustentoResp("");
      setHastaResp("");
      setObsResp("");
      if (onChanged) await onChanged();
    } catch (err) {
      setMensajeError(extraerErrorApi(err, "No se pudo designar el responsable formal."));
    }
  }

  async function manejarCerrarResponsable(e: React.FormEvent) {
    e.preventDefault();
    if (!cierreRespTarget) return;
    setMensajeOk("");
    setMensajeError("");
    try {
      await cerrarRespMut.mutateAsync({
        responsableId: cierreRespTarget.item.responsableId,
        accion: cierreRespTarget.accion,
        motivo: motivoCierreResp.trim(),
      });
      setMensajeOk(`Designación ${cierreRespTarget.accion === "REVOCAR" ? "revocada" : "finalizada"} conservando historial.`);
      setCierreRespTarget(null);
      setMotivoCierreResp("");
      if (onChanged) await onChanged();
    } catch (err) {
      setMensajeError(extraerErrorApi(err, "No se pudo actualizar la designación."));
    }
  }

  async function manejarCrearEncargatura(e: React.FormEvent) {
    e.preventDefault();
    setMensajeOk("");
    setMensajeError("");
    try {
      await crearEncMut.mutateAsync({
        areaId: area.id,
        idUsuarioEncargado: encargadoId,
        cargoId: cargoEncId,
        responsableTitularId: responsableVigente?.responsableId ?? null,
        tipoEncargatura,
        motivoEncargatura: motivoEncargatura.trim(),
        documentoSustento: docSustentoEnc.trim(),
        autoridadAutorizaId: autoridadId,
        fechaInicio: new Date(fechaInicioEnc).toISOString(),
        fechaFin: new Date(fechaFinEnc).toISOString(),
      });
      setMensajeOk("Encargatura temporal registrada exitosamente sin alterar roles/permisos ni eliminar al titular.");
      setMotivoEncargatura("");
      setDocSustentoEnc("");
      if (onChanged) await onChanged();
    } catch (err) {
      setMensajeError(extraerErrorApi(err, "No se pudo registrar la encargatura temporal."));
    }
  }

  async function manejarCerrarEncargatura(e: React.FormEvent) {
    e.preventDefault();
    if (!cierreEncTarget) return;
    setMensajeOk("");
    setMensajeError("");
    try {
      await cerrarEncMut.mutateAsync({
        encargaturaUnidadId: cierreEncTarget.item.encargaturaUnidadId,
        accion: cierreEncTarget.accion,
        motivo: motivoCierreEnc.trim(),
      });
      setMensajeOk(`Encargatura ${cierreEncTarget.accion === "REVOCAR" ? "revocada" : "finalizada"} conservando historial.`);
      setCierreEncTarget(null);
      setMotivoCierreEnc("");
      if (onChanged) await onChanged();
    } catch (err) {
      setMensajeError(extraerErrorApi(err, "No se pudo actualizar la encargatura."));
    }
  }

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl space-y-5">
        <div className="flex items-start justify-between border-b border-slate-200 pb-3">
          <div>
            <span className="rounded bg-blue-100 px-2 py-0.5 font-mono text-xs font-bold text-blue-800">{area.codigo}</span>
            <h3 className="mt-1 text-lg font-bold text-slate-900">
              Responsabilidad Formal y Encargaturas — {area.nombre}
            </h3>
            <p className="mt-0.5 text-xs text-slate-600">
              Titular vigente:{" "}
              <strong>
                {responsableVigente ? `${responsableVigente.nombreCompleto} (${responsableVigente.cargoNombre})` : "Sin responsable asignado"}
              </strong>
              {" · "}Encargatura activa:{" "}
              <strong>
                {encargaturaEfectiva ? `${encargaturaEfectiva.encargadoNombre} hasta ${new Date(encargaturaEfectiva.fechaFin).toLocaleDateString("es-PE")}` : "Ninguna"}
              </strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="flex gap-2 border-b border-slate-200 pb-3">
          <button
            type="button"
            onClick={() => setPestana("RESPONSABLES")}
            className={`rounded-lg px-4 py-2 text-xs font-bold cursor-pointer ${
              pestana === "RESPONSABLES" ? "bg-blue-700 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            Responsable Formal (Titular)
          </button>
          <button
            type="button"
            onClick={() => setPestana("ENCARGATURAS")}
            className={`rounded-lg px-4 py-2 text-xs font-bold cursor-pointer ${
              pestana === "ENCARGATURAS" ? "bg-blue-700 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            Encargaturas Temporales ({encargaturas.length})
          </button>
        </div>

        {mensajeOk && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
            {mensajeOk}
          </div>
        )}
        {mensajeError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">
            {mensajeError}
          </div>
        )}

        {pestana === "RESPONSABLES" && (
          <div className="space-y-5 text-xs">
            <form onSubmit={manejarDesignarResponsable} className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <h4 className="font-bold text-slate-900">Designar Responsable Titular</h4>
              {asignacionesArea.length === 0 ? (
                <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-800">
                  Esta unidad no registra asignaciones vigentes de personal en <code>sigd_org.asignacion_personal</code>. Registre primero una asignación institucional en <strong>Gestión de Usuarios &rarr; Asignaciones de Personal</strong> para poder designar formalmente a su titular.
                </p>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="md:col-span-2">
                    <label className="mb-1 block font-bold text-slate-700">Asignación personal vinculada (misma área e institución) *</label>
                    <select
                      value={idAsignacionResp}
                      onChange={(e) => setIdAsignacionResp(e.target.value)}
                      required
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                    >
                      <option value="">Seleccione asignación vigente en {area.codigo}...</option>
                      {asignacionesArea.map((a) => (
                        <option key={a.idAsignacion} value={a.idAsignacion}>
                          {a.nombreCompleto} — {a.cargoNombre} (@{a.username})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block font-bold text-slate-700">Documento de sustento *</label>
                    <input
                      value={docSustentoResp}
                      onChange={(e) => setDocSustentoResp(e.target.value)}
                      required
                      placeholder="Ej. R.D. N° 052-2026-IESTP-SUIZA"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-bold text-slate-700">Vigente desde *</label>
                    <input
                      type="datetime-local"
                      value={desdeResp}
                      onChange={(e) => setDesdeResp(e.target.value)}
                      required
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-bold text-slate-700">Vigente hasta (opcional)</label>
                    <input
                      type="datetime-local"
                      value={hastaResp}
                      onChange={(e) => setHastaResp(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-bold text-slate-700">Observaciones (opcional)</label>
                    <input
                      value={obsResp}
                      onChange={(e) => setObsResp(e.target.value)}
                      placeholder="Observaciones de designación"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                    />
                  </div>
                  <div className="md:col-span-2 flex justify-end">
                    <button
                      type="submit"
                      disabled={designarMut.isPending}
                      className="rounded-lg bg-blue-700 px-4 py-2 font-bold text-white hover:bg-blue-800 disabled:opacity-50"
                    >
                      {designarMut.isPending ? "Designando..." : "Designar responsable titular"}
                    </button>
                  </div>
                </div>
              )}
            </form>

            {cierreRespTarget && (
              <form onSubmit={manejarCerrarResponsable} className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-3">
                <h4 className="font-bold text-amber-900">
                  {cierreRespTarget.accion === "REVOCAR" ? "Revocar designación formal" : "Finalizar designación formal"} — {cierreRespTarget.item.nombreCompleto}
                </h4>
                <textarea
                  value={motivoCierreResp}
                  onChange={(e) => setMotivoCierreResp(e.target.value)}
                  required
                  minLength={5}
                  placeholder="Motivo de revocación o finalización..."
                  className="w-full rounded-lg border border-amber-300 bg-white px-3 py-2"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setCierreRespTarget(null)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={cerrarRespMut.isPending}
                    className="rounded-lg bg-amber-700 px-4 py-1.5 font-bold text-white"
                  >
                    Confirmar
                  </button>
                </div>
              </form>
            )}

            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left">
                <thead className="bg-slate-50 uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Titular</th>
                    <th className="px-4 py-2.5">Sustento</th>
                    <th className="px-4 py-2.5">Vigencia</th>
                    <th className="px-4 py-2.5">Estado</th>
                    <th className="px-4 py-2.5 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cargandoResp ? (
                    <tr><td colSpan={5} className="px-4 py-6 text-center text-slate-500">Cargando responsables...</td></tr>
                  ) : responsables.length === 0 ? (
                    <tr><td colSpan={5} className="px-4 py-6 text-center text-slate-500">Sin responsable asignado en historial.</td></tr>
                  ) : (
                    responsables.map((r) => (
                      <tr key={r.responsableId}>
                        <td className="px-4 py-2.5">
                          <div className="font-bold text-slate-900">{r.nombreCompleto}</div>
                          <div className="text-[11px] text-slate-500">{r.cargoNombre} · Reg. por {r.registradoPorNombre}</div>
                        </td>
                        <td className="px-4 py-2.5 text-slate-700">{r.documentoSustento}</td>
                        <td className="px-4 py-2.5 text-slate-600">
                          <div>Desde: {new Date(r.vigenteDesde).toLocaleDateString("es-PE")}</div>
                          <div>Hasta: {r.vigenteHasta ? new Date(r.vigenteHasta).toLocaleDateString("es-PE") : "Indefinida"}</div>
                        </td>
                        <td className="px-4 py-2.5">
                          <span className={`rounded-full px-2 py-0.5 font-semibold ${
                            r.estadoEfectivo === "VIGENTE"
                              ? "bg-emerald-100 text-emerald-700"
                              : r.estadoEfectivo === "PROGRAMADA"
                                ? "bg-blue-100 text-blue-700"
                                : "bg-slate-200 text-slate-700"
                          }`}>
                            {r.estadoEfectivo}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right space-x-2">
                          {(r.estadoEfectivo === "VIGENTE" || r.estadoEfectivo === "PROGRAMADA") && (
                            <button
                              type="button"
                              onClick={() => {
                                setCierreRespTarget({ item: r, accion: "REVOCAR" });
                                setMotivoCierreResp("");
                              }}
                              className="rounded border border-red-300 bg-red-50 px-2.5 py-1 font-semibold text-red-700"
                            >
                              Revocar
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {pestana === "ENCARGATURAS" && (
          <div className="space-y-5 text-xs">
            <form onSubmit={manejarCrearEncargatura} className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-bold text-slate-900">Registrar Encargatura Temporal</h4>
                <span className="text-[11px] text-slate-500">
                  Operador que registra: <strong>{usuarioAutenticado?.nombreCompleto ?? "Administrador actual"}</strong> (la autoridad autorizante puede ser distinta)
                </span>
              </div>
              <div className="grid gap-3 md:grid-cols-3">
                <div>
                  <label className="mb-1 block font-bold text-slate-700">Personal encargado *</label>
                  <select
                    value={encargadoId}
                    onChange={(e) => setEncargadoId(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                  >
                    <option value="">Seleccione encargado...</option>
                    {personas.map((p) => (
                      <option key={p.id} value={p.id}>{p.nombreCompleto} (@{p.username})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-bold text-slate-700">Cargo / responsabilidad encargada *</label>
                  <select
                    value={cargoEncId}
                    onChange={(e) => setCargoEncId(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                  >
                    <option value="">Seleccione cargo...</option>
                    {cargos.map((c) => (
                      <option key={c.id} value={c.id}>{c.nombre}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-bold text-slate-700">Autoridad que autoriza *</label>
                  <select
                    value={autoridadId}
                    onChange={(e) => setAutoridadId(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                  >
                    <option value="">Seleccione autoridad...</option>
                    {personas.map((p) => (
                      <option key={p.id} value={p.id}>{p.nombreCompleto}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-bold text-slate-700">Tipo de causal *</label>
                  <select
                    value={tipoEncargatura}
                    onChange={(e) => setTipoEncargatura(e.target.value as TipoEncargaturaUnidad)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                  >
                    {Object.entries(ETIQUETAS_TIPO_ENCARGATURA).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-bold text-slate-700">Fecha inicio *</label>
                  <input
                    type="datetime-local"
                    value={fechaInicioEnc}
                    onChange={(e) => setFechaInicioEnc(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-bold text-slate-700">Fecha término obligatoria *</label>
                  <input
                    type="datetime-local"
                    value={fechaFinEnc}
                    onChange={(e) => setFechaFinEnc(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-bold text-slate-700">Documento sustento *</label>
                  <input
                    value={docSustentoEnc}
                    onChange={(e) => setDocSustentoEnc(e.target.value)}
                    required
                    placeholder="Ej. MEMO N° 099-2026-DG"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="mb-1 block font-bold text-slate-700">Motivo de la encargatura *</label>
                  <input
                    value={motivoEncargatura}
                    onChange={(e) => setMotivoEncargatura(e.target.value)}
                    required
                    minLength={5}
                    placeholder="Ej. Vacaciones programadas del titular durante mayo 2026"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                  />
                </div>
                <div className="md:col-span-3 flex justify-end">
                  <button
                    type="submit"
                    disabled={crearEncMut.isPending}
                    className="rounded-lg bg-blue-700 px-4 py-2 font-bold text-white hover:bg-blue-800 disabled:opacity-50"
                  >
                    {crearEncMut.isPending ? "Registrando..." : "Registrar encargatura"}
                  </button>
                </div>
              </div>
            </form>

            {cierreEncTarget && (
              <form onSubmit={manejarCerrarEncargatura} className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-3">
                <h4 className="font-bold text-amber-900">
                  {cierreEncTarget.accion === "REVOCAR" ? "Revocar encargatura" : "Finalizar encargatura"} — {cierreEncTarget.item.encargadoNombre}
                </h4>
                <textarea
                  value={motivoCierreEnc}
                  onChange={(e) => setMotivoCierreEnc(e.target.value)}
                  required
                  minLength={5}
                  placeholder="Motivo de cierre o revocación..."
                  className="w-full rounded-lg border border-amber-300 bg-white px-3 py-2"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setCierreEncTarget(null)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={cerrarEncMut.isPending}
                    className="rounded-lg bg-amber-700 px-4 py-1.5 font-bold text-white"
                  >
                    Confirmar
                  </button>
                </div>
              </form>
            )}

            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left">
                <thead className="bg-slate-50 uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Encargado</th>
                    <th className="px-4 py-2.5">Causal y Sustento</th>
                    <th className="px-4 py-2.5">Autoridad / Registrador</th>
                    <th className="px-4 py-2.5">Plazo</th>
                    <th className="px-4 py-2.5">Estado efectivo</th>
                    <th className="px-4 py-2.5 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cargandoEnc ? (
                    <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-500">Cargando encargaturas...</td></tr>
                  ) : encargaturas.length === 0 ? (
                    <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-500">Sin encargaturas registradas para esta unidad.</td></tr>
                  ) : (
                    encargaturas.map((enc) => (
                      <tr key={enc.encargaturaUnidadId}>
                        <td className="px-4 py-2.5">
                          <div className="font-bold text-slate-900">{enc.encargadoNombre}</div>
                          <div className="text-[11px] text-slate-500">{enc.cargoNombre}</div>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-slate-800">{ETIQUETAS_TIPO_ENCARGATURA[enc.tipoEncargatura]}</div>
                          <div className="text-[11px] text-slate-500">{enc.documentoSustento} — {enc.motivoEncargatura}</div>
                        </td>
                        <td className="px-4 py-2.5 text-[11px] text-slate-600">
                          <div>Autorizó: <strong>{enc.autoridadNombre}</strong></div>
                          <div>Registró: {enc.registradoPorNombre}</div>
                        </td>
                        <td className="px-4 py-2.5 text-[11px] text-slate-600">
                          <div>Inicio: {new Date(enc.fechaInicio).toLocaleDateString("es-PE")}</div>
                          <div>Fin: {new Date(enc.fechaFin).toLocaleDateString("es-PE")}</div>
                        </td>
                        <td className="px-4 py-2.5">
                          <span className={`rounded-full px-2 py-0.5 font-semibold ${
                            enc.estadoEfectivo === "VIGENTE"
                              ? "bg-emerald-100 text-emerald-700"
                              : enc.estadoEfectivo === "PROGRAMADA"
                                ? "bg-blue-100 text-blue-700"
                                : enc.estadoEfectivo === "REVOCADA"
                                  ? "bg-red-100 text-red-700"
                                  : "bg-slate-200 text-slate-700"
                          }`}>
                            {enc.estadoEfectivo}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right space-x-1">
                          {(enc.estadoEfectivo === "VIGENTE" || enc.estadoEfectivo === "PROGRAMADA") && (
                            <button
                              type="button"
                              onClick={() => {
                                setCierreEncTarget({ item: enc, accion: "REVOCAR" });
                                setMotivoCierreEnc("");
                              }}
                              className="rounded border border-red-300 bg-red-50 px-2.5 py-1 font-semibold text-red-700"
                            >
                              Revocar
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
