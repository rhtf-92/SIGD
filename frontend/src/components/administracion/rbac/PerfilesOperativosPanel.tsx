import { useEffect, useState } from "react";
import { Copy, Edit3, Plus, Power, Shield, Users } from "lucide-react";
import {
  actualizarPerfilOperativo,
  cambiarEstadoPerfilOperativo,
  configurarPermisosPerfil,
  crearPerfilOperativo,
  duplicarPerfilOperativo,
  listarUsuariosDePerfil,
  type PerfilOperativoItem,
  type PermisoCatalogoItem,
  type UsuarioAsociadoPerfilItem,
} from "../../../services/rbacAdminService";
import ArbolPermisosPanel from "./ArbolPermisosPanel";

interface PerfilesOperativosPanelProps {
  perfiles: PerfilOperativoItem[];
  permisosCatalogo: PermisoCatalogoItem[];
  puedeEditar: boolean;
  onRefrescar: () => Promise<void>;
}

export default function PerfilesOperativosPanel({
  perfiles,
  permisosCatalogo,
  puedeEditar,
  onRefrescar,
}: PerfilesOperativosPanelProps) {
  const [seleccionadoId, setSeleccionadoId] = useState<number | null>(null);
  const [usuariosPerfil, setUsuariosPerfil] = useState<UsuarioAsociadoPerfilItem[]>([]);
  const [cargandoUsuarios, setCargandoUsuarios] = useState(false);

  const [permisosDraft, setPermisosDraft] = useState<string[]>([]);
  const [editNombre, setEditNombre] = useState("");
  const [editDescripcion, setEditDescripcion] = useState("");

  const [modalCrear, setModalCrear] = useState(false);
  const [nuevoCodigo, setNuevoCodigo] = useState("");
  const [nuevoNombre, setNuevoNombre] = useState("");
  const [nuevaDesc, setNuevaDesc] = useState("");
  const [nuevoCategoria, setNuevoCategoria] = useState("OPERATIVO");
  const [nuevosPermisos, setNuevosPermisos] = useState<string[]>(["EXPEDIENTE_VER", "DOCUMENTO_VER"]);

  const [modalDuplicar, setModalDuplicar] = useState(false);
  const [dupCodigo, setDupCodigo] = useState("");
  const [dupNombre, setDupNombre] = useState("");

  const [procesando, setProcesando] = useState(false);
  const [feedback, setFeedback] = useState<{ tipo: "ok" | "err"; texto: string } | null>(null);

  const perfilActual = perfiles.find((p) => p.perfilId === seleccionadoId) ?? perfiles[0] ?? null;

  useEffect(() => {
    if (!perfilActual) return;
    setPermisosDraft(perfilActual.permisos);
    setEditNombre(perfilActual.nombre);
    setEditDescripcion(perfilActual.descripcion ?? "");

    const controller = new AbortController();
    setCargandoUsuarios(true);
    listarUsuariosDePerfil(perfilActual.perfilId, controller.signal)
      .then((lista) => setUsuariosPerfil(lista))
      .catch(() => setUsuariosPerfil([]))
      .finally(() => {
        if (!controller.signal.aborted) setCargandoUsuarios(false);
      });
    return () => controller.abort();
  }, [perfilActual?.perfilId, perfilActual?.permisos.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  const extraerError = (err: unknown, fallback: string) => {
    const e = err as { response?: { data?: { message?: string; detail?: string } }; message?: string };
    return e?.response?.data?.detail || e?.response?.data?.message || e?.message || fallback;
  };

  const handleGuardarMetadatos = async () => {
    if (!perfilActual) return;
    setProcesando(true);
    setFeedback(null);
    try {
      await actualizarPerfilOperativo(perfilActual.perfilId, {
        nombre: editNombre.trim(),
        descripcion: editDescripcion.trim() || null,
      });
      await onRefrescar();
      setFeedback({ tipo: "ok", texto: `Metadatos de '${perfilActual.codigo}' actualizados y auditados.` });
    } catch (err) {
      setFeedback({ tipo: "err", texto: extraerError(err, "No se pudo actualizar el perfil.") });
    } finally {
      setProcesando(false);
    }
  };

  const handleToggleVigente = async () => {
    if (!perfilActual) return;
    setProcesando(true);
    setFeedback(null);
    try {
      await cambiarEstadoPerfilOperativo(perfilActual.perfilId, !perfilActual.vigente);
      await onRefrescar();
      setFeedback({
        tipo: "ok",
        texto: !perfilActual.vigente
          ? `Perfil '${perfilActual.codigo}' reactivado.`
          : `Perfil '${perfilActual.codigo}' desactivado conservando asignaciones históricas.`,
      });
    } catch (err) {
      setFeedback({ tipo: "err", texto: extraerError(err, "No se pudo cambiar el estado del perfil.") });
    } finally {
      setProcesando(false);
    }
  };

  const handleGuardarPermisos = async () => {
    if (!perfilActual) return;
    setProcesando(true);
    setFeedback(null);
    try {
      await configurarPermisosPerfil(perfilActual.perfilId, permisosDraft);
      await onRefrescar();
      setFeedback({ tipo: "ok", texto: `Permisos del perfil '${perfilActual.codigo}' guardados en bitácora.` });
    } catch (err) {
      setFeedback({ tipo: "err", texto: extraerError(err, "Validación backend rechazó la configuración de permisos.") });
    } finally {
      setProcesando(false);
    }
  };

  const handleCrearPerfil = async (e: React.FormEvent) => {
    e.preventDefault();
    setProcesando(true);
    setFeedback(null);
    try {
      const creado = await crearPerfilOperativo({
        codigo: nuevoCodigo.trim().toUpperCase(),
        nombre: nuevoNombre.trim(),
        descripcion: nuevaDesc.trim() || null,
        categoriaFuncional: nuevoCategoria,
        permisos: nuevosPermisos,
      });
      setModalCrear(false);
      setNuevoCodigo("");
      setNuevoNombre("");
      setNuevaDesc("");
      await onRefrescar();
      setSeleccionadoId(creado.perfilId);
      setFeedback({ tipo: "ok", texto: `Perfil funcional '${creado.codigo}' creado correctamente.` });
    } catch (err) {
      setFeedback({ tipo: "err", texto: extraerError(err, "No se pudo crear el perfil funcional.") });
    } finally {
      setProcesando(false);
    }
  };

  const handleDuplicarPerfil = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!perfilActual) return;
    setProcesando(true);
    setFeedback(null);
    try {
      const { perfil, permisosCriticosOmitidos } = await duplicarPerfilOperativo(perfilActual.perfilId, {
        nuevoCodigo: dupCodigo.trim().toUpperCase(),
        nuevoNombre: dupNombre.trim(),
      });
      setModalDuplicar(false);
      setDupCodigo("");
      setDupNombre("");
      await onRefrescar();
      setSeleccionadoId(perfil.perfilId);
      setFeedback({
        tipo: "ok",
        texto:
          permisosCriticosOmitidos.length > 0
            ? `Perfil '${perfil.codigo}' duplicado sin asignaciones ni firma. Se omitieron ${permisosCriticosOmitidos.length} permiso(s) crítico(s): ${permisosCriticosOmitidos.join(", ")}.`
            : `Perfil '${perfil.codigo}' duplicado como punto de partida sin asignaciones personales.`,
      });
    } catch (err) {
      setFeedback({ tipo: "err", texto: extraerError(err, "No se pudo duplicar el perfil.") });
    } finally {
      setProcesando(false);
    }
  };

  return (
    <div className="space-y-4">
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

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Lista izquierda de perfiles */}
        <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900">Perfiles Operativos ({perfiles.length})</h2>
              <p className="text-xs text-slate-500">Catálogo funcional separado de cargos y vínculos.</p>
            </div>
            {puedeEditar && (
              <button
                type="button"
                onClick={() => setModalCrear((v) => !v)}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
              >
                <Plus className="h-3.5 w-3.5" />
                Nuevo perfil
              </button>
            )}
          </div>

          <ul className="max-h-[600px] space-y-1.5 overflow-y-auto pr-1">
            {perfiles.map((p) => {
              const activo = perfilActual?.perfilId === p.perfilId;
              return (
                <li key={p.perfilId}>
                  <button
                    type="button"
                    onClick={() => setSeleccionadoId(p.perfilId)}
                    className={`w-full rounded-xl border p-3 text-left transition ${
                      activo
                        ? "border-blue-400 bg-blue-50/70 ring-1 ring-blue-300"
                        : "border-slate-200 bg-white hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-slate-900">{p.nombre}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          p.vigente ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"
                        }`}
                      >
                        {p.vigente ? "Vigente" : "Inactivo"}
                      </span>
                    </div>
                    <p className="mt-0.5 font-mono text-[11px] text-slate-500">{p.codigo}</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5 text-[10px]">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">
                        {p.permisos.length} permisos
                      </span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">
                        {p.usuariosActivosCount} usuario(s)
                      </span>
                      {p.esSistema && (
                        <span className="rounded bg-blue-100 px-1.5 py-0.5 font-semibold text-blue-800">Base M63</span>
                      )}
                      {p.soloLectura && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-800">Solo lectura</span>
                      )}
                      {p.esAdministracionTecnica && (
                        <span className="rounded bg-rose-100 px-1.5 py-0.5 font-semibold text-rose-800">Técnico estricto</span>
                      )}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        {/* Detalle derecho */}
        <section className="min-w-0 space-y-5 lg:col-span-8">
          {modalCrear && puedeEditar && (
            <form
              onSubmit={handleCrearPerfil}
              className="rounded-xl border border-blue-200 bg-white p-5 shadow-sm space-y-3"
            >
              <h3 className="text-sm font-bold text-slate-900">Crear Nuevo Perfil Funcional</h3>
              <div className="grid gap-3 sm:grid-cols-3">
                <input
                  type="text"
                  required
                  value={nuevoCodigo}
                  onChange={(e) => setNuevoCodigo(e.target.value)}
                  placeholder="Código (ej. OPERADOR_ARCHIVO)"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
                <input
                  type="text"
                  required
                  value={nuevoNombre}
                  onChange={(e) => setNuevoNombre(e.target.value)}
                  placeholder="Nombre visible del perfil"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                <select
                  value={nuevoCategoria}
                  onChange={(e) => setNuevoCategoria(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="OPERATIVO">Categoría: OPERATIVO</option>
                  <option value="SOPORTE_DOCUMENTAL">Categoría: SOPORTE_DOCUMENTAL</option>
                  <option value="ESPECIALISTA">Categoría: ESPECIALISTA</option>
                </select>
              </div>
              <textarea
                rows={2}
                value={nuevaDesc}
                onChange={(e) => setNuevaDesc(e.target.value)}
                placeholder="Descripción de competencias y alcance operativo..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
              <div className="flex flex-wrap gap-2">
                {["EXPEDIENTE_VER", "DOCUMENTO_VER", "DOCUMENTO_REDACTAR", "EXPEDIENTE_ATENDER", "REPORTE_LEER"].map((cod) => {
                  const sel = nuevosPermisos.includes(cod);
                  return (
                    <button
                      key={cod}
                      type="button"
                      onClick={() =>
                        setNuevosPermisos((prev) => (sel ? prev.filter((x) => x !== cod) : [...prev, cod]))
                      }
                      className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] font-semibold ${
                        sel ? "border-blue-600 bg-blue-50 text-blue-800" : "border-slate-200 bg-slate-50 text-slate-600"
                      }`}
                    >
                      {sel ? "✓ " : "+ "}
                      {cod}
                    </button>
                  );
                })}
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalCrear(false)}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={procesando}
                  className="rounded-lg bg-blue-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  Crear perfil funcional
                </button>
              </div>
            </form>
          )}

          {perfilActual && (
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-5">
              <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Shield className="h-5 w-5 text-blue-700" />
                    <h3 className="text-lg font-bold text-slate-900">{perfilActual.nombre}</h3>
                    <code className="rounded bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700">
                      {perfilActual.codigo}
                    </code>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    Categoría: {perfilActual.categoriaFuncional} · {perfilActual.esSistema ? "Perfil base protegido" : "Perfil funcional editable"}
                  </p>
                </div>

                {puedeEditar && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setDupCodigo(`${perfilActual.codigo}_COPIA`.slice(0, 48));
                        setDupNombre(`${perfilActual.nombre} (Copia funcional)`);
                        setModalDuplicar((v) => !v);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Duplicar
                    </button>
                    <button
                      type="button"
                      disabled={procesando || perfilActual.codigo === "ADMINISTRADOR_SIGD"}
                      onClick={() => void handleToggleVigente()}
                      className={`inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${
                        perfilActual.vigente
                          ? "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                          : "border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100"
                      }`}
                    >
                      <Power className="h-3.5 w-3.5" />
                      {perfilActual.vigente ? "Desactivar" : "Reactivar"}
                    </button>
                  </div>
                )}
              </div>

              {modalDuplicar && puedeEditar && (
                <form onSubmit={handleDuplicarPerfil} className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 space-y-3">
                  <p className="text-xs font-bold text-amber-950">
                    Duplicar '{perfilActual.codigo}' (omite permisos críticos de firma/gobierno y asignaciones personales)
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      type="text"
                      required
                      value={dupCodigo}
                      onChange={(e) => setDupCodigo(e.target.value)}
                      placeholder="Nuevo código"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono"
                    />
                    <input
                      type="text"
                      required
                      value={dupNombre}
                      onChange={(e) => setDupNombre(e.target.value)}
                      placeholder="Nuevo nombre"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setModalDuplicar(false)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={procesando}
                      className="rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
                    >
                      Confirmar duplicado seguro
                    </button>
                  </div>
                </form>
              )}

              {/* Edición de nombre y descripción */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Nombre visible</label>
                  <input
                    type="text"
                    disabled={!puedeEditar}
                    value={editNombre}
                    onChange={(e) => setEditNombre(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Descripción</label>
                  <input
                    type="text"
                    disabled={!puedeEditar}
                    value={editDescripcion}
                    onChange={(e) => setEditDescripcion(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-100"
                  />
                </div>
              </div>

              {puedeEditar && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={procesando}
                    onClick={() => void handleGuardarMetadatos()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    Guardar descripción / nombre
                  </button>
                  <button
                    type="button"
                    disabled={procesando}
                    onClick={() => void handleGuardarPermisos()}
                    className="rounded-lg bg-blue-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                  >
                    Guardar matriz de permisos
                  </button>
                </div>
              )}

              {/* Árbol de permisos del perfil seleccionado */}
              <ArbolPermisosPanel
                permisosCatalogo={permisosCatalogo}
                permisosSeleccionados={permisosDraft}
                onChangeSeleccion={setPermisosDraft}
                soloLectura={!puedeEditar}
                esAdministracionTecnica={perfilActual.esAdministracionTecnica}
                esPerfilSoloLectura={perfilActual.soloLectura}
                esPerfilSistema={perfilActual.esSistema}
              />

              {/* Usuarios asociados */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <h4 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-700">
                  <Users className="h-4 w-4 text-blue-700" />
                  Usuarios asociados ({usuariosPerfil.length})
                </h4>
                {cargandoUsuarios ? (
                  <p className="text-xs text-slate-500">Consultando usuarios...</p>
                ) : usuariosPerfil.length === 0 ? (
                  <p className="text-xs text-slate-500">Ningún usuario tiene asignado este perfil actualmente.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-[11px] uppercase text-slate-500">
                        <tr>
                          <th className="py-1.5 pr-3">Usuario</th>
                          <th className="py-1.5 pr-3">Unidad</th>
                          <th className="py-1.5 pr-3">Scope</th>
                          <th className="py-1.5 pr-3">Estado</th>
                          <th className="py-1.5">Vigencia</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {usuariosPerfil.map((u) => (
                          <tr key={u.idAsignacionPerfil}>
                            <td className="py-2 pr-3 font-semibold text-slate-900">
                              {u.nombreCompleto} <span className="font-mono font-normal text-slate-500">({u.usuario})</span>
                            </td>
                            <td className="py-2 pr-3 text-slate-700">{u.areaCodigo || "Global"}</td>
                            <td className="py-2 pr-3 font-mono text-[11px]">{u.scope}</td>
                            <td className="py-2 pr-3">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                  u.estado === "ACTIVO" ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"
                                }`}
                              >
                                {u.estado}
                              </span>
                            </td>
                            <td className="py-2 text-slate-600">
                              {new Date(u.vigenteDesde).toLocaleDateString("es-PE")} →{" "}
                              {u.vigenteHasta ? new Date(u.vigenteHasta).toLocaleDateString("es-PE") : "Indefinida"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
