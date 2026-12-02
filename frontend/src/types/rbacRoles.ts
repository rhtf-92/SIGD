// Modelos RBAC de los 5 roles canónicos institucionales y la matriz de permisos (ENT-M05-03)
// Conforme a SIGD-DOC-ADMIN-SEGURIDAD-AUDITORIA-03

export type RolCanonicoId =
  | "ADMINISTRADOR"
  | "SUPER_ADMIN"
  | "DIRECTOR"
  | "SECRETARIO"
  | "ESPECIALISTA"
  | "DOCENTE"
  | "MESA_PARTES"
  | "CIUDADANO"
  | "ESTUDIANTE"
  | "TESORERO";

export interface Rol {
  id: string;
  nombre: string;
  descripcion: string;
  alcance: string;
  usuarios: number | null;
  vigente?: boolean;
  personalizado?: boolean;
}

export interface PermisoModulo {
  modulo: string;
  ver: boolean;
  gestionar?: boolean;
  crear: boolean;
  editar: boolean;
  derivar: boolean;
  archivar: boolean;
  eliminar: boolean;
  exportar: boolean;
  configurarRutas?: boolean;
  aprobarRutas?: boolean;
}

export type ClavePermiso = Exclude<keyof PermisoModulo, "modulo">;

export type MatrizPermisos = Record<string, PermisoModulo[]>;

export interface RoleRBACPayload {
  roleId: string;
  permissions: Record<string, PermisoModulo>;
}
