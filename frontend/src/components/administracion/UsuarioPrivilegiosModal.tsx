import { useEffect, useState } from "react";
import {
  X,
  Shield,
  ShieldOff,
  UserX,
  UserCheck,
  History,
  CheckCircle2,
  PlusCircle,
  Lock,
  CalendarClock,
  KeyRound,
} from "lucide-react";
import {
  obtenerPrivilegiosUsuario,
  otorgarHabilitacionUsuario,
  cambiarEstadoHabilitacionUsuario,
  cambiarEstadoCuentaUsuario,
  verificarVinculoUsuario,
  type AreaCatalogo,
  type RolCatalogo,
} from "../../services/adminUsuariosService";
import {
  asignarPerfilOperativoUsuario,
  listarAsignacionesPerfilUsuario,
  listarPerfilesDetalle,
  obtenerPermisosEfectivosUsuario,
  revocarAsignacionPerfilUsuario,
  type AsignacionPerfilHistorialItem,
  type InformePermisosEfectivosDto,
  type PerfilOperativoItem,
  type ScopeOperativo,
} from "../../services/rbacAdminService";
import type { FichaPrivilegiosUsuario } from "../../types/usuarioAdmin";
import { Button } from "../ui/Button";

const PERFILES_PRIVILEGIADOS_RESERVADOS = new Set([
  "ADMINISTRADOR_SIGD",
  "APROBADOR_DIRECCION",
  "SUBDIRECTOR_ACADEMICO",
  "AUTORIZADOR_DEVOLUCION",
  "APROBADOR_TUPA",
  "AUDITOR_INSTITUCIONAL",
]);

interface UsuarioPrivilegiosModalProps {
  usuarioId: string | null;
  onClose: () => void;
  onUpdated: () => void;
  roles: readonly RolCatalogo[];
  areas: readonly AreaCatalogo[];
  rolSolicitante?: string;
  usuarioActorId?: string;
  soloLectura?: boolean;
}

