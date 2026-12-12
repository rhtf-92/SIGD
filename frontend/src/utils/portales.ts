import type { ContextoUsuario, UsuarioPerfil } from "../stores/authStore";
import { esRutaPublica } from "./rutasPublicas";

export type PortalSIGD = "PORTAL_EXTERNO" | "PORTAL_PERSONAL" | "PORTAL_ADMINISTRATIVO";

export const ROLES_BANDEJA_ADMINISTRATIVA = new Set([
  "DIRECTOR",
  "JEFE_UNIDAD_ACADEMICA",
  "COORDINADOR_AREA",
  "SECRETARIO",
  "MESA_PARTES",
  "GESTOR_APOYO_AREA",
  "RECEPTOR_AREA",
]);

export const ROLES_OPERATIVOS_NO_PERSONALES = new Set([
  "ADMINISTRADOR",
  "SUPER_ADMIN",
  "DIRECTOR",
  "JEFE_UNIDAD_ACADEMICA",
  "COORDINADOR_AREA",
  "SECRETARIO",
  "MESA_PARTES",
  "TESORERO",
  "CAJERO",
  "SUPERVISOR_TESORERIA",
  "APROBADOR_DEVOLUCIONES",
  "GESTOR_APOYO_AREA",
  "RECEPTOR_AREA",
]);

export function obtenerRolesActivosUsuario(usuario: UsuarioPerfil | null | undefined): string[] {
  if (!usuario) return [];
  if (usuario.contextoActivo?.tipo === "PERSONAL") return ["PERSONAL"];
  if (usuario.contextoActivo?.tipo === "CAPACIDAD") return [];
  if (Array.isArray(usuario.roles) && usuario.roles.length > 0) return usuario.roles;
  return usuario.rol ? [usuario.rol] : [];
}

export function esContextoPersonalUsuario(usuario: UsuarioPerfil | null | undefined): boolean {
  if (!usuario) return false;
  if (usuario.contextoActivo?.tipo === "PERSONAL") return true;
  return obtenerRolesActivosUsuario(usuario).includes("PERSONAL");
}

export function esAdministradorUsuario(usuario: UsuarioPerfil | null | undefined): boolean {
  if (!usuario || esContextoPersonalUsuario(usuario)) return false;
  const roles = obtenerRolesActivosUsuario(usuario);
  const tienePermisoAdmin = Array.isArray(usuario.permisos) && usuario.permisos.some(
    (p) => p && p.codigo === "ADMIN_USUARIOS" && p.ambito === "GLOBAL" && p.areaId === null,
  );
  return roles.includes("ADMINISTRADOR") || roles.includes("SUPER_ADMIN") || tienePermisoAdmin;
}

export function tieneCapacidadBandejaUsuario(usuario: UsuarioPerfil | null | undefined): boolean {
  if (!usuario || esContextoPersonalUsuario(usuario)) return false;
  return Boolean(
    usuario.capacidadActiva === "GESTOR_APOYO_AREA" ||
    usuario.contextoActivo?.codigo === "GESTOR_APOYO_AREA" ||
    (Array.isArray(usuario.capacidades) && usuario.capacidades.includes("GESTOR_APOYO_AREA")),
  );
}

export function tienePermisoUsuario(
  usuario: UsuarioPerfil | null | undefined,
  codigos: readonly string[],
  soloGlobal = false,
): boolean {
  if (!usuario || esContextoPersonalUsuario(usuario) || !Array.isArray(usuario.permisos)) return false;
  return usuario.permisos.some(
    (p) =>
      Boolean(p) &&
      codigos.includes(p.codigo) &&
      (!soloGlobal || (p.ambito === "GLOBAL" && p.areaId === null)),
  );
}

export function tieneAccesoTesoreriaUsuario(usuario: UsuarioPerfil | null | undefined): boolean {
  if (!usuario || esContextoPersonalUsuario(usuario)) return false;
  const roles = obtenerRolesActivosUsuario(usuario);
  if (roles.includes("TESORERO")) return true;
  if (roles.every((r) => r === "CIUDADANO" || r === "ESTUDIANTE" || r === "PERSONAL")) return false;
  return Array.isArray(usuario.permisos) && usuario.permisos.some((p) => p && p.codigo.startsWith("TESORERIA_"));
}

