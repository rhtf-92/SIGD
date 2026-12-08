// Tipos del Directorio Institucional de Usuarios (ENT-M05-02)
// Alineado al documento SIGD-DOC-ADMIN-SEGURIDAD-AUDITORIA-05 y al contrato PostgreSQL de OrganiCore

export type EstadoUsuario = "Activo" | "Inactivo" | "Bloqueado";

export interface Usuario {
  id: string;
  nombre: string;
  dni: string;
  correo: string;
  sede: string;
  area: string;
  cargo: string;
  rol: string;
  estado: EstadoUsuario;
  ultimoAcceso: string;
  condicionActor?: "EXTERNO" | "INTERNO";
  estadoCuenta?: string;
  vinculoPrincipal?: string;
  habilitacionEstado?: string;
}

export interface PersonaIdentidadExistente {
  encontrada: boolean;
  persona: {
    idPersona: string;
    tipo: string;
    numeroDocumento: string;
    nombres: string | null;
    apellidos: string | null;
    nombreCompleto: string | null;
    correo: string | null;
    telefono: string | null;
  } | null;
  cuenta: {
    idUsuario: string;
    usuario: string;
    correo: string;
    activo: boolean;
    condicionActor: "EXTERNO" | "INTERNO";
    estadoCuenta: string;
    tokenVersion: number;
  } | null;
  vinculos: Array<{
    idVinculo: string;
    codigo: string;
    nombre: string;
    categoriaActor: string;
    estado: string;
    verificado: boolean;
    fuenteVerificacion: string | null;
    vigenteDesde: string | null;
    vigenteHasta: string | null;
  }>;
  habilitaciones: Array<{
    habilitacionId: string;
    rolCodigo: string;
    rolNombre: string;
    areaId: string | null;
    areaNombre: string | null;
    estado: string;
    fechaInicio: string;
    fechaFin: string | null;
    motivo: string;
  }>;
}

export interface FichaPrivilegiosUsuario {
  cuenta: {
    idUsuario: string;
    idPersona: string;
    usuario: string;
    correo: string;
    nombreCompleto: string;
    numeroDocumento: string;
    tipoPersona: string;
    activo: boolean;
    condicionActor: "EXTERNO" | "INTERNO";
    estadoCuenta: string;
    motivoSuspension: string | null;
    suspendidaEn: string | null;
    tokenVersion: number;
  };
  vinculos: Array<{
    idVinculo: string;
    codigo: string;
    nombre: string;
    categoriaActor: string;
    estado: string;
    verificado: boolean;
    fuenteVerificacion: string | null;
    verificadoEn: string | null;
    vigenteDesde: string | null;
    vigenteHasta: string | null;
  }>;
  habilitaciones: Array<{
    habilitacionId: string;
    rolId: string;
    rolCodigo: string;
    rolNombre: string;
    areaId: string | null;
    areaNombre: string | null;
    facultades: string[];
    ambitoDelegado: Record<string, unknown>;
    estado: "ACTIVA" | "SUSPENDIDA" | "REVOCADA" | "VENCIDA";
    fechaInicio: string;
    fechaFin: string | null;
    motivo: string;
    motivoCambioEstado: string | null;
    otorgadoPorNombre: string | null;
    creadoEn: string;
  }>;
  permisosEfectivos: string[];
  tieneCapacidadInstitucionalActiva: boolean;
  auditoria: Array<{
    auditoriaId: string;
    accion: string;
    estadoAnterior: string | null;
    estadoNuevo: string | null;
    motivo: string;
    actorNombre: string;
    detalles: Record<string, unknown>;
    creadoEn: string;
  }>;
}

// Contratos de integración REST /api/v1/admin/usuarios
export interface UpdateUsuarioDTO {
  area: string;
  sede: string;
  cargo: string;
  rol: string;
}

export interface UpdateEstadoDTO {
  estado: EstadoUsuario;
}

export type UsuarioDetailDTO = Usuario;

// Filtros de servidor: búsqueda por texto, unidad orgánica (areaId), rol (rolId) y estado.
export interface FiltrosUsuarios {
  busqueda: string;
  areaId?: string;
  rolId?: string;
  estado: EstadoUsuario | "Todos";
}

export const FILTROS_USUARIOS_INICIALES: FiltrosUsuarios = {
  busqueda: "",
  areaId: undefined,
  rolId: undefined,
  estado: "Todos",
};

export const DEBOUNCE_BUSQUEDA_MS = 300;
