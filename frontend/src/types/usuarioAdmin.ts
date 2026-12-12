// Directorio institucional: las claves de cuenta y asignación son UUID.
export type EstadoUsuario = "Activo" | "Inactivo" | "Bloqueado";
export interface OpcionDirectorio { id: string; nombre: string; codigo?: string }
export interface TipoDocumentoDirectorio extends OpcionDirectorio { codigo: string }
export interface AsignacionUsuario { id: string; cargoId: string; areaId: string; cargo: string; area: string }
export interface RolUsuario {
  id: string;
  rolId: string;
  areaId: string | null;
  nombre: string;
  codigo?: string;
  ambito?: "GLOBAL" | "AREA";
  vigenteDesde?: string;
  vigenteHasta?: string | null;
  activo?: boolean;
}
export type TipoVinculoInstitucional =
  | "ESTUDIANTE"
  | "EGRESADO"
  | "TITULADO"
  | "DOCENTE_NOMBRADO"
  | "DOCENTE_CONTRATADO"
  | "ADMINISTRATIVO"
  | "DIRECTIVO"
  | "PRACTICANTE_INTERNO";
export type ModalidadPracticaInterna = "ACADEMICA" | "ADMINISTRATIVA";
export type EstadoVinculoInstitucional =
  | "PENDIENTE_VALIDACION"
  | "ACTIVO"
  | "SUSPENDIDO"
  | "CESADO"
  | "EGRESADO_HISTORICO";
export type TipoMembresiaInstitucion = "SIN_CLASIFICAR" | "EXTERNO_PORTAL" | "INTERNO_VALIDADO";
export type FuenteValidacionVinculo =
  | "SECRETARIA_ACADEMICA"
  | "RRHH_ADMINISTRACION"
  | "DIRECCION_GENERAL"
  | "NOMINA_INSTITUCIONAL"
  | "VERIFICACION_PRESENCIAL";
export interface VinculoInstitucional {
  vinculoId: string;
  idPersona: string;
  idUsuario?: string | null;
  institucionId: string;
  tipoVinculo: TipoVinculoInstitucional;
  estado: EstadoVinculoInstitucional;
  programaCodigo: string | null;
  codigoMatriculaOModular: string | null;
  fechaInicio: string;
  fechaFin: string | null;
  fechaCese: string | null;
  motivoCese: string | null;
  validadoPor: string | null;
  validadoEn: string | null;
  fuenteValidacion: FuenteValidacionVinculo | null;
  documentoSustento: string | null;
  evidenciaVerificada: boolean;
  evidenciaReferencia: string | null;
  evidenciaVerificadaPor: string | null;
  evidenciaVerificadaEn: string | null;
  modalidadPractica?: ModalidadPracticaInterna | null;
  areaReceptoraId?: string | null;
  supervisorId?: string | null;
  observaciones: string | null;
}
export interface IdentidadInstitucionalUsuario {
  esquemaMigrado: boolean;
  modeloActivado?: boolean;
  idPersona: string | null;
  idUsuario: string | null;
  tieneCuenta: boolean;
  institucionId: string;
  tipoMembresia: TipoMembresiaInstitucion;
  clasificadoEn: string | null;
  motivoClasificacion: string | null;
  vinculos: VinculoInstitucional[];
}
export interface VerificarEvidenciaDTO {
  evidenciaReferencia: string;
  observaciones?: string | null;
}
export interface RegistrarVinculoDTO {
  tipoVinculo: TipoVinculoInstitucional;
  programaCodigo?: string | null;
  codigoMatriculaOModular?: string | null;
  fechaInicio?: string;
  fechaFin?: string | null;
  modalidadPractica?: ModalidadPracticaInterna | null;
  areaReceptoraId?: string | null;
  supervisorId?: string | null;
  observaciones?: string | null;
}
export interface ValidarVinculoDTO {
  fuenteValidacion: FuenteValidacionVinculo;
  documentoSustento: string;
  observaciones?: string | null;
}
export interface CambiarEstadoVinculoDTO {
  estado: "SUSPENDIDO" | "CESADO" | "EGRESADO_HISTORICO";
  motivoCese: string;
  cerrarAsignacionesOperativasSiSinVinculoLaboral?: boolean;
}
export type AlcanceDirectorioUsuarios =
  | "TODOS"
  | "PERSONAL_INSTITUCIONAL"
  | "CIUDADANOS_EXTERNOS"
  | "CON_VINCULO_VALIDADO";
export interface Usuario {
  id: string; nombre: string; nombres: string; apellidos: string; tipoPersona: string;
  dni: string; correo: string; sede: string; area: string; cargo: string; rol: string;
  estado: EstadoUsuario; ultimoAcceso: string;
  asignaciones: AsignacionUsuario[]; roles: RolUsuario[]; username?: string;
  tipoMembresia?: TipoMembresiaInstitucion | null;
  vinculosActivos?: string[];
}
export interface UpdateUsuarioDTO {
  nombres?: string; apellidos?: string; correo?: string;
  cargoId?: string; areaId?: string; asignacionId?: string;
  rolId?: string; usuarioRolId?: string; estado?: "ACTIVO" | "INACTIVO";
}
export interface CrearUsuarioDTO {
  tipoDocumentoId: number; numeroDocumento: string; nombres: string; apellidoPaterno: string;
  apellidoMaterno?: string; telefono?: string; direccion?: string; correo: string; username: string; passwordInicial: string;
  areaId?: string; cargoId?: string;
  tipoVinculoInstitucional?: "ESTUDIANTE" | "DOCENTE_NOMBRADO" | "DOCENTE_CONTRATADO" | "ADMINISTRATIVO" | "DIRECTIVO" | "EGRESADO" | "TITULADO";
  programaCodigo?: string; codigoMatricula?: string; cicloAcademico?: string;
  rolId?: string; rolIds?: string[]; estado?: "ACTIVO" | "INACTIVO";
}
export interface UpdateEstadoDTO { estado: EstadoUsuario }
export type UsuarioDetailDTO = Usuario;
export interface FiltrosUsuarios {
  busqueda: string; alcance?: AlcanceDirectorioUsuarios; area: string; sede: string; rol: string; estado: EstadoUsuario | "Todos";
  pagina?: number; limite?: number;
}
export interface ProgramaDirectorio { id: string; codigo: string; nombre: string }
export interface DirectorioUsuarios {
  datos: Usuario[];
  paginacion: { pagina: number; limite: number; total: number; totalPaginas: number };
  catalogos: {
    areas: OpcionDirectorio[];
    cargos: OpcionDirectorio[];
    roles: OpcionDirectorio[];
    tiposDocumento: TipoDocumentoDirectorio[];
    programas?: ProgramaDirectorio[];
  };
}
export const FILTROS_USUARIOS_INICIALES: FiltrosUsuarios = {
  busqueda: "", alcance: "TODOS", area: "", sede: "", rol: "", estado: "Todos", pagina: 1, limite: 20,
};
export const DEBOUNCE_BUSQUEDA_MS = 300;