/**
 * Regla B3: Un docente sin asignación operativa administrativa no entra a bandejas administrativas;
 * accede únicamente a su bandeja de evaluaciones asignadas (/expedientes/mis-evaluaciones).
 */
export function puedeAccederBandejaAdministrativa(usuario: UsuarioPerfil | null | undefined): boolean {
  if (!usuario || esContextoPersonalUsuario(usuario) || esAdministradorUsuario(usuario)) return false;
  const roles = obtenerRolesActivosUsuario(usuario);
  if (roles.includes("DOCENTE") && !roles.some((r) => ROLES_BANDEJA_ADMINISTRATIVA.has(r)) && !tieneCapacidadBandejaUsuario(usuario)) {
    return false;
  }
  if (roles.length > 0 && roles.every((r) => r === "CIUDADANO" || r === "ESTUDIANTE" || r === "PERSONAL")) {
    return false;
  }
  const tienePermisoFirma = Array.isArray(usuario.permisos) && usuario.permisos.some(
    (p) => p && p.codigo === "FIRMA_FIRMAR" && p.ambito === "GLOBAL" && p.areaId === null,
  );
  const tienePermisoExpedienteOperativo =
    !roles.includes("TESORERO") &&
    tienePermisoUsuario(usuario, ["EXPEDIENTE_LEER", "EXPEDIENTE_DERIVAR", "EXPEDIENTE_RESOLVER"]);
  return (
    tienePermisoFirma ||
    tienePermisoExpedienteOperativo ||
    roles.some((r) => ROLES_BANDEJA_ADMINISTRATIVA.has(r)) ||
    tieneCapacidadBandejaUsuario(usuario)
  );
}

/**
 * Regla definitiva IMP-01A.4:
 * - La Casilla Electrónica institucional es exclusiva para miembros internos con vínculo
 *   institucional activo y verificado en backend (identidadInstitucional.casillaElegible === true).
 * - Los ciudadanos externos (con o sin cuenta) y el contexto PERSONAL por sí solo NO otorgan
 *   acceso a la Casilla Electrónica; utilizan Mis Expedientes y correo electrónico.
 */
export function esCasillaHabilitadaUsuario(usuario: UsuarioPerfil | null | undefined): boolean {
  if (!usuario) return false;
  if (esAdministradorUsuario(usuario) || puedeAccederBandejaAdministrativa(usuario)) return false;
  return usuario.identidadInstitucional?.casillaElegible === true;
}

export function puedeAccederMisExpedientesUsuario(usuario: UsuarioPerfil | null | undefined): boolean {
  if (!usuario) return false;
  if (usuario.contextoRevocado || usuario.requiereSeleccionContexto) return false;
  if (esContextoPersonalUsuario(usuario)) return true;
  if (esAdministradorUsuario(usuario)) return false;
  const roles = obtenerRolesActivosUsuario(usuario);
  if (roles.some((r) => ["CIUDADANO", "ESTUDIANTE", "DOCENTE", "EXTERNO_PORTAL", "PERSONAL"].includes(r))) {
    return true;
  }
  if (usuario.identidadInstitucional?.esquemaMigrado === true && (usuario.identidadInstitucional.vinculosActivos?.length ?? 0) > 0) {
    return !roles.some((r) => ROLES_OPERATIVOS_NO_PERSONALES.has(r));
  }
  return false;
}

