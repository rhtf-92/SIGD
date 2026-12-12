// Guardia de rutas protegidas del SIGD (ENT-M05-01 / doc 03 RBAC)
// Si el token JWT expiró o el rol/capacidad no posee el permiso, redirige a / o a /acceso-denegado.
import { useEffect, type JSX, type ReactNode } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";

import type { ClavePermiso, CapacidadOperativaId, RolCanonicoId } from "../types/rbacRoles";
import { useAuthStore } from "../stores/authStore";
import { esCasillaHabilitadaUsuario, esContextoPersonalUsuario, puedeAccederMisExpedientesUsuario } from "../utils/portales";

interface ProtectedRouteProps {
  children?: ReactNode;
  requiredRoles?: readonly RolCanonicoId[];
  requiredCapacidades?: readonly CapacidadOperativaId[];
  requiredPermissions?: readonly string[];
  requiredModule?: string;
  requiredAction?: ClavePermiso;
  allowPersonalPortal?: boolean;
  allowWhenPersonalContext?: boolean;
  allowCasillaPortal?: boolean;
  redirectTo?: string;
}

const ROLES_CANONICOS_CONOCIDOS = new Set<string>([
  "ADMINISTRADOR",
  "SUPER_ADMIN",
  "DIRECTOR",
  "JEFE_UNIDAD_ACADEMICA",
  "COORDINADOR_AREA",
  "SECRETARIO",
  "MESA_PARTES",
  "DOCENTE",
  "TESORERO",
  "ESTUDIANTE",
  "CIUDADANO",
  "PERSONAL",
]);

export function tienePermisoAlmacenado(
  modulo: string,
  accion: string,
): boolean {
  const { isAuthenticated, sesionVerificada, usuario } = useAuthStore.getState();
  if (!isAuthenticated || !sesionVerificada || !usuario || usuario.contextoRevocado) {
    return false;
  }

  const facultades = usuario.permisos;
  if (!Array.isArray(facultades)) return false;

  const codigo =
    modulo.toLowerCase() === "administración"
      ? "ADMIN_USUARIOS"
      : modulo.toLowerCase() === "reportes" && accion === "ver"
        ? "REPORTE_LEER"
        : modulo.toLowerCase() === "expedientes" && accion === "ver"
          ? "EXPEDIENTE_LEER"
          : null;

  return (
    codigo !== null &&
    facultades.some((p) => p && p.codigo === codigo && p.ambito === "GLOBAL" && p.areaId === null)
  );
}

