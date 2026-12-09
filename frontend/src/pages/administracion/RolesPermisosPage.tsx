import { useCallback, useEffect, useState } from "react";
import { Building2, CalendarClock, GitCompare, KeyRound, Shield } from "lucide-react";
import AdminPageHeader from "../../components/administracion/AdminPageHeader";
import OrganigramaInstitucionalPanel from "../../components/administracion/rbac/OrganigramaInstitucionalPanel";
import PerfilesOperativosPanel from "../../components/administracion/rbac/PerfilesOperativosPanel";
import ArbolPermisosPanel from "../../components/administracion/rbac/ArbolPermisosPanel";
import EncargaturasYAutorizacionPanel from "../../components/administracion/rbac/EncargaturasYAutorizacionPanel";
import {
  listarAuditoriaRbac,
  listarCargosOrganizacion,
  listarCatalogoPermisos,
  listarOrganigramaDetallado,
  listarPerfilesDetalle,
  listarResponsabilidadesTemporalesOrg,
  type AuditoriaRbacEventoItem,
  type CargoInstitucionalItem,
  type PerfilOperativoItem,
  type PermisoCatalogoItem,
  type ResponsabilidadTemporalItem,
  type UnidadOrganicaDetalleItem,
} from "../../services/rbacAdminService";
import { listarUsuarios } from "../../services/adminUsuariosService";
import { useAuthStore } from "../../stores/authStore";
import type { Usuario } from "../../types/usuarioAdmin";

type PestanaRbac = "arbol" | "perfiles" | "permisos" | "encargaturas" | "auditoria";