export function resolverPortalUsuario(usuario: UsuarioPerfil | null | undefined): PortalSIGD {
  if (!usuario) return "PORTAL_EXTERNO";
  if (usuario.identidadInstitucional?.modeloActivado && usuario.identidadInstitucional?.tipoMembresia === "EXTERNO_PORTAL") {
    return "PORTAL_EXTERNO";
  }
  if (esContextoPersonalUsuario(usuario)) {
    return usuario.identidadInstitucional?.casillaElegible ||
      (usuario.identidadInstitucional?.vinculosActivos?.length ?? 0) > 0
      ? "PORTAL_PERSONAL"
      : "PORTAL_EXTERNO";
  }
  const roles: string[] = obtenerRolesActivosUsuario(usuario);
  const rolesExternosOPersonales = new Set(["CIUDADANO", "ESTUDIANTE", "PERSONAL"]);
  const esSoloExternoOPersonal =
    roles.length > 0 && roles.every((r) => rolesExternosOPersonales.has(r));
  const tienePermisoOperativoPersonalizado =
    !esSoloExternoOPersonal &&
    (tieneAccesoTesoreriaUsuario(usuario) || tienePermisoUsuario(usuario, ["REPORTE_LEER", "EXPEDIENTE_LEER", "EXPEDIENTE_DERIVAR", "EXPEDIENTE_RESOLVER", "FIRMA_FIRMAR"]));
  if (
    esAdministradorUsuario(usuario) ||
    puedeAccederBandejaAdministrativa(usuario) ||
    tienePermisoOperativoPersonalizado ||
    roles.some((r) => ROLES_OPERATIVOS_NO_PERSONALES.has(r))
  ) {
    return "PORTAL_ADMINISTRATIVO";
  }
  if (
    usuario.identidadInstitucional?.tipoMembresia === "INTERNO_VALIDADO" ||
    roles.includes("ESTUDIANTE") ||
    roles.includes("DOCENTE")
  ) {
    return "PORTAL_PERSONAL";
  }
  return "PORTAL_EXTERNO";
}

/**
 * Regla A1 (Dirección General):
 * Identifica si el usuario ejerce actualmente Dirección General (titular DIRECTOR o encargatura DG).
 * En tal caso opera exclusivamente en su contexto institucional y NO dispone de contexto PERSONAL.
 */
export function esDireccionGeneralActiva(usuario: UsuarioPerfil | null | undefined): boolean {
  if (!usuario) return false;
  if (usuario.contextoActivo?.codigo === "DIRECTOR") return true;
  if (usuario.contextosDisponibles?.some((c) => c.activo && c.codigo === "DIRECTOR")) return true;
  if (obtenerRolesActivosUsuario(usuario).includes("DIRECTOR")) return true;
  return false;
}

export function puedeUsarContextoPersonal(usuario: UsuarioPerfil | null | undefined): boolean {
  if (!usuario?.id) return false;
  if (esDireccionGeneralActiva(usuario)) return false;
  if (usuario.contextoPersonalDisponible === null) return false;
  const contextos = usuario.contextosDisponibles ?? [];
  const activo = usuario.contextoActivo;
  return Boolean(
    contextos.some((c) => !["CIUDADANO", "EXTERNO_PORTAL", "PERSONAL"].includes(c.codigo)) ||
      activo?.tipo === "PERSONAL",
  );
}

export function obtenerRutaInicioPorContexto(
  contexto: ContextoUsuario | null | undefined,
  usuario?: UsuarioPerfil | null,
): string {
  const codigo = contexto?.tipo === "PERSONAL" ? "PERSONAL" : (contexto?.codigo ?? "");
  switch (codigo) {
    case "PERSONAL":
      return "/mis-expedientes";
    case "ADMINISTRADOR":
    case "SUPER_ADMIN":
      return "/administracion";
    case "DIRECTOR":
    case "SECRETARIO":
    case "JEFE_UNIDAD_ACADEMICA":
    case "COORDINADOR_AREA":
    case "GESTOR_APOYO_AREA":
    case "RECEPTOR_AREA":
      return "/expedientes";
    case "DOCENTE":
      return "/expedientes/mis-evaluaciones";
    case "MESA_PARTES":
      return "/tramite/ventanilla-presencial";
    case "TESORERO":
    case "CAJERO":
    case "SUPERVISOR_TESORERIA":
    case "APROBADOR_DEVOLUCIONES":
      return "/tesoreria";
    case "CIUDADANO":
    case "ESTUDIANTE":
      return esCasillaHabilitadaUsuario(usuario) ? "/casilla" : "/mis-expedientes";
    default: {
      const permisos = contexto?.permisos ?? usuario?.permisos ?? [];
      if (permisos.some((p) => p && p.codigo === "ADMIN_USUARIOS" && p.ambito === "GLOBAL" && p.areaId === null)) {
        return "/administracion";
      }
      if (permisos.some((p) => p && (p.codigo === "EXPEDIENTE_REGISTRAR" || p.codigo === "EXPEDIENTE_RECEPCIONAR"))) {
        return "/tramite/ventanilla-presencial";
      }
      if (permisos.some((p) => p && (p.codigo === "EXPEDIENTE_LEER" || p.codigo === "EXPEDIENTE_DERIVAR" || p.codigo === "EXPEDIENTE_RESOLVER"))) {
        return "/expedientes";
      }
      if (permisos.some((p) => p && p.codigo.startsWith("TESORERIA_"))) {
        return "/tesoreria";
      }
      if (permisos.some((p) => p && p.codigo === "REPORTE_LEER" && p.ambito === "GLOBAL" && p.areaId === null)) {
        return "/reportes/dashboard";
      }
      if (permisos.some((p) => p && p.codigo === "FIRMA_FIRMAR")) {
        return "/flujo-validez-legal/firma";
      }
      return "/";
    }
  }
}