export default function ProtectedRoute({
  children,
  requiredRoles = [],
  requiredCapacidades = [],
  requiredPermissions = [],
  requiredModule,
  requiredAction = "ver",
  allowPersonalPortal = false,
  allowWhenPersonalContext = false,
  allowCasillaPortal = false,
  redirectTo = "/login",
}: ProtectedRouteProps): JSX.Element {
  const { accessToken, isAuthenticated, usuario, sesionVerificada, verificarSesion } = useAuthStore();
  const location = useLocation();

  useEffect(() => {
    if (accessToken && (!sesionVerificada || !usuario)) {
      void verificarSesion();
    }
  }, [accessToken, sesionVerificada, usuario, verificarSesion]);

  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      const estadoActual = useAuthStore.getState();
      if ((event.persisted || !estadoActual.accessToken) && (!estadoActual.accessToken || !estadoActual.isAuthenticated)) {
        window.location.replace("/");
      }
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => {
      window.removeEventListener("pageshow", handlePageShow);
    };
  }, []);

  if (!isAuthenticated || !accessToken) {
    return <Navigate to={redirectTo} replace state={{ from: location }} />;
  }

  if (!sesionVerificada || !usuario) {
    return (
      <div role="status" className="p-6 text-center text-sm text-slate-600">
        Verificando sesión institucional…
      </div>
    );
  }

  if (usuario.contextoRevocado || usuario.requiereSeleccionContexto) {
    return (
      <div role="status" className="mx-auto my-8 max-w-lg rounded-xl border border-amber-200 bg-amber-50 p-6 text-center text-sm text-amber-900">
        Seleccione un contexto de trabajo institucional vigente para acceder a este módulo.
      </div>
    );
  }

  if (allowCasillaPortal) {
    if (!esCasillaHabilitadaUsuario(usuario)) {
      return <Navigate to="/acceso-denegado" replace />;
    }
    return <>{children ?? <Outlet />}</>;
  }

  if (allowPersonalPortal) {
    if (!puedeAccederMisExpedientesUsuario(usuario)) {
      return <Navigate to="/acceso-denegado" replace />;
    }
    return <>{children ?? <Outlet />}</>;
  }

  if (allowWhenPersonalContext && esContextoPersonalUsuario(usuario)) {
    return <>{children ?? <Outlet />}</>;
  }

  // 1. Roles institucionales activos verificados desde /api/v1/auth/me (nunca desde localStorage)
  let roles: string[] = Array.isArray(usuario.roles)
    ? usuario.roles.filter((r): r is string => typeof r === "string" && r !== "GESTOR_APOYO_AREA")
    : usuario.rol && usuario.rol !== "GESTOR_APOYO_AREA"
      ? [usuario.rol]
      : [];

  // Si el contexto activo es explícitamente de tipo CAPACIDAD, no posee roles institucionales activos
  if (usuario.contextoActivo?.tipo === "CAPACIDAD") {
    roles = [];
  }

  // 2. Capacidades operativas delegadas activas verificadas
  const capacidades: string[] = [];
  if (usuario.capacidadActiva && !capacidades.includes(usuario.capacidadActiva)) {
    capacidades.push(usuario.capacidadActiva);
  }
  if (usuario.contextoActivo?.tipo === "CAPACIDAD" && usuario.contextoActivo.codigo) {
    if (!capacidades.includes(usuario.contextoActivo.codigo)) {
      capacidades.push(usuario.contextoActivo.codigo);
    }
  }
  if (Array.isArray(usuario.capacidades)) {
    for (const c of usuario.capacidades) {
      if (typeof c === "string" && !capacidades.includes(c)) {
        capacidades.push(c);
      }
    }
  }

  // 3. Verificación de autorización (roles canónicos, capacidades delegadas y roles personalizados por permisos BD)
  const tieneRestriccionRoles = requiredRoles.length > 0;
  const tieneRestriccionCapacidades = requiredCapacidades.length > 0;
  const tieneRestriccionPermisos = requiredPermissions.length > 0;
  const tieneRolPersonalizado = roles.some((r) => !ROLES_CANONICOS_CONOCIDOS.has(r));
  const permisosUsuario = Array.isArray(usuario.permisos) ? usuario.permisos : [];
  const cumplePermisoPersonalizado =
    tieneRestriccionPermisos &&
    !esContextoPersonalUsuario(usuario) &&
    (tieneRolPersonalizado || (!tieneRestriccionRoles && !tieneRestriccionCapacidades)) &&
    requiredPermissions.some((reqPerm) =>
      permisosUsuario.some((p) => p && p.codigo === reqPerm),
    );

  if (tieneRestriccionRoles || tieneRestriccionCapacidades || tieneRestriccionPermisos) {
    const cumpleRol = tieneRestriccionRoles && requiredRoles.some((requerido) => roles.includes(requerido));
    const cumpleCapacidad =
      tieneRestriccionCapacidades && requiredCapacidades.some((reqCap) => capacidades.includes(reqCap));

    if (!cumpleRol && !cumpleCapacidad && !cumplePermisoPersonalizado) {
      return <Navigate to="/acceso-denegado" replace />;
    }
  }

  // 4. Módulo y acción adicional
  if (requiredModule && !tienePermisoAlmacenado(requiredModule, requiredAction)) {
    return <Navigate to="/acceso-denegado" replace />;
  }

  return <>{children ?? <Outlet />}</>;
}
