import { useState } from "react";
import { CalendarClock, GitCompare, History, ShieldAlert, Trash2 } from "lucide-react";
import {
  crearResponsabilidadTemporalOrg,
  ejecutarComparacionPermisosExplicita,
  revocarResponsabilidadTemporalOrg,
  type AuditoriaRbacEventoItem,
  type CargoInstitucionalItem,
  type ComparacionAutorizacionDto,
  type ResponsabilidadTemporalItem,
  type UnidadOrganicaDetalleItem,
} from "../../../services/rbacAdminService";
import type { Usuario } from "../../../types/usuarioAdmin";

interface EncargaturasYAutorizacionPanelProps {
  modo: "encargaturas" | "auditoria";
  unidades: UnidadOrganicaDetalleItem[];
  cargos: CargoInstitucionalItem[];
  usuarios: Usuario[];
  responsabilidades: ResponsabilidadTemporalItem[];
  auditoria: AuditoriaRbacEventoItem[];
  puedeEditar: boolean;
  puedeComparar: boolean;
  onRefrescarEncargaturas: () => Promise<void>;
  onRefrescarAuditoria: () => Promise<void>;
}

export default function EncargaturasYAutorizacionPanel({
  modo,
  unidades,
  cargos,
  usuarios,
  responsabilidades,
  auditoria,
  puedeEditar,
  puedeComparar,
  onRefrescarEncargaturas,
  onRefrescarAuditoria,
}: EncargaturasYAutorizacionPanelProps) {
  // Estado formulario de encargatura temporal
  const [tipoResponsabilidad, setTipoResponsabilidad] = useState<"ENCARGATURA" | "SUPLENCIA" | "DELEGACION">("ENCARGATURA");
  const [areaId, setAreaId] = useState("");
  const [cargoId, setCargoId] = useState("");
  const [titularUsuarioId, setTitularUsuarioId] = useState("");
  const [encargadoUsuarioId, setEncargadoUsuarioId] = useState("");
  const [vigenteDesde, setVigenteDesde] = useState(() => new Date().toISOString().slice(0, 10));
  const [vigenteHasta, setVigenteHasta] = useState("");
  const [tipoSustento, setTipoSustento] = useState("MEMORANDO");
  const [numeroSustento, setNumeroSustento] = useState("");
  const [facultadesDelegadas, setFacultadesDelegadas] = useState<string[]>(["EXPEDIENTE_ATENDER", "EXPEDIENTE_DERIVAR"]);
  const [motivoRevocacion, setMotivoRevocacion] = useState("");

  // Estado comparador explícito (NUNCA automático en render)
  const [cmpUsuarioId, setCmpUsuarioId] = useState("");
  const [cmpAccion, setCmpAccion] = useState("EXPEDIENTE_VER");
  const [cmpAreaId, setCmpAreaId] = useState("");
  const [comparacionResultado, setComparacionResultado] = useState<ComparacionAutorizacionDto | null>(null);

  const [procesando, setProcesando] = useState(false);
  const [feedback, setFeedback] = useState<{ tipo: "ok" | "err"; texto: string } | null>(null);

  const extraerError = (err: unknown, fallback: string) => {
    const e = err as { response?: { data?: { message?: string; detail?: string } }; message?: string };
    return e?.response?.data?.detail || e?.response?.data?.message || e?.message || fallback;
  };

  const handleCrearEncargatura = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!vigenteHasta) {
      setFeedback({
        tipo: "err",
        texto: "Debe definir obligatoriamente una fecha de finalización para encargaturas, suplencias o delegaciones temporales.",
      });
      return;
    }
    setProcesando(true);
    try {
      await crearResponsabilidadTemporalOrg({
        tipoResponsabilidad,
        idUsuario: encargadoUsuarioId,
        titularUsuarioId: titularUsuarioId || null,
        cargoId,
        areaId,
        vigenteDesde: new Date(`${vigenteDesde}T00:00:00Z`).toISOString(),
        vigenteHasta: new Date(`${vigenteHasta}T23:59:59Z`).toISOString(),
        tipoDocumentoSustento: tipoSustento,
        numeroDocumentoSustento: numeroSustento.trim() || null,
        alcance: {
          tipoActuacion: facultadesDelegadas[0] ?? "ATENCION",
          permisos: facultadesDelegadas,
          heredaPorJerarquia: false,
        },
      });
      setNumeroSustento("");
      setVigenteHasta("");
      await Promise.all([onRefrescarEncargaturas(), onRefrescarAuditoria()]);
      setFeedback({ tipo: "ok", texto: "Encargatura temporal registrada y auditada correctamente." });
    } catch (err) {
      setFeedback({ tipo: "err", texto: extraerError(err, "No se pudo registrar la encargatura temporal.") });
    } finally {
      setProcesando(false);
    }
  };

  const handleRevocarEncargatura = async (idResp: string) => {
    const motivo = motivoRevocacion.trim();
    if (motivo.length < 4) {
      setFeedback({ tipo: "err", texto: "Ingrese un motivo de revocación (mínimo 4 caracteres)." });
      return;
    }
    setProcesando(true);
    setFeedback(null);
    try {
      await revocarResponsabilidadTemporalOrg(idResp, motivo);
      setMotivoRevocacion("");
      await Promise.all([onRefrescarEncargaturas(), onRefrescarAuditoria()]);
      setFeedback({ tipo: "ok", texto: "Encargatura temporal revocada con efecto inmediato." });
    } catch (err) {
      setFeedback({ tipo: "err", texto: extraerError(err, "No se pudo revocar la encargatura.") });
    } finally {
      setProcesando(false);
    }
  };

  const handleCompararExplicito = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cmpUsuarioId) return;
    setProcesando(true);
    setFeedback(null);
    try {
      const res = await ejecutarComparacionPermisosExplicita({
        usuarioId: cmpUsuarioId,
        accion: cmpAccion,
        areaId: cmpAreaId || undefined,
      });
      setComparacionResultado(res);
      await onRefrescarAuditoria();
    } catch (err) {
      setFeedback({ tipo: "err", texto: extraerError(err, "Error al ejecutar comparación explícita.") });
    } finally {
      setProcesando(false);
    }
  };

  if (modo === "encargaturas") {
    return (
      <div className="space-y-6">
        {feedback && (
          <div
            role={feedback.tipo === "err" ? "alert" : "status"}
            className={`rounded-xl border px-4 py-3 text-xs font-medium ${
              feedback.tipo === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-rose-200 bg-rose-50 text-rose-900"
            }`}
          >
            {feedback.texto}
          </div>
        )}

        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-950">
          <p className="font-bold flex items-center gap-1.5">
            <ShieldAlert className="h-4 w-4 text-amber-700 shrink-0" />
            Reglas de seguridad en encargaturas temporales (RBAC-03)
          </p>
          <p className="mt-1">
            Toda encargatura temporal exige fecha de finalización explícita, documento de sustento y facultades declaradas. La jerarquía de áreas nunca otorga firma automática.
          </p>
        </div>

        {puedeEditar && (
          <form onSubmit={handleCrearEncargatura} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <CalendarClock className="h-5 w-5 text-blue-700" />
              Registrar Encargatura, Suplencia o Delegación Temporal
            </h2>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label htmlFor="enc-tipo" className="mb-1 block text-xs font-semibold text-slate-700">Tipo *</label>
                <select
                  id="enc-tipo"
                  value={tipoResponsabilidad}
                  onChange={(e) => setTipoResponsabilidad(e.target.value as any)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="ENCARGATURA">Encargatura</option>
                  <option value="SUPLENCIA">Suplencia (requiere titular)</option>
                  <option value="DELEGACION">Delegación de funciones</option>
                </select>
              </div>
              <div>
                <label htmlFor="enc-unidad" className="mb-1 block text-xs font-semibold text-slate-700">Unidad orgánica *</label>
                <select
                  id="enc-unidad"
                  required
                  value={areaId}
                  onChange={(e) => setAreaId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="">-- Seleccionar unidad --</option>
                  {unidades.map((u) => (
                    <option key={u.areaId} value={u.areaId}>
                      {u.codigo} — {u.nombre}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="enc-cargo" className="mb-1 block text-xs font-semibold text-slate-700">Cargo *</label>
                <select
                  id="enc-cargo"
                  required
                  value={cargoId}
                  onChange={(e) => setCargoId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="">-- Seleccionar cargo --</option>
                  {cargos.map((c) => (
                    <option key={c.cargoId} value={c.cargoId}>
                      {c.nombre} ({c.codigo})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="enc-encargado" className="mb-1 block text-xs font-semibold text-slate-700">Encargado *</label>
                <select
                  id="enc-encargado"
                  required
                  value={encargadoUsuarioId}
                  onChange={(e) => setEncargadoUsuarioId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="">-- Seleccionar usuario --</option>
                  {usuarios.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.nombre} ({u.dni})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="enc-titular" className="mb-1 block text-xs font-semibold text-slate-700">Titular o responsable</label>
                <select
                  id="enc-titular"
                  value={titularUsuarioId}
                  onChange={(e) => setTitularUsuarioId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="">-- Opcional / Sin titular --</option>
                  {usuarios.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.nombre} ({u.dni})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="enc-inicio" className="mb-1 block text-xs font-semibold text-slate-700">Fecha de inicio *</label>
                <input
                  id="enc-inicio"
                  type="date"
                  required
                  value={vigenteDesde}
                  onChange={(e) => setVigenteDesde(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label htmlFor="enc-fin" className="mb-1 block text-xs font-semibold text-slate-700">Fecha de finalización *</label>
                <input
                  id="enc-fin"
                  type="date"
                  required
                  value={vigenteHasta}
                  onChange={(e) => setVigenteHasta(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div className="flex gap-2">
                <div className="w-1/2">
                  <label htmlFor="enc-doc-tipo" className="mb-1 block text-xs font-semibold text-slate-700">Sustento</label>
                  <select
                    id="enc-doc-tipo"
                    value={tipoSustento}
                    onChange={(e) => setTipoSustento(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2 py-2 text-xs"
                  >
                    <option value="MEMORANDO">Memorando</option>
                    <option value="RESOLUCION">Resolución</option>
                    <option value="OFICIO">Oficio</option>
                  </select>
                </div>
                <div className="w-1/2">
                  <label htmlFor="enc-doc-num" className="mb-1 block text-xs font-semibold text-slate-700">N.° doc.</label>
                  <input
                    id="enc-doc-num"
                    type="text"
                    required
                    value={numeroSustento}
                    onChange={(e) => setNumeroSustento(e.target.value)}
                    placeholder="MEM-2026-..."
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                  />
                </div>
              </div>
            </div>

            <div>
              <p className="mb-1.5 text-xs font-semibold text-slate-700">Facultades expresamente delegadas (operativas sin auto-firma jerárquica):</p>
              <div className="flex flex-wrap gap-2">
                {["EXPEDIENTE_VER", "EXPEDIENTE_RECIBIR", "EXPEDIENTE_ATENDER", "EXPEDIENTE_DERIVAR", "DOCUMENTO_REDACTAR", "DOCUMENTO_PREPARAR_FIRMA"].map((perm) => {
                  const sel = facultadesDelegadas.includes(perm);
                  return (
                    <button
                      key={perm}
                      type="button"
                      onClick={() =>
                        setFacultadesDelegadas((prev) => (sel ? prev.filter((x) => x !== perm) : [...prev, perm]))
                      }
                      className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] font-semibold ${
                        sel ? "border-blue-600 bg-blue-50 text-blue-800" : "border-slate-200 bg-slate-50 text-slate-600"
                      }`}
                    >
                      {sel ? "✓ " : "+ "}
                      {perm}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={procesando}
                className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
              >
                Registrar encargatura temporal
              </button>
            </div>
          </form>
        )}

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <h3 className="text-sm font-bold text-slate-900">
              Historial y Vigencia de Encargaturas / Suplencias ({responsabilidades.length})
            </h3>
            {puedeEditar && (
              <input
                type="text"
                value={motivoRevocacion}
                onChange={(e) => setMotivoRevocacion(e.target.value)}
                placeholder="Motivo para revocar encargatura..."
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs sm:w-72"
              />
            )}
          </div>

          {responsabilidades.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">No existen encargaturas o responsabilidades temporales registradas.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-left text-xs">
                <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="p-2.5">Tipo / Cargo</th>
                    <th className="p-2.5">Unidad</th>
                    <th className="p-2.5">Encargado / Titular</th>
                    <th className="p-2.5">Vigencia</th>
                    <th className="p-2.5">Sustento</th>
                    <th className="p-2.5">Estado</th>
                    {puedeEditar && <th className="p-2.5 text-right">Acción</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {responsabilidades.map((r) => {
                    const expirada = Boolean(r.vigenteHasta && new Date(r.vigenteHasta).getTime() <= Date.now());
                    return (
                      <tr key={r.idResponsabilidad}>
                        <td className="p-2.5">
                          <p className="font-bold text-slate-900">{r.tipoResponsabilidad}</p>
                          <p className="text-slate-600">{r.cargoNombre || r.cargoCodigo}</p>
                        </td>
                        <td className="p-2.5 font-medium text-slate-800">{r.areaCodigo || r.areaNombre}</td>
                        <td className="p-2.5">
                          <p className="font-semibold text-slate-900">{r.usuarioNombre || r.usuarioUsername || "—"}</p>
                          {r.titularNombre && <p className="text-slate-500">Titular: {r.titularNombre}</p>}
                        </td>
                        <td className="p-2.5 text-slate-700">
                          {new Date(r.vigenteDesde).toLocaleDateString("es-PE")} →{" "}
                          {r.vigenteHasta ? new Date(r.vigenteHasta).toLocaleDateString("es-PE") : "Sin fecha fin"}
                          {expirada && r.estado === "ACTIVO" && (
                            <span className="ml-1 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800">Vencida</span>
                          )}
                        </td>
                        <td className="p-2.5 text-slate-600">{r.numeroDocumentoSustento || r.tipoDocumentoSustento || "—"}</td>
                        <td className="p-2.5">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              r.estado === "ACTIVO" && !expirada
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-slate-200 text-slate-700"
                            }`}
                          >
                            {expirada && r.estado === "ACTIVO" ? "EXPIRADA" : r.estado}
                          </span>
                        </td>
                        {puedeEditar && (
                          <td className="p-2.5 text-right">
                            {r.estado === "ACTIVO" && (
                              <button
                                type="button"
                                disabled={procesando}
                                onClick={() => void handleRevocarEncargatura(r.idResponsabilidad)}
                                className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2.5 py-1 font-semibold text-rose-800 hover:bg-rose-100"
                              >
                                <Trash2 className="h-3 w-3" />
                                Revocar
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    );
  }

  // Modo AUDITORÍA Y COMPARADOR EXPLÍCITO
  return (
    <div className="space-y-6">
      {feedback && (
        <div
          role={feedback.tipo === "err" ? "alert" : "status"}
          className={`rounded-xl border px-4 py-3 text-xs font-medium ${
            feedback.tipo === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          {feedback.texto}
        </div>
      )}

      {puedeComparar && (
        <form onSubmit={handleCompararExplicito} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <GitCompare className="h-5 w-5 text-blue-700" />
              Comparador Explícito: RBAC Antiguo (Puente) vs. Modelo Nuevo Contextual
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Se ejecuta únicamente bajo solicitud explícita y registra evidencia sin PII en la bitácora de auditoría.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-4">
            <select
              required
              aria-label="Usuario a comparar"
              value={cmpUsuarioId}
              onChange={(e) => setCmpUsuarioId(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              <option value="">-- Seleccionar usuario --</option>
              {usuarios.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.nombre} ({u.rol || "Sin rol"})
                </option>
              ))}
            </select>

            <select
              aria-label="Acción a evaluar"
              value={cmpAccion}
              onChange={(e) => setCmpAccion(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
            >
              <option value="EXPEDIENTE_VER">EXPEDIENTE_VER</option>
              <option value="EXPEDIENTE_DERIVAR">EXPEDIENTE_DERIVAR</option>
              <option value="EXPEDIENTE_RESOLVER">EXPEDIENTE_RESOLVER</option>
              <option value="DOCUMENTO_REDACTAR">DOCUMENTO_REDACTAR</option>
              <option value="DOCUMENTO_FIRMAR">DOCUMENTO_FIRMAR</option>
              <option value="PAGO_REGISTRAR">PAGO_REGISTRAR</option>
              <option value="CUENTA_GESTIONAR">CUENTA_GESTIONAR</option>
            </select>

            <select
              aria-label="Unidad orgánica objetivo"
              value={cmpAreaId}
              onChange={(e) => setCmpAreaId(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              <option value="">-- Sin unidad específica --</option>
              {unidades.map((u) => (
                <option key={u.areaId} value={u.areaId}>
                  {u.codigo} — {u.nombre}
                </option>
              ))}
            </select>

            <button
              type="submit"
              disabled={procesando || !cmpUsuarioId}
              className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              Ejecutar comparación RBAC
            </button>
          </div>

          {comparacionResultado && (
            <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-3 text-xs">
              <div className="rounded-lg bg-white p-3 border border-slate-200">
                <p className="font-bold text-slate-600">Modelo Nuevo Contextual</p>
                <p className={`mt-1 text-sm font-bold ${comparacionResultado.decisionNueva.autorizado ? "text-emerald-700" : "text-rose-700"}`}>
                  {comparacionResultado.decisionNueva.autorizado ? "PERMITIDO" : "DENEGADO"}
                </p>
                <p className="mt-0.5 text-slate-600">
                  {comparacionResultado.decisionNueva.perfilAplicado || comparacionResultado.decisionNueva.codigoDenegacion}
                </p>
              </div>
              <div className="rounded-lg bg-white p-3 border border-slate-200">
                <p className="font-bold text-slate-600">Puente RBAC Antiguo</p>
                <p className={`mt-1 text-sm font-bold ${comparacionResultado.decisionAntigua.autorizado ? "text-emerald-700" : "text-rose-700"}`}>
                  {comparacionResultado.decisionAntigua.autorizado ? "PERMITIDO" : "DENEGADO"}
                </p>
                <p className="mt-0.5 text-slate-600">
                  {comparacionResultado.decisionAntigua.perfilAplicado || comparacionResultado.decisionAntigua.codigoDenegacion || "NO_HABILITADO"}
                </p>
              </div>
              <div className="rounded-lg bg-white p-3 border border-slate-200">
                <p className="font-bold text-slate-600">Resultado de Discrepancia</p>
                <p className={`mt-1 text-sm font-bold ${comparacionResultado.hayDiscrepancia ? "text-amber-700" : "text-emerald-700"}`}>
                  {comparacionResultado.hayDiscrepancia ? "DISCREPANCIA DETECTADA" : "COINCIDENTE"}
                </p>
                {comparacionResultado.resumenDiscrepanciaSinPii && (
                  <p className="mt-0.5 text-slate-600">{comparacionResultado.resumenDiscrepanciaSinPii}</p>
                )}
              </div>
            </div>
          )}
        </form>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <History className="h-4 w-4 text-blue-700" />
            Auditoría WORM de Modificaciones RBAC ({auditoria.length})
          </h3>
          <button
            type="button"
            onClick={() => void onRefrescarAuditoria()}
            className="rounded-lg border border-slate-300 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Actualizar bitácora
          </button>
        </div>

        {auditoria.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">No hay eventos RBAC registrados en la bitácora todavía.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="p-2.5">Fecha y hora</th>
                  <th className="p-2.5">Actor</th>
                  <th className="p-2.5">Tabla</th>
                  <th className="p-2.5">Operación</th>
                  <th className="p-2.5">Resumen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditoria.map((ev) => (
                  <tr key={ev.idAuditoria}>
                    <td className="p-2.5 whitespace-nowrap text-slate-600">
                      {new Date(ev.fechaHora).toLocaleString("es-PE", { timeZone: "America/Lima" })}
                    </td>
                    <td className="p-2.5 font-medium text-slate-900">{ev.actorNombre || ev.usuarioId || "Sistema"}</td>
                    <td className="p-2.5 font-mono text-[11px] text-slate-700">
                      {ev.esquema}.{ev.tabla}
                    </td>
                    <td className="p-2.5">
                      <span className="rounded bg-slate-100 px-2 py-0.5 font-mono font-bold text-slate-800">
                        {ev.operacion}
                      </span>
                    </td>
                    <td className="p-2.5 text-slate-700">{ev.resumen}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