/**
 * Regla A2: Determina si la ruta actual sigue estando autorizada tras un cambio válido de contexto.
 * Evita redirecciones falsas a 403 al cambiar de contexto, manteniendo intacta la portada pública.
 */
export function esRutaPermitidaParaContexto(
  pathname: string,
  contexto: ContextoUsuario | null | undefined,
  usuario?: UsuarioPerfil | null,
): boolean {
  if (esRutaPublica(pathname)) return true;

  const codigo = contexto?.tipo === "PERSONAL" ? "PERSONAL" : (contexto?.codigo ?? "");
  if (!codigo) return false;
  const perms = contexto?.permisos ?? usuario?.permisos ?? [];
  const tienePerm = (codigos: readonly string[], soloGlobal = false) =>
    perms.some(
      (p) =>
        Boolean(p) &&
        codigos.includes(p.codigo) &&
        (!soloGlobal || (p.ambito === "GLOBAL" && p.areaId === null)),
    );

  if (codigo === "PERSONAL") {
    if (pathname === "/mis-expedientes" || pathname.startsWith("/mis-expedientes/")) return true;
    if (pathname === "/tesoreria" || pathname.startsWith("/tesoreria/")) return true;
    if (pathname === "/casilla" || pathname.startsWith("/casilla/")) {
      return esCasillaHabilitadaUsuario(usuario);
    }
    return false;
  }

  if (pathname === "/administracion" || pathname.startsWith("/administracion/")) {
    return codigo === "ADMINISTRADOR" || codigo === "SUPER_ADMIN" || tienePerm(["ADMIN_USUARIOS"], true);
  }
  if (pathname === "/flujo-validez-legal/firma") {
    return codigo === "DIRECTOR" || tienePerm(["FIRMA_FIRMAR"], true);
  }
  if (pathname === "/tramite/ventanilla-presencial" || pathname === "/ventanilla") {
    return puedeAccederRutaProtegida(usuario ?? null, {
      requiredRoles: ["MESA_PARTES"],
      requiredPermissions: ["EXPEDIENTE_REGISTRAR", "EXPEDIENTE_RECEPCIONAR"],
    });
  }
  if (pathname === "/expedientes/mis-evaluaciones") {
    return codigo === "DOCENTE";
  }
  if (pathname === "/expedientes" || pathname.startsWith("/expedientes/")) {
    return ROLES_BANDEJA_ADMINISTRATIVA.has(codigo) || tienePerm(["EXPEDIENTE_LEER", "EXPEDIENTE_DERIVAR", "EXPEDIENTE_RESOLVER"]);
  }
  if (pathname === "/tesoreria" || pathname.startsWith("/tesoreria/")) {
    return (
      ["TESORERO", "CAJERO", "SUPERVISOR_TESORERIA", "APROBADOR_DEVOLUCIONES", "DOCENTE", "CIUDADANO", "ESTUDIANTE"].includes(codigo) ||
      perms.some((p) => p && p.codigo.startsWith("TESORERIA_"))
    );
  }
  if (pathname === "/casilla" || pathname.startsWith("/casilla/")) {
    return esCasillaHabilitadaUsuario(usuario);
  }
  if (pathname === "/mis-expedientes" || pathname.startsWith("/mis-expedientes/")) {
    return ["CIUDADANO", "ESTUDIANTE", "DOCENTE", "EXTERNO_PORTAL"].includes(codigo);
  }
  if (pathname.startsWith("/flujos/") || pathname === "/flujo-validez-legal" || pathname === "/documentos/editor") {
    return (
      ["DIRECTOR", "JEFE_UNIDAD_ACADEMICA", "COORDINADOR_AREA", "SECRETARIO", "DOCENTE", "MESA_PARTES"].includes(codigo) ||
      tienePerm(["EXPEDIENTE_RESOLVER", "FIRMA_FIRMAR"])
    );
  }
  if (pathname === "/dashboard" || pathname.startsWith("/reportes")) {
    return ["DIRECTOR", "ADMINISTRADOR", "SUPER_ADMIN"].includes(codigo) || tienePerm(["REPORTE_LEER"], true);
  }

  return false;
}

