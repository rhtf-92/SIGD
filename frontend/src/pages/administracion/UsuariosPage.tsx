import { useState } from "react";
import { UserPlus, CheckCircle2, Shield, History, X } from "lucide-react";
import AdminPageHeader from "../../components/administracion/AdminPageHeader";
import NuevoUsuarioModal from "../../components/administracion/NuevoUsuarioModal";
import UsuarioPrivilegiosModal from "../../components/administracion/UsuarioPrivilegiosModal";
import { useUsuariosAdmin } from "../../hooks/useUsuariosAdmin";
import { useAuthStore } from "../../stores/authStore";
import { listarAuditoriaGlobalPrivilegios } from "../../services/adminUsuariosService";
import type { EstadoUsuario } from "../../types/usuarioAdmin";

function estiloEstado(estado: EstadoUsuario) {
  if (estado === "Activo") return "bg-emerald-100 text-emerald-700";
  if (estado === "Bloqueado") return "bg-red-100 text-red-700";
  return "bg-slate-200 text-slate-700";
}

export default function UsuariosPage() {
  const usuarioActual = useAuthStore((state) => state.usuario);
  const esSoloAuditor = Boolean(
    usuarioActual?.perfiles?.includes("AUDITOR_INSTITUCIONAL") &&
      !usuarioActual?.perfiles?.includes("ADMINISTRADOR_SIGD"),
  );
  const esSuperAdmin = usuarioActual?.rol === "SUPERADMINISTRADOR" && !esSoloAuditor;
  const esAdmin =
    !esSoloAuditor && (usuarioActual?.rol === "ADMINISTRADOR" || esSuperAdmin);
  const [modalNuevoAbierto, setModalNuevoAbierto] = useState(false);
  const [usuarioPrivilegiosId, setUsuarioPrivilegiosId] = useState<string | null>(null);
  const [auditoriaGlobal, setAuditoriaGlobal] = useState<any[] | null>(null);
  const [mensajeExito, setMensajeExito] = useState<string | null>(null);

  const {
    usuarios,
    totalUsuarios,
    busqueda,
    setBusqueda,
    areaId,
    setAreaId,
    rolId,
    setRolId,
    estado,
    setEstado,
    roles,
    areas,
    isLoadingRoles,
    isLoadingAreas,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useUsuariosAdmin();

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <AdminPageHeader
        title={esAdmin ? "Directorio y Gestión de Usuarios" : "Directorio de Usuarios (Solo Lectura)"}
        description={
          esAdmin
            ? "Gestión de cuentas institucionales, registro de nuevos colaboradores y asignación de roles."
            : "Consulta oficial del directorio institucional de cuentas, unidades orgánicas, cargos y roles."
        }
      />

      <section className="mx-auto max-w-7xl px-6 py-8">
        <div className="mb-6 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="text-sm text-slate-600">
              Directorio institucional de {totalUsuarios} cuentas registradas.
              Búsqueda en tiempo real y filtro por estado operativo.
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {esAdmin
                ? "Como Administrador puede dar de alta nuevos usuarios institucionales asignándoles rol y área correspondiente."
                : "La creación y modificación de usuarios institucionales se gestiona exclusivamente a través de los procedimientos administrativos y control de personal."}
            </p>
          </div>
          <div className="flex items-center gap-3">
            {isFetching && !isLoading && (
              <span
                role="status"
                aria-live="polite"
                className="rounded-lg bg-blue-50 px-4 py-2 text-xs font-semibold text-blue-700"
              >
                Consultando directorio institucional...
              </span>
            )}
            {esSuperAdmin && (
              <button
                type="button"
                onClick={() => {
                  void listarAuditoriaGlobalPrivilegios(50)
                    .then((res) => setAuditoriaGlobal(res.registros ?? []))
                    .catch(() => setAuditoriaGlobal([]));
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 shadow-xs hover:bg-slate-50"
              >
                <History className="h-4 w-4" />
                Auditoría de Privilegios
              </button>
            )}
            {esAdmin && (
              <button
                type="button"
                onClick={() => setModalNuevoAbierto(true)}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-800 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
              >
                <UserPlus className="h-4 w-4" />
                + Nuevo usuario
              </button>
            )}
          </div>
        </div>

        {mensajeExito && (
          <div
            role="status"
            className="mb-5 flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 shadow-sm"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
              <span>{mensajeExito}</span>
            </div>
            <button
              type="button"
              onClick={() => setMensajeExito(null)}
              className="text-xs font-semibold text-emerald-700 hover:text-emerald-900"
            >
              Cerrar
            </button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            aria-live="assertive"
            className="mb-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          >
            No fue posible consultar el directorio institucional. Intente nuevamente.
          </div>
        )}

        <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-5">
            <div>
              <label htmlFor="busqueda" className="mb-2 block text-sm font-semibold">
                Buscar usuario
              </label>
              <input
                id="busqueda"
                value={busqueda}
                onChange={(event) => setBusqueda(event.target.value)}
                placeholder="Nombre, DNI, correo o área"
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <label htmlFor="area" className="mb-2 block text-sm font-semibold">
                Unidad orgánica
              </label>
              <select
                id="area"
                value={areaId ?? ""}
                onChange={(event) => setAreaId(event.target.value || undefined)}
                disabled={areas.length === 0 || isLoadingAreas}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
              >
                <option value="">Todas</option>
                {areas.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.sigla ? `${item.sigla} - ${item.nombre}` : item.nombre}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="sede" className="mb-2 block text-sm font-semibold text-slate-500">
                Sede (No disponible)
              </label>
              <select
                id="sede"
                value=""
                disabled
                title="Catálogo de sedes no implementado en el esquema relacional canónico."
                className="w-full rounded-lg border border-slate-200 bg-slate-100 px-3 py-2.5 text-sm text-slate-500 cursor-not-allowed"
              >
                <option value="">No disponible</option>
              </select>
            </div>

            <div>
              <label htmlFor="rol" className="mb-2 block text-sm font-semibold">
                Rol asignado
              </label>
              <select
                id="rol"
                value={rolId ?? ""}
                onChange={(event) => setRolId(event.target.value || undefined)}
                disabled={roles.length === 0 || isLoadingRoles}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
              >
                <option value="">Todos</option>
                {roles.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.nombre || item.codigo}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="estado" className="mb-2 block text-sm font-semibold">
                Estado
              </label>
              <select
                id="estado"
                value={estado}
                onChange={(event) =>
                  setEstado(event.target.value as EstadoUsuario | "Todos")
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              >
                <option value="Todos">Todos</option>
                <option value="Activo">Activo</option>
                <option value="Inactivo">Inactivo</option>
                <option value="Bloqueado">Bloqueado</option>
              </select>
            </div>
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 px-6 py-4">
            <h3 className="font-bold">Usuarios registrados</h3>
            <p className="mt-1 text-xs text-slate-500">
              {usuarios.length} resultado
              {usuarios.length === 1 ? "" : "s"}
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px] text-left">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-6 py-3">Usuario</th>
                  <th className="px-6 py-3">DNI</th>
                  <th className="px-6 py-3">Área / Vínculo</th>
                  <th className="px-6 py-3">Cargo</th>
                  <th className="px-6 py-3">Rol / Habilitación</th>
                  <th className="px-6 py-3">Estado</th>
                  <th className="px-6 py-3">Último acceso</th>
                  {(esAdmin || esSoloAuditor) && <th className="px-6 py-3 text-right">Privilegios y RBAC</th>}
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100" aria-busy={isLoading}>
                {isLoading && (
                  <tr>
                    <td colSpan={esAdmin || esSoloAuditor ? 8 : 7} className="px-6 py-10 text-center">
                      <span className="sr-only">
                        Cargando directorio institucional de usuarios...
                      </span>
                      <div className="mx-auto w-full max-w-md space-y-2" aria-hidden="true">
                        {[0, 1, 2].map((fila) => (
                          <div
                            key={fila}
                            className="h-10 animate-pulse rounded-lg bg-slate-200"
                          />
                        ))}
                      </div>
                    </td>
                  </tr>
                )}

                {!isLoading && usuarios.length === 0 && (
                  <tr>
                    <td colSpan={esAdmin || esSoloAuditor ? 8 : 7} className="px-6 py-10 text-center">
                      <div className="rounded-lg bg-blue-50 px-6 py-8 text-blue-600">
                        <p className="font-semibold">
                          No se registran usuarios institucionales
                        </p>
                        <p className="mt-1 text-sm">
                          Ajuste los filtros o consulte nuevamente para obtener
                          resultados.
                        </p>
                      </div>
                    </td>
                  </tr>
                )}

                {!isLoading &&
                  usuarios.map((usuario) => (
                    <tr key={usuario.id} className="hover:bg-slate-50">
                      <td className="px-6 py-4">
                        <p className="text-sm font-semibold">{usuario.nombre}</p>
                        <p className="text-xs text-slate-500">{usuario.correo}</p>
                      </td>
                      <td className="px-6 py-4 text-sm">{usuario.dni}</td>
                      <td className="px-6 py-4">
                        <p className="text-sm font-medium">{usuario.area || "—"}</p>
                        <p className="text-xs text-slate-500">
                          {usuario.vinculoPrincipal || usuario.condicionActor || usuario.sede || "—"}
                        </p>
                      </td>
                      <td className="px-6 py-4 text-sm text-slate-600">
                        {usuario.cargo || "—"}
                      </td>
                      <td className="px-6 py-4 text-sm">
                        <p className="font-medium">{usuario.rol || "Sin rol institucional"}</p>
                        {usuario.habilitacionEstado && (
                          <span className="text-[11px] text-slate-500">
                            Habilitación: {usuario.habilitacionEstado}
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        <span
                          className={`rounded-full px-2.5 py-1 text-xs font-semibold ${estiloEstado(
                            usuario.estado,
                          )}`}
                        >
                          {usuario.estado}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-sm text-slate-600">
                        {usuario.ultimoAcceso}
                      </td>
                      {(esAdmin || esSoloAuditor) && (
                        <td className="px-6 py-4 text-right">
                          <button
                            type="button"
                            onClick={() => setUsuarioPrivilegiosId(usuario.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                          >
                            <Shield className="h-3.5 w-3.5" />
                            {esSoloAuditor ? "Consultar RBAC" : "Privilegios y Cargo"}
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>
      </section>

      {esAdmin && (
        <NuevoUsuarioModal
          isOpen={modalNuevoAbierto}
          onClose={() => setModalNuevoAbierto(false)}
          roles={roles}
          areas={areas}
          rolSolicitante={usuarioActual?.rol}
          onSuccess={(nombre: string) => {
            setMensajeExito(`Usuario institucional ${nombre} registrado exitosamente.`);
            void refetch();
          }}
        />
      )}

      {(esAdmin || esSoloAuditor) && (
        <UsuarioPrivilegiosModal
          usuarioId={usuarioPrivilegiosId}
          onClose={() => setUsuarioPrivilegiosId(null)}
          onUpdated={() => void refetch()}
          roles={roles}
          areas={areas}
          rolSolicitante={usuarioActual?.rol}
          usuarioActorId={usuarioActual?.id}
          soloLectura={esSoloAuditor}
        />
      )}

      {auditoriaGlobal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-3xl rounded-2xl bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-lg font-bold text-slate-900">
                Auditoría Global de Privilegios y Habilitaciones (SUPERADMINISTRADOR)
              </h2>
              <button
                type="button"
                onClick={() => setAuditoriaGlobal(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 text-xs">
              {auditoriaGlobal.length === 0 ? (
                <p className="py-6 text-center text-slate-500">No hay eventos registrados aún.</p>
              ) : (
                auditoriaGlobal.map((ev: any) => (
                  <div key={ev.auditoriaId} className="py-2.5 space-y-0.5">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900">
                        {ev.accion} — {ev.usuarioAfectadoNombre} ({ev.usuarioAfectadoDocumento})
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {new Date(ev.creadoEn).toLocaleString("es-PE")}
                      </span>
                    </div>
                    <p className="text-slate-700">{ev.motivo}</p>
                    <p className="text-[11px] text-slate-500">
                      Actor: {ev.actorNombre} · {ev.estadoAnterior || "—"} → {ev.estadoNuevo || "—"}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
