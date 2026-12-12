// Modelos de tablas maestras y organigrama Materialized Path (ENT-M05-05)
// Alineado al documento SIGD-DOC-ADMIN-SEGURIDAD-AUDITORIA-02

export type TipoTabla =
  | "Sedes"
  | "Áreas"
  | "Tipos documentales"
  | "Programas de Estudio"
  | "Catálogo TUPA (Versiones y Requisitos)";
export type EstadoRegistro = "Activo" | "Inactivo";

export interface RegistroMaestro {
  id: number;
  tipo: TipoTabla;
  codigo: string;
  nombre: string;
  detalle: string;
  estado: EstadoRegistro;
}

export interface ResponsableUnidad {
  idUsuario: string;
  nombreCompleto: string;
  cargo: string;
  tipoResponsabilidad?: "TITULAR" | "ENCARGADO";
  documentoSustento?: string;
}

export interface AreaOrganica {
  id: string;
  codigo: string;
  nombre: string;
  padreId?: string | null;
  nivel?: number;
  ruta: string;
  detalle: string;
  estado: EstadoRegistro;
  esReal?: boolean;
  programaId?: string | null;
  programaCodigo?: string | null;
  programaNombre?: string | null;
  personalAsignadoCount?: number;
  responsables?: ResponsableUnidad[];
}

export interface DenominacionHistoricaPrograma {
  denominacionHistoricaId: string;
  codigoHistorico: string | null;
  nombreHistorico: string;
  observaciones: string | null;
  vigente: boolean;
  creadoEn: string;
}

export interface ProgramaEstudioMaestro {
  programaId: string;
  institucionId: string;
  codigo: string;
  nombre: string;
  descripcion: string | null;
  vigente: boolean;
  vinculosAsociados: number;
  areaCoordinacion?: {
    areaId: string;
    codigo: string;
    nombre: string;
    vigente: boolean;
  } | null;
  responsableVigente?: {
    idUsuario: string;
    nombreCompleto: string;
    cargo: string;
    documentoSustento: string | null;
  } | null;
  personalAsignadoCount?: number;
  personalAsignado?: Array<{
    idUsuario: string;
    nombreCompleto: string;
    cargo: string;
  }>;
  creadoEn: string;
  actualizadoEn: string;
  denominacionesHistoricas: DenominacionHistoricaPrograma[];
}

export interface DetalleAreaOrganica {
  id: string;
  codigo: string;
  nombre: string;
  path: string;
  nivel: number;
  vigente: boolean;
  tipoUnidad: "DIRECCION" | "COORDINACION_PROGRAMA" | "UNIDAD_ORGANICA" | "UNIDAD_OPERATIVA";
  pendienteConfirmacionInstitucional: boolean;
  creadoEn: string | null;
  unidadSuperior: { id: string; codigo: string; nombre: string; vigente: boolean } | null;
  unidadesDependientes: Array<{ id: string; codigo: string; nombre: string; vigente: boolean; personalAsignadoCount: number }>;
  programaRelacionado: {
    programaId: string;
    codigo: string;
    nombre: string;
    vigente: boolean;
    denominacionesHistoricas: Array<{ codigoHistorico: string | null; nombreHistorico: string }>;
  } | null;
  responsablesVigentes: ResponsableUnidad[];
  sinResponsableDesignado: boolean;
  etiquetaResponsable: string;
  composicionFlexible: "SIN_PERSONAL" | "UNIPERSONAL" | "RESPONSABLE_Y_APOYO" | "EQUIPO_OPERATIVO";
  personalAsignado: Array<{
    idAsignacion: string;
    idUsuario: string;
    nombreCompleto: string;
    cargoCodigo: string;
    cargoNombre: string;
    vigenteDesde: string;
    vigenteHasta: string | null;
    documentoSustento: string | null;
    esResponsable: boolean;
  }>;
  cargosPresentes: Array<{ cargoCodigo: string; cargoNombre: string; cantidad: number }>;
  historialAsignaciones: Array<{
    idAsignacion: string;
    nombreCompleto: string;
    cargoNombre: string;
    vigenteDesde: string;
    vigenteHasta: string | null;
    finalizadoEn: string | null;
    motivoFinalizacion: string | null;
    esVigente: boolean;
  }>;
  historialResponsables: Array<{
    responsableId: string;
    nombreCompleto: string;
    cargoNombre: string;
    documentoSustento: string;
    vigenteDesde: string;
    vigenteHasta: string | null;
    revocadoEn: string | null;
    motivoRevocacion: string | null;
    esVigente: boolean;
  }>;
}

export interface VersionTupaAdmin {
  versionId: string;
  codigoVersion: string;
  denominacion: string;
  resolucionAprobacion: string | null;
  fechaAprobacion: string | null;
  estado: 'BORRADOR' | 'VIGENTE' | 'HISTORICO' | 'INACTIVO';
  vigente: boolean;
  totalTramites: number;
  observaciones: string | null;
}

export interface TramiteTupaAdmin {
  codigoInterno: string;
  codigoVisible: string;
  numeroVisible: string;
  nombre: string;
  rubro: string;
  costo: string;
  estadoValidacion: 'VALIDADO' | 'PENDIENTE_VALIDACION_DOCUMENTAL';
  sinAnexosEspecificos: boolean;
  observacionInstitucional: string;
  unidadRecepcion: string;
  unidadResponsable: string;
  autoridadResolutiva: string;
  plazoDias: number | null;
  silencioAdministrativo: string | null;
  versionTupa: string;
  totalRequisitos: number;
  totalAnexos: number;
  requisitos: Array<{
    id: string;
    codigo: string;
    nombre: string;
    descripcion: string;
    obligatorio: boolean;
    clasificacion: string;
    formatosAdmitidos: readonly string[];
    fuente: string;
    estadoValidacion: string;
  }>;
  anexos: Array<{
    id: string;
    codigo: string;
    nombre: string;
    descripcion: string;
    obligatorio: boolean;
    clasificacion: string;
    formatosAdmitidos: readonly string[];
    fuente: string;
    estadoValidacion: string;
  }>;
}

export interface AuditoriaTupaAdmin {
  totalExpedientesDoc: number;
  expedientesTupaVigente2026: number;
  expedientesAuditoriaHistoricaPre2026: number;
  expedientesHuerfanosDoc: number;
  totalExpedientesTra: number;
  expedientesDirectosInternosTra: number;
  reasignacionesSinEvidencia: number;
  costosAlterados: number;
  cumplimientoRestriccionOrigenUnico: boolean;
  estadoIntegridad: 'AUDITORIA_INTEGRA' | 'CON_OBSERVACIONES';
  detalle: string;
}