const ROLES_CANONICOS_CONOCIDOS_GUARD = new Set<string>([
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

export interface ReglaAccesoRuta {
  requiredRoles?: readonly string[];
  requiredCapacidades?: readonly string[];
  requiredPermissions?: readonly string[];
  requiredModule?: "Administración" | "Reportes";
}

/**
 * Replica exactamente las reglas de autorización de `ProtectedRoute` para evitar
 * mostrar en el encabezado o portada enlaces que conducirían a HTTP 403.
 */
export function puedeAccederRutaProtegida(
  usuario: UsuarioPerfil | null | undefined,
  regla: ReglaAccesoRuta,
): boolean {
  if (!usuario || usuario.contextoRevocado || usuario.requiereSeleccionContexto) {
    return false;
  }
  const enContextoPersonal = esContextoPersonalUsuario(usuario);
  let roles: string[] = Array.isArray(usuario.roles)
    ? usuario.roles.filter((r): r is string => typeof r === "string" && r !== "GESTOR_APOYO_AREA")
    : usuario.rol && usuario.rol !== "GESTOR_APOYO_AREA"
      ? [usuario.rol]
      : [];
  if (usuario.contextoActivo?.tipo === "CAPACIDAD") {
    roles = [];
  }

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

  const requiredRoles = regla.requiredRoles ?? [];
  const requiredCapacidades = regla.requiredCapacidades ?? [];
  const requiredPermissions = regla.requiredPermissions ?? [];
  const permisosUsuario = Array.isArray(usuario.permisos) ? usuario.permisos : [];
  const tieneRolPersonalizado = roles.some((r) => !ROLES_CANONICOS_CONOCIDOS_GUARD.has(r));

  const cumplePermisoPersonalizado =
    requiredPermissions.length > 0 &&
    !enContextoPersonal &&
    (tieneRolPersonalizado || (requiredRoles.length === 0 && requiredCapacidades.length === 0)) &&
    requiredPermissions.some((reqPerm) =>
      permisosUsuario.some((p) => Boolean(p) && p.codigo === reqPerm),
    );

  if (requiredRoles.length > 0 || requiredCapacidades.length > 0 || requiredPermissions.length > 0) {
    const cumpleRol = requiredRoles.length > 0 && requiredRoles.some((reqRol) => roles.includes(reqRol));
    const cumpleCapacidad =
      requiredCapacidades.length > 0 && requiredCapacidades.some((reqCap) => capacidades.includes(reqCap));
    if (!cumpleRol && !cumpleCapacidad && !cumplePermisoPersonalizado) {
      return false;
    }
  }

  if (regla.requiredModule) {
    if (enContextoPersonal) return false;
    const codigoModulo =
      regla.requiredModule === "Administración"
        ? "ADMIN_USUARIOS"
        : regla.requiredModule === "Reportes"
          ? "REPORTE_LEER"
          : null;
    if (
      !codigoModulo ||
      !permisosUsuario.some((p) => Boolean(p) && p.codigo === codigoModulo && p.ambito === "GLOBAL" && p.areaId === null)
    ) {
      return false;
    }
  }

  return true;
}

export interface PermisosNavegacionUsuario {
  ventanilla: boolean;
  documentos: boolean;
  resoluciones: boolean;
  firmaDigital: boolean;
  expedientes: boolean;
  evaluacionesDocente: boolean;
  supervision: boolean;
  reportes: boolean;
  administracion: boolean;
  tesoreriaOperativa: boolean;
}

export function obtenerPermisosNavegacionUsuario(
  usuario: UsuarioPerfil | null | undefined,
): PermisosNavegacionUsuario {
  if (!usuario || esContextoPersonalUsuario(usuario)) {
    return {
      ventanilla: false,
      documentos: false,
      resoluciones: false,
      firmaDigital: false,
      expedientes: false,
      evaluacionesDocente: false,
      supervision: false,
      reportes: false,
      administracion: false,
      tesoreriaOperativa: false,
    };
  }
  return {
    ventanilla: puedeAccederRutaProtegida(usuario, {
      requiredRoles: ["MESA_PARTES"],
      requiredPermissions: ["EXPEDIENTE_REGISTRAR", "EXPEDIENTE_RECEPCIONAR"],
    }),
    documentos: puedeAccederRutaProtegida(usuario, {
      requiredRoles: [
        "ADMINISTRADOR",
        "SUPER_ADMIN",
        "SECRETARIO",
        "COORDINADOR_AREA",
        "JEFE_UNIDAD_ACADEMICA",
        "DIRECTOR",
        "MESA_PARTES",
      ],
      requiredPermissions: ["EXPEDIENTE_LEER", "EXPEDIENTE_RESOLVER", "FIRMA_FIRMAR", "ADMIN_SISTEMA"],
    }),
    resoluciones: puedeAccederRutaProtegida(usuario, {
      requiredRoles: ["SECRETARIO", "COORDINADOR_AREA", "JEFE_UNIDAD_ACADEMICA"],
      requiredPermissions: ["EXPEDIENTE_RESOLVER"],
    }),
    firmaDigital: puedeAccederRutaProtegida(usuario, {
      requiredRoles: ["DIRECTOR"],
      requiredPermissions: ["FIRMA_FIRMAR"],
    }),
    expedientes: puedeAccederRutaProtegida(usuario, {
      requiredRoles: ["DIRECTOR", "JEFE_UNIDAD_ACADEMICA", "COORDINADOR_AREA", "SECRETARIO", "MESA_PARTES"],
      requiredCapacidades: ["GESTOR_APOYO_AREA"],
      requiredPermissions: ["EXPEDIENTE_LEER", "EXPEDIENTE_DERIVAR", "EXPEDIENTE_RESOLVER"],
    }),
    evaluacionesDocente: puedeAccederRutaProtegida(usuario, {
      requiredRoles: ["DOCENTE"],
    }),
    supervision: puedeAccederRutaProtegida(usuario, {
      requiredRoles: ["COORDINADOR_AREA", "JEFE_UNIDAD_ACADEMICA", "DIRECTOR"],
    }),
    reportes: puedeAccederRutaProtegida(usuario, {
      requiredModule: "Reportes",
    }),
    administracion: puedeAccederRutaProtegida(usuario, {
      requiredModule: "Administración",
    }),
    tesoreriaOperativa: puedeAccederRutaProtegida(usuario, {
      requiredRoles: ["TESORERO"],
      requiredPermissions: [
        "TESORERIA_LEER",
        "TESORERIA_PAGO_REGISTRAR",
        "TESORERIA_PAGO_VERIFICAR",
        "TESORERIA_REPORTES",
        "TESORERIA_TARIFA_PROPONER",
        "TESORERIA_TARIFA_VALIDAR",
        "TESORERIA_DEVOLUCION_EVALUAR",
        "TESORERIA_DEVOLUCION_APROBAR",
        "TESORERIA_DEVOLUCION_EJECUTAR",
      ],
    }),
  };
}