export default function RolesPermisosPage() {
  const usuarioActual = useAuthStore((s) => s.usuario);
  const perfilesUsuario = usuarioActual?.perfiles ?? [];
  const permisosUsuario = usuarioActual?.permisos ?? [];

  const esSoloAuditor =
    perfilesUsuario.includes("AUDITOR_INSTITUCIONAL") &&
    !perfilesUsuario.includes("ADMINISTRADOR_SIGD") &&
    !permisosUsuario.includes("PERFILES_GESTIONAR");

  const puedeEditar =
    !esSoloAuditor &&
    (["ADMINISTRADOR", "SUPERADMINISTRADOR"].includes(usuarioActual?.rol ?? "") ||
      perfilesUsuario.includes("ADMINISTRADOR_SIGD") ||
      permisosUsuario.includes("PERFILES_GESTIONAR") ||
      permisosUsuario.includes("ROLES_GESTIONAR"));

  const puedeComparar =
    puedeEditar ||
    esSoloAuditor ||
    permisosUsuario.includes("PERMISO_COMPARAR_VER");

  const [pestana, setPestana] = useState<PestanaRbac>("arbol");
  const [perfilFiltroArbolId, setPerfilFiltroArbolId] = useState<string>("");
  const [unidades, setUnidades] = useState<UnidadOrganicaDetalleItem[]>([]);
  const [perfiles, setPerfiles] = useState<PerfilOperativoItem[]>([]);
  const [permisosCatalogo, setPermisosCatalogo] = useState<PermisoCatalogoItem[]>([]);
  const [cargos, setCargos] = useState<CargoInstitucionalItem[]>([]);
  const [responsabilidades, setResponsabilidades] = useState<ResponsabilidadTemporalItem[]>([]);
  const [usuarios, setUsuarios] = useState<Usuario[]>([]);
  const [auditoria, setAuditoria] = useState<AuditoriaRbacEventoItem[]>([]);

  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const cargarDatos = useCallback(async (signal?: AbortSignal) => {
    setCargando(true);
    setError(null);
    try {
      const [uRes, pfRes, pmRes, cgRes, rtRes, usrRes, audRes] = await Promise.all([
        listarOrganigramaDetallado(signal),
        listarPerfilesDetalle(signal),
        listarCatalogoPermisos(signal),
        listarCargosOrganizacion(signal).catch(() => []),
        listarResponsabilidadesTemporalesOrg({}, signal).catch(() => []),
        listarUsuarios({ busqueda: "", estado: "Todos" }, signal).catch(() => []),
        listarAuditoriaRbac(60, signal).catch(() => []),
      ]);
      setUnidades(uRes);
      setPerfiles(pfRes);
      setPermisosCatalogo(pmRes);
      setCargos(cgRes);
      setResponsabilidades(rtRes);
      setUsuarios(usrRes);
      setAuditoria(audRes);
    } catch (cause: unknown) {
      if (!signal?.aborted) {
        setError(cause instanceof Error ? cause.message : "No se pudo cargar la consola RBAC.");
      }
    } finally {
      if (!signal?.aborted) setCargando(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void cargarDatos(controller.signal);
    return () => controller.abort();
  }, [cargarDatos]);

  const refrescarTodo = async () => {
    await cargarDatos();
  };

  const refrescarAuditoria = async () => {
    const lista = await listarAuditoriaRbac(60).catch(() => []);
    setAuditoria(lista);
  };

  const tabs: Array<{ id: PestanaRbac; label: string; icon: React.ReactNode }> = [
    { id: "arbol", label: `Árbol de Unidades (${unidades.length})`, icon: <Building2 className="h-4 w-4" /> },
    { id: "perfiles", label: `Perfiles Operativos (${perfiles.length})`, icon: <Shield className="h-4 w-4" /> },
    { id: "permisos", label: `Árbol de Permisos (${permisosCatalogo.length})`, icon: <KeyRound className="h-4 w-4" /> },
    { id: "encargaturas", label: `Encargaturas (${responsabilidades.length})`, icon: <CalendarClock className="h-4 w-4" /> },
    { id: "auditoria", label: "Auditoría y Comparador", icon: <GitCompare className="h-4 w-4" /> },
  ];

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <AdminPageHeader
        title="Administrador Visual de Áreas, Roles y Permisos"
        description={
          esSoloAuditor
            ? "Modo inspección de solo lectura: organigrama institucional, perfiles, permisos efectivos, comparador y auditoría."
            : "Gobierno centralizado de unidades orgánicas, perfiles operativos, permisos granulares, encargaturas temporales y registro histórico inmutable."
        }
      />

      <section className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        {/* Navegación por pestañas responsiva */}
        <nav aria-label="Secciones de gobierno RBAC" className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-2 shadow-xs">
          {tabs.map((t) => {
            const activa = pestana === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setPestana(t.id)}
                aria-current={activa ? "page" : undefined}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition sm:text-sm ${
                  activa
                    ? "bg-blue-700 text-white shadow-xs"
                    : "text-slate-700 hover:bg-slate-100"
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            );
          })}
        </nav>

        {error && (
          <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            {error}
          </div>
        )}

        {pestana === "arbol" && (
          <OrganigramaInstitucionalPanel unidades={unidades} cargando={cargando} />
        )}

        {pestana === "perfiles" && (
          <PerfilesOperativosPanel
            perfiles={perfiles}
            permisosCatalogo={permisosCatalogo}
            puedeEditar={puedeEditar}
            onRefrescar={refrescarTodo}
          />
        )}

        {pestana === "permisos" && (
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900">Árbol Maestro de Permisos por Categoría</h2>
                <p className="text-xs text-slate-500">
                  Visualice los 42 permisos existentes y contraste los permisos habilitados, incompatibles o restringidos según perfil.
                </p>
              </div>
              <select
                aria-label="Filtrar permisos por perfil operativo"
                value={perfilFiltroArbolId}
                onChange={(e) => setPerfilFiltroArbolId(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
              >
                <option value="">Vista general del catálogo (42 permisos)</option>
                {perfiles.map((p) => (
                  <option key={p.perfilId} value={String(p.perfilId)}>
                    {p.nombre} ({p.codigo})
                  </option>
                ))}
              </select>
            </div>
            {(() => {
              const pfSel = perfiles.find((p) => String(p.perfilId) === perfilFiltroArbolId) ?? null;
              return (
                <ArbolPermisosPanel
                  permisosCatalogo={permisosCatalogo}
                  permisosSeleccionados={
                    pfSel
                      ? pfSel.permisos
                      : permisosCatalogo.filter((p) => !p.esHeredadoCompatibilidad && !p.esPrivilegioCritico).map((p) => p.codigo)
                  }
                  soloLectura={true}
                  esAdministracionTecnica={pfSel?.esAdministracionTecnica ?? false}
                  esPerfilSoloLectura={pfSel?.soloLectura ?? false}
                  esPerfilSistema={pfSel?.esSistema ?? false}
                />
              );
            })()}
          </div>
        )}

        {(pestana === "encargaturas" || pestana === "auditoria") && (
          <EncargaturasYAutorizacionPanel
            modo={pestana}
            unidades={unidades}
            cargos={cargos}
            usuarios={usuarios}
            responsabilidades={responsabilidades}
            auditoria={auditoria}
            puedeEditar={puedeEditar}
            puedeComparar={puedeComparar}
            onRefrescarEncargaturas={refrescarTodo}
            onRefrescarAuditoria={refrescarAuditoria}
          />
        )}
      </section>
    </main>
  );
}
