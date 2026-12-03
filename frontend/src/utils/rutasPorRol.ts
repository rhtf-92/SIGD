import type { RolCanonicoId } from "../services/authService";

export const RUTA_INICIAL_POR_ROL: Record<RolCanonicoId, string> = {
  SUPER_ADMIN: "/administracion",
  DIRECTOR: "/flujo-validez-legal",
  DOCENTE: "/expedientes",
  MESA_PARTES: "/tramite/ventanilla-presencial",
  ESTUDIANTE: "/casilla",
};

const ALIAS_ROL: Record<string, RolCanonicoId> = {
  ADMINISTRADOR: "SUPER_ADMIN",
  SECRETARIO: "DOCENTE",
  ESPECIALISTA: "DOCENTE",
  CIUDADANO: "ESTUDIANTE",
};

function esRolCanonico(rol: string): rol is RolCanonicoId {
  return Object.hasOwn(RUTA_INICIAL_POR_ROL, rol);
}

export function obtenerRutaInicialPorRol(rol: string | null | undefined): string {
  const limpio = rol?.trim().toUpperCase();
  if (limpio && esRolCanonico(limpio)) {
    return RUTA_INICIAL_POR_ROL[limpio];
  }
  if (limpio && ALIAS_ROL[limpio]) {
    return RUTA_INICIAL_POR_ROL[ALIAS_ROL[limpio]];
  }
  return "/acceso-denegado";
}

export function obtenerRutaSolicitada(estado: unknown, busqueda: string): string | null {
  const desdeEstado = (estado as { from?: unknown } | null)?.from;
  const desdeQuery = new URLSearchParams(busqueda).get("from");
  const candidato =
    typeof desdeEstado === "string"
      ? desdeEstado
      : desdeEstado && typeof desdeEstado === "object"
        ? (() => {
            const { pathname, search, hash } = desdeEstado as {
              pathname?: unknown;
              search?: unknown;
              hash?: unknown;
            };
            return typeof pathname === "string"
              ? `${pathname}${typeof search === "string" ? search : ""}${typeof hash === "string" ? hash : ""}`
              : null;
          })()
        : desdeQuery;

  return candidato && candidato.startsWith("/") && !candidato.startsWith("//")
    ? candidato
    : null;
}