export default function UsuarioPrivilegiosModal({
  usuarioId,
  onClose,
  onUpdated,
  roles,
  areas,
  rolSolicitante,
  usuarioActorId,
  soloLectura = false,
}: UsuarioPrivilegiosModalProps) {
  const [ficha, setFicha] = useState<FichaPrivilegiosUsuario | null>(null);
  const [informeRbac, setInformeRbac] = useState<InformePermisosEfectivosDto | null>(null);
  const [asignacionesPerfil, setAsignacionesPerfil] = useState<AsignacionPerfilHistorialItem[]>([]);
  const [catalogoPerfiles, setCatalogoPerfiles] = useState<PerfilOperativoItem[]>([]);

  const [cargando, setCargando] = useState(false);
  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);
  const [tab, setTab] = useState<"perfiles" | "efectivos" | "habilitaciones" | "cuenta" | "auditoria">("perfiles");

  // Form asignación de perfil operativo (RBAC-03)
  const [perfilCodigo, setPerfilCodigo] = useState("");
  const [perfilScope, setPerfilScope] = useState<ScopeOperativo>("AREA");
  const [perfilAreaId, setPerfilAreaId] = useState("");
  const [perfilFechaFin, setPerfilFechaFin] = useState("");
  const [perfilSustento, setPerfilSustento] = useState("");
  const [motivoRevocarPerfil, setMotivoRevocarPerfil] = useState("");

  // Form habilitación heredada
  const [rolId, setRolId] = useState("");
  const [areaId, setAreaId] = useState("");
  const [fechaFin, setFechaFin] = useState("");
  const [motivoHab, setMotivoHab] = useState("");
  const [motivoCambioHab, setMotivoCambioHab] = useState("");
  const [motivoCuenta, setMotivoCuenta] = useState("");

  const esSuperAdmin = rolSolicitante === "SUPERADMINISTRADOR";
  const esMismoUsuario = Boolean(usuarioActorId && usuarioId && usuarioActorId === usuarioId);
  const rolesPermitidos = roles.filter((r) => {
    const c = r.codigo.toUpperCase();
    if (c === "CIUDADANO") return false;
    if (!esSuperAdmin && ["SUPERADMINISTRADOR", "ADMINISTRADOR", "DIRECTOR"].includes(c)) return false;
    return true;
  });

  const perfilesAsignables = catalogoPerfiles.filter(
    (p) => p.vigente && !PERFILES_PRIVILEGIADOS_RESERVADOS.has(p.codigo),
  );

  const cargar = async () => {
    if (!usuarioId) return;
    setCargando(true);
    setError(null);
    try {
      const [fData, infData, asigData, perData] = await Promise.all([
        obtenerPrivilegiosUsuario(usuarioId),
        obtenerPermisosEfectivosUsuario(usuarioId).catch(() => null),
        listarAsignacionesPerfilUsuario({ idUsuario: usuarioId }).catch(() => []),
        listarPerfilesDetalle().catch(() => []),
      ]);
      setFicha(fData);
      setInformeRbac(infData);
      setAsignacionesPerfil(asigData);
      setCatalogoPerfiles(perData);
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.response?.data?.detail || "No se pudo cargar la ficha RBAC del usuario.");
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    if (usuarioId) {
      setOkMsg(null);
      setError(null);
      void cargar();
    } else {
      setFicha(null);
      setInformeRbac(null);
      setAsignacionesPerfil([]);
    }
  }, [usuarioId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!usuarioId) return null;

  const handleAsignarPerfil = async (e: React.FormEvent) => {
    e.preventDefault();
    if (esMismoUsuario || soloLectura) return;
    if (!perfilCodigo) {
      setError("Seleccione un perfil operativo funcional.");
      return;
    }
    setProcesando(true);
    setError(null);
    setOkMsg(null);
    try {
      await asignarPerfilOperativoUsuario({
        idUsuario: usuarioId,
        perfilCodigo,
        scope: perfilScope,
        areaId: perfilScope === "INSTITUCIONAL" || perfilScope === "GLOBAL_TECNICO" || perfilScope === "PROPIO" ? null : perfilAreaId || null,
        vigenteHasta: perfilFechaFin ? new Date(`${perfilFechaFin}T23:59:59Z`).toISOString() : null,
        tipoDocumentoSustento: perfilSustento.trim() ? "MEMORANDO" : null,
        numeroDocumentoSustento: perfilSustento.trim() || null,
      });
      setPerfilCodigo("");
      setPerfilAreaId("");
      setPerfilFechaFin("");
      setPerfilSustento("");
      await cargar();
      setOkMsg("Perfil operativo asignado y auditado sobre el motor central RBAC.");
      onUpdated();
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.response?.data?.message || "No se pudo asignar el perfil operativo.");
    } finally {
      setProcesando(false);
    }
  };

  const handleRevocarPerfil = async (idAsig: string) => {
    if (esMismoUsuario || soloLectura) return;
    const motivo = motivoRevocarPerfil.trim();
    if (motivo.length < 4) {
      setError("Ingrese un motivo de revocación de al menos 4 caracteres.");
      return;
    }
    setProcesando(true);
    setError(null);
    setOkMsg(null);
    try {
      await revocarAsignacionPerfilUsuario(idAsig, motivo);
      setMotivoRevocarPerfil("");
      await cargar();
      setOkMsg("Asignación de perfil revocada inmediatamente y registrada en bitácora.");
      onUpdated();
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.response?.data?.message || "No se pudo revocar el perfil.");
    } finally {
      setProcesando(false);
    }
  };

  const handleOtorgar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rolId || motivoHab.trim().length < 6) {
      setError("Seleccione un rol e ingrese un motivo de al menos 6 caracteres.");
      return;
    }
    setProcesando(true);
    setError(null);
    setOkMsg(null);
    try {
      const data = await otorgarHabilitacionUsuario(usuarioId, {
        rolId,
        areaId: areaId || null,
        idVinculoOrigen: ficha?.vinculos[0]?.idVinculo ?? null,
        fechaFin: fechaFin ? new Date(fechaFin).toISOString() : null,
        motivo: motivoHab.trim(),
      });
      setFicha(data);
      setRolId("");
      setAreaId("");
      setFechaFin("");
      setMotivoHab("");
      await cargar();
      setOkMsg("Habilitación institucional otorgada y token sincronizado.");
      onUpdated();
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.response?.data?.detail || "No se pudo otorgar la habilitación.");
    } finally {
      setProcesando(false);
    }
  };

  const handleEstadoHabilitacion = async (habId: string, estado: "ACTIVA" | "SUSPENDIDA" | "REVOCADA") => {
    const motivo = motivoCambioHab.trim();
    if (motivo.length < 6) {
      setError("Ingrese primero el motivo formal en el campo correspondiente (mínimo 6 caracteres).");
      return;
    }
    setProcesando(true);
    setError(null);
    setOkMsg(null);
    try {
      const data = await cambiarEstadoHabilitacionUsuario(usuarioId, habId, { estado, motivo });
      setFicha(data);
      setMotivoCambioHab("");
      setOkMsg(
        estado === "REVOCADA"
          ? "Habilitación institucional revocada e invalidación inmediata de sesiones/JWT aplicada."
          : `Habilitación actualizada a ${estado}.`,
      );
      onUpdated();
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.response?.data?.detail || "Operación bloqueada por control jerárquico.");
    } finally {
      setProcesando(false);
    }
  };

  const handleEstadoCuenta = async (accion: "SUSPENDER" | "REACTIVAR") => {
    if (motivoCuenta.trim().length < 8) {
      setError("Debe ingresar un motivo formal de al menos 8 caracteres para suspender o reactivar la cuenta.");
      return;
    }
    setProcesando(true);
    setError(null);
    setOkMsg(null);
    try {
      const data = await cambiarEstadoCuentaUsuario(usuarioId, { accion, motivo: motivoCuenta.trim() });
      setFicha(data);
      setMotivoCuenta("");
      setOkMsg(
        accion === "SUSPENDER"
          ? "Cuenta suspendida completamente y sesiones revocadas."
          : "Cuenta reactivada correctamente.",
      );
      onUpdated();
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.response?.data?.detail || "No se pudo modificar el estado de la cuenta.");
    } finally {
      setProcesando(false);
    }
  };

  const handleVerificarVinculo = async (vinculoId: string) => {
    setProcesando(true);
    setError(null);
    try {
      const data = await verificarVinculoUsuario(usuarioId, vinculoId, {
        fuenteVerificacion: "VERIFICACION_PANEL_USUARIOS",
        motivo: "Validación administrativa de vínculo académico/institucional",
      });
      setFicha(data);
      setOkMsg("Vínculo verificado oficialmente.");
      onUpdated();
    } catch (err: any) {
      setError(err?.response?.data?.message || "No se pudo verificar el vínculo.");
    } finally {
      setProcesando(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-4 overflow-y-auto"
    >
      <div className="my-6 w-full max-w-4xl rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-2xl space-y-4">
        <div className="flex items-start justify-between border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Ficha Integral de Identidad, Perfiles y Permisos Efectivos
            </h2>
            {ficha && (
              <p className="text-xs text-slate-600 mt-0.5">
                <strong>{ficha.cuenta.nombreCompleto}</strong> · Doc: {ficha.cuenta.numeroDocumento} · Condición:{" "}
                <span className="font-semibold text-blue-800">{ficha.cuenta.condicionActor}</span> · Estado cuenta:{" "}
                <span className={ficha.cuenta.activo ? "text-emerald-700 font-semibold" : "text-rose-700 font-semibold"}>
                  {ficha.cuenta.estadoCuenta}
                </span>
                {informeRbac?.modoEstrictoActivo && (
                  <span className="ml-2 rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-900">
                    RBAC ESTRICTO LAB
                  </span>
                )}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar panel de privilegios"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {esMismoUsuario && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex items-center gap-2">
            <Lock className="w-4 h-4 shrink-0" />
            <span>
              <strong>Protección anti-autoescalamiento:</strong> está consultando su propia cuenta; las asignaciones y revocaciones de perfiles o privilegios permanecen bloqueadas.
            </span>
          </div>
        )}

        {error && <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{error}</div>}
        {okMsg && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{okMsg}</div>}

        <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2 text-xs">
          {[
            { id: "perfiles", label: "Perfiles Operativos y Cargo" },
            { id: "efectivos", label: `Permisos Efectivos (${informeRbac?.permisosEfectivos.length ?? 0})` },
            { id: "habilitaciones", label: "Vínculos y Habilitaciones" },
            { id: "auditoria", label: "Historial Otorgamientos y Revocaciones" },
            ...(!soloLectura && !esMismoUsuario ? [{ id: "cuenta", label: "Cuenta" }] : []),
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as any)}
              className={`rounded-lg px-3 py-1.5 font-semibold transition ${
                tab === t.id ? "bg-blue-700 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {cargando || !ficha ? (
          <div className="py-10 text-center text-xs text-slate-500">Cargando ficha RBAC, asignaciones y permisos efectivos...</div>
        ) : (
          <div className="space-y-4 max-h-[65vh] overflow-y-auto pr-1">
            {tab === "perfiles" && (
              <div className="space-y-4 text-xs">
                {/* Resumen de cargo, área y vínculos */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                    <h3 className="font-bold text-slate-800 mb-1.5">Área y Cargo Asignado</h3>
                    {!informeRbac || informeRbac.asignacionesCargo.length === 0 ? (
                      <p className="text-slate-500">Sin asignación vigente de cargo en OrganiCore.</p>
                    ) : (
                      <ul className="space-y-1">
                        {informeRbac.asignacionesCargo.map((a, idx) => (
                          <li key={`${a.cargoCodigo}-${idx}`} className="rounded bg-white p-2 border border-slate-200">
                            <strong>{a.cargoCodigo}</strong> — Unidad: <strong>{a.areaCodigo}</strong>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                    <h3 className="font-bold text-slate-800 mb-1.5">Vínculo Institucional (no otorga permisos)</h3>
                    {ficha.vinculos.length === 0 ? (
                      <p className="text-slate-500">Sin vínculos registrados.</p>
                    ) : (
                      <ul className="space-y-1">
                        {ficha.vinculos.map((v) => (
                          <li key={v.idVinculo} className="rounded bg-white p-2 border border-slate-200">
                            <strong>{v.nombre}</strong> ({v.codigo}) · {v.estado}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                {/* Lista de perfiles operativos asignados */}
                <div className="space-y-2">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <h3 className="font-bold text-slate-900">Perfiles Operativos Asignados</h3>
                    {!soloLectura && !esMismoUsuario && (
                      <input
                        type="text"
                        value={motivoRevocarPerfil}
                        onChange={(e) => setMotivoRevocarPerfil(e.target.value)}
                        placeholder="Motivo para revocar perfil (mín. 4 caracteres)"
                        className="w-full sm:w-72 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                      />
                    )}
                  </div>

                  {asignacionesPerfil.length === 0 ? (
                    <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-slate-500">
                      Sin asignaciones en `asignacion_perfil_operativo`.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {asignacionesPerfil.map((asig) => (
                        <div
                          key={asig.idAsignacionPerfil}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-slate-200 p-3"
                        >
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <strong className="text-slate-900">{asig.perfilNombre}</strong>
                              <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-bold">
                                {asig.perfilCodigo}
                              </code>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                  asig.estado === "ACTIVO" ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"
                                }`}
                              >
                                {asig.estado}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-600 mt-0.5">
                              Alcance: <strong>{asig.scope}</strong> · Unidad:{" "}
                              <strong>{asig.areaNombre ? `${asig.areaCodigo} - ${asig.areaNombre}` : "Sin restricción de unidad"}</strong> ·{" "}
                              {new Date(asig.vigenteDesde).toLocaleDateString("es-PE")} →{" "}
                              {asig.vigenteHasta ? new Date(asig.vigenteHasta).toLocaleDateString("es-PE") : "Vigente"}
                            </p>
                          </div>

                          {asig.estado === "ACTIVO" && !soloLectura && !esMismoUsuario && (
                            <button
                              type="button"
                              disabled={procesando}
                              onClick={() => void handleRevocarPerfil(asig.idAsignacionPerfil)}
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 font-semibold text-rose-800 hover:bg-rose-100 shrink-0"
                            >
                              <ShieldOff className="w-3.5 h-3.5" />
                              Revocar perfil
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Formulario asignar perfil dentro de competencias del admin */}
                {!soloLectura && !esMismoUsuario && (
                  <form onSubmit={handleAsignarPerfil} className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 space-y-3">
                    <h4 className="font-bold text-slate-900 flex items-center gap-1.5">
                      <PlusCircle className="w-4 h-4 text-blue-700" />
                      Asignar Perfil Operativo (excluye competencias reservadas y autoasignación)
                    </h4>
                    <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                      <select
                        required
                        aria-label="Perfil operativo a asignar"
                        value={perfilCodigo}
                        onChange={(e) => setPerfilCodigo(e.target.value)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                      >
                        <option value="">-- Seleccionar perfil --</option>
                        {perfilesAsignables.map((p) => (
                          <option key={p.perfilId} value={p.codigo}>
                            {p.nombre} ({p.codigo})
                          </option>
                        ))}
                      </select>

                      <select
                        aria-label="Alcance (scope)"
                        value={perfilScope}
                        onChange={(e) => setPerfilScope(e.target.value as ScopeOperativo)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                      >
                        <option value="AREA">AREA (acotado a unidad)</option>
                        <option value="EXPEDIENTE_ASIGNADO">EXPEDIENTE_ASIGNADO</option>
                        <option value="PROPIO">PROPIO (solo titular)</option>
                      </select>

                      <select
                        aria-label="Unidad orgánica de asignación"
                        value={perfilAreaId}
                        onChange={(e) => setPerfilAreaId(e.target.value)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                      >
                        <option value="">-- Unidad orgánica --</option>
                        {areas.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.sigla ? `${a.sigla} - ${a.nombre}` : a.nombre}
                          </option>
                        ))}
                      </select>

                      <input
                        type="date"
                        aria-label="Fecha fin vigencia perfil"
                        value={perfilFechaFin}
                        onChange={(e) => setPerfilFechaFin(e.target.value)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                      />
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={perfilSustento}
                        onChange={(e) => setPerfilSustento(e.target.value)}
                        placeholder="Documento de sustento (ej. MEM-2026-014-DIR)"
                        className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                      />
                      <Button type="submit" size="sm" variant="primary" isLoading={procesando}>
                        Asignar perfil operativo
                      </Button>
                    </div>
                  </form>
                )}
              </div>
            )}

            {tab === "efectivos" && (
              <div className="space-y-4 text-xs">
                <div>
                  <h3 className="font-bold text-slate-900 mb-2 flex items-center gap-1.5">
                    <KeyRound className="w-4 h-4 text-blue-700" />
                    Permisos Efectivos Resueltos, Origen, Alcance y Vigencia
                  </h3>
                  {!informeRbac || informeRbac.permisosEfectivos.length === 0 ? (
                    <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-slate-600">
                      El usuario no posee permisos efectivos activos en el modelo contextual.
                    </p>
                  ) : (
                    <div className="overflow-x-auto rounded-xl border border-slate-200">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
                          <tr>
                            <th className="p-2.5">Permiso</th>
                            <th className="p-2.5">Origen</th>
                            <th className="p-2.5">Unidad</th>
                            <th className="p-2.5">Alcance</th>
                            <th className="p-2.5">Vigencia / Restricción</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {informeRbac.permisosEfectivos.map((pe, idx) => (
                            <tr key={`${pe.permiso}-${pe.origenCodigo}-${idx}`}>
                              <td className="p-2.5 font-mono font-bold text-slate-900">{pe.permiso}</td>
                              <td className="p-2.5">
                                <span className="font-semibold text-slate-800">{pe.origenCodigo}</span>
                                <span className="block text-[10px] text-slate-500">{pe.origen}</span>
                              </td>
                              <td className="p-2.5 font-medium">{pe.areaCodigo || "Global / N/A"}</td>
                              <td className="p-2.5 font-mono text-[11px]">{pe.scope}</td>
                              <td className="p-2.5 text-slate-600">
                                {pe.vigenteHasta ? `Hasta ${new Date(pe.vigenteHasta).toLocaleDateString("es-PE")}` : "Vigente"}
                                {pe.restriccionCustodia ? " · Requiere custodia" : ""}
                                {pe.competenciaDocumental ? ` · ${pe.competenciaDocumental}` : ""}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div>
                  <h3 className="font-bold text-slate-900 mb-2 flex items-center gap-1.5">
                    <CalendarClock className="w-4 h-4 text-amber-700" />
                    Delegaciones, Encargaturas y Facultades de Despacho
                  </h3>
                  {!informeRbac || (informeRbac.encargaturas.length === 0 && informeRbac.competenciasFirmaPorArea.length === 0) ? (
                    <p className="text-slate-500">Sin encargaturas temporales ni facultades de despacho registradas.</p>
                  ) : (
                    <div className="space-y-2">
                      {informeRbac.competenciasFirmaPorArea.map((cf, idx) => (
                        <div key={`cf-${idx}`} className="rounded-lg border border-blue-200 bg-blue-50/40 p-2.5">
                          <strong>{cf.fuente}</strong> · Unidad: <strong>{cf.areaCodigo || "N/A"}</strong> · Tipo: {cf.tipoResolucion || "General"}
                        </div>
                      ))}
                      {informeRbac.encargaturas.map((enc) => (
                        <div key={enc.idResponsabilidad} className="rounded-lg border border-slate-200 p-2.5">
                          <div className="flex items-center justify-between">
                            <strong>
                              {enc.tipo} en {enc.areaCodigo || enc.areaId}
                            </strong>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                enc.vigenteEnCorte ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800"
                              }`}
                            >
                              {enc.vigenteEnCorte ? "Vigente" : enc.motivoInvalidez || enc.estado}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 mt-0.5">
                            {new Date(enc.vigenteDesde).toLocaleDateString("es-PE")} →{" "}
                            {enc.vigenteHasta ? new Date(enc.vigenteHasta).toLocaleDateString("es-PE") : "Sin fin"}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === "habilitaciones" && (
              <div className="space-y-4 text-xs">
                <div>
                  <h3 className="font-bold text-slate-800 mb-2">Vínculos Institucionales / Académicos</h3>
                  {ficha.vinculos.length === 0 ? (
                    <p className="text-slate-500">Sin vínculos registrados.</p>
                  ) : (
                    <div className="space-y-2">
                      {ficha.vinculos.map((v) => (
                        <div key={v.idVinculo} className="flex items-center justify-between rounded-xl border border-slate-200 p-3">
                          <div>
                            <p className="font-bold text-slate-900">
                              {v.nombre} ({v.codigo})
                            </p>
                            <p className="text-[11px] text-slate-500">
                              Categoría: {v.categoriaActor} · Estado: {v.estado} ·{" "}
                              {v.verificado ? `Verificado (${v.fuenteVerificacion || "SIGD"})` : "Pendiente de verificación"}
                            </p>
                          </div>
                          {!v.verificado && !soloLectura && (
                            <Button size="sm" variant="secondary" onClick={() => void handleVerificarVinculo(v.idVinculo)}>
                              <CheckCircle2 className="w-3.5 h-3.5 mr-1 inline" />
                              Verificar vínculo
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <h3 className="font-bold text-slate-800">Habilitaciones institucionales de rol</h3>
                    {!soloLectura && !esMismoUsuario && (
                      <input
                        type="text"
                        value={motivoCambioHab}
                        onChange={(e) => setMotivoCambioHab(e.target.value)}
                        placeholder="Motivo para suspender/revocar/activar (mín. 6 caracteres)"
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs w-full sm:w-80"
                      />
                    )}
                  </div>
                  {ficha.habilitaciones.length === 0 ? (
                    <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-slate-600">
                      Sin habilitaciones institucionales registradas.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {ficha.habilitaciones.map((h) => (
                        <div key={h.habilitacionId} className="rounded-xl border border-slate-200 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2">
                              <strong className="text-slate-900">{h.rolNombre || h.rolCodigo}</strong>
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-800">
                                {h.estado}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-600">
                              Área: {h.areaNombre || "Global / Sin área"} · Inicio: {new Date(h.fechaInicio).toLocaleDateString("es-PE")}
                              {h.fechaFin ? ` · Fin: ${new Date(h.fechaFin).toLocaleDateString("es-PE")}` : " · Sin vencimiento"}
                            </p>
                            <p className="text-[11px] text-slate-500">Motivo: {h.motivo}</p>
                          </div>
                          {!soloLectura && !esMismoUsuario && (
                            <div className="flex flex-wrap gap-1.5 shrink-0">
                              {h.estado === "ACTIVA" ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={procesando}
                                    onClick={() => void handleEstadoHabilitacion(h.habilitacionId, "SUSPENDIDA")}
                                    className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 font-semibold text-amber-900 hover:bg-amber-100"
                                  >
                                    <Shield className="w-3.5 h-3.5" />
                                    Suspender cargo
                                  </button>
                                  <button
                                    type="button"
                                    disabled={procesando}
                                    onClick={() => void handleEstadoHabilitacion(h.habilitacionId, "REVOCADA")}
                                    className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1 font-semibold text-rose-800 hover:bg-rose-100"
                                  >
                                    <ShieldOff className="w-3.5 h-3.5" />
                                    Revocar cargo
                                  </button>
                                </>
                              ) : h.estado === "SUSPENDIDA" ? (
                                <button
                                  type="button"
                                  disabled={procesando}
                                  onClick={() => void handleEstadoHabilitacion(h.habilitacionId, "ACTIVA")}
                                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-800 hover:bg-emerald-100"
                                >
                                  Reactivar
                                </button>
                              ) : null}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {!soloLectura && !esMismoUsuario && (
                  <form onSubmit={handleOtorgar} className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 space-y-3">
                    <h4 className="font-bold text-slate-900">Otorgar habilitación de rol complementaria</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <select
                        value={rolId}
                        onChange={(e) => setRolId(e.target.value)}
                        required
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                      >
                        <option value="">-- Seleccionar Rol --</option>
                        {rolesPermitidos.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.nombre || r.codigo}
                          </option>
                        ))}
                      </select>
                      <select
                        value={areaId}
                        onChange={(e) => setAreaId(e.target.value)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                      >
                        <option value="">-- Área (opcional) --</option>
                        {areas.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.sigla ? `${a.sigla} - ${a.nombre}` : a.nombre}
                          </option>
                        ))}
                      </select>
                      <input
                        type="date"
                        value={fechaFin}
                        onChange={(e) => setFechaFin(e.target.value)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                      />
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={motivoHab}
                        onChange={(e) => setMotivoHab(e.target.value)}
                        placeholder="Motivo o documento de designación (mín. 6 caracteres) *"
                        required
                        className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                      />
                      <Button type="submit" size="sm" variant="primary" isLoading={procesando}>
                        Otorgar habilitación
                      </Button>
                    </div>
                  </form>
                )}
              </div>
            )}

            {tab === "cuenta" && !soloLectura && !esMismoUsuario && (
              <div className="rounded-xl border border-rose-200 bg-rose-50/40 p-4 space-y-3 text-xs">
                <h3 className="font-bold text-slate-900">
                  Operación Independiente: Suspensión o Reactivación Total de Cuenta
                </h3>
                <p className="text-slate-600">
                  Suspender la cuenta bloquea el inicio de sesión y revoca todos los JWT emitidos, conservando intacto el histórico documental y de vínculos.
                </p>
                <input
                  type="text"
                  value={motivoCuenta}
                  onChange={(e) => setMotivoCuenta(e.target.value)}
                  placeholder="Motivo formal obligatorio (mínimo 8 caracteres)"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                />
                <div className="flex justify-end gap-2">
                  {ficha.cuenta.activo ? (
                    <button
                      type="button"
                      disabled={procesando}
                      onClick={() => void handleEstadoCuenta("SUSPENDER")}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-rose-700 px-4 py-2 font-semibold text-white hover:bg-rose-800"
                    >
                      <UserX className="w-4 h-4" />
                      Suspender cuenta completa
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={procesando}
                      onClick={() => void handleEstadoCuenta("REACTIVAR")}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-800"
                    >
                      <UserCheck className="w-4 h-4" />
                      Reactivar cuenta completa
                    </button>
                  )}
                </div>
              </div>
            )}

            {tab === "auditoria" && (
              <div className="space-y-4 text-xs">
                <div>
                  <h3 className="font-bold text-slate-900 mb-2">Historial de Perfiles Operativos</h3>
                  {asignacionesPerfil.length === 0 ? (
                    <p className="text-slate-500">Sin historial de asignaciones de perfiles.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 px-3">
                      {asignacionesPerfil.map((a) => (
                        <div key={a.idAsignacionPerfil} className="py-2">
                          <div className="flex justify-between font-semibold">
                            <span>
                              {a.perfilCodigo} ({a.scope} · {a.areaCodigo || "Global"}) — {a.estado}
                            </span>
                            <span className="text-slate-500">{new Date(a.creadoEn).toLocaleString("es-PE")}</span>
                          </div>
                          {(a.motivoRevocacion || a.motivoFinalizacion || a.motivoAnulacion || a.numeroDocumentoSustento) && (
                            <p className="text-slate-600 mt-0.5">
                              {a.motivoRevocacion || a.motivoFinalizacion || a.motivoAnulacion || `Sustento: ${a.numeroDocumentoSustento}`}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <h3 className="font-bold text-slate-900 mb-2">Bitácora de Habilitaciones</h3>
                  {ficha.auditoria.length === 0 ? (
                    <p className="py-2 text-slate-500 flex items-center gap-1.5">
                      <History className="w-4 h-4" />
                      Sin eventos en bitácora de habilitaciones todavía.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 px-3">
                      {ficha.auditoria.map((a) => (
                        <div key={a.auditoriaId} className="py-2 space-y-0.5">
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-slate-900">{a.accion}</span>
                            <span className="text-[11px] text-slate-500">
                              {new Date(a.creadoEn).toLocaleString("es-PE")}
                            </span>
                          </div>
                          <p className="text-slate-700">{a.motivo}</p>
                          <p className="text-[11px] text-slate-500">
                            Ejecutado por: {a.actorNombre} · {a.estadoAnterior || "—"} → {a.estadoNuevo || "—"}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
