/**
-- =============================================================================
-- Contratos de Tipos de Autorización Contextual (Fase 5D)
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- -----------------------------------------------------------------------------
-- Autor     : Geric (B_GERIC)
-- Marco     : Modelo Canónico de Autorización Contextual, Scopes y Segregación SIGD 2026
-- =============================================================================
*/

import { z } from 'zod';

export type ScopeOperativo =
  | 'PROPIO'
  | 'EXPEDIENTE_ASIGNADO'
  | 'AREA'
  | 'SUBARBOL'
  | 'INSTITUCIONAL'
  | 'GLOBAL_TECNICO';

export type EstadoAsignacionPerfil = 'ACTIVO' | 'FINALIZADO' | 'REVOCADO' | 'ANULADO';

export type ContextoOperacion = 'PERSONAL' | 'INSTITUCIONAL';

export type AccionPermiso =
  | 'ORGANIZACION_GESTIONAR'
  | 'CUENTA_GESTIONAR'
  | 'EXPEDIENTE_VER'
  | 'EXPEDIENTE_LEER'
  | 'EXPEDIENTE_RADICAR'
  | 'EXPEDIENTE_RECIBIR'
  | 'EXPEDIENTE_CALIFICAR'
  | 'EXPEDIENTE_DERIVAR'
  | 'EXPEDIENTE_OBSERVAR'
  | 'EXPEDIENTE_ATENDER'
  | 'EXPEDIENTE_RESOLVER'
  | 'EXPEDIENTE_ARCHIVAR'
  | 'EXPEDIENTE_REVERTIR'
  | 'DOCUMENTO_VER'
  | 'DOCUMENTO_REDACTAR'
  | 'DOCUMENTO_VINCULAR_EXPEDIENTE'
  | 'DOCUMENTO_PREPARAR_FIRMA'
  | 'DOCUMENTO_FIRMAR'
  | 'DOCUMENTO_EMITIR'
  | 'DOCUMENTO_RECEPCIONAR'
  | 'DOCUMENTO_ACUSAR'
  | 'DOCUMENTO_ANULAR'
  | 'DEVOLUCION_REVISAR'
  | 'DEVOLUCION_AUTORIZAR'
  | 'DEVOLUCION_EJECUTAR'
  | 'PAGO_VER'
  | 'PAGO_REGISTRAR'
  | 'PAGO_VALIDAR'
  | 'TUPA_GESTIONAR'
  | 'TUPA_ACTIVAR'
  | 'TUPA_PUBLICAR'
  | 'ROLES_GESTIONAR'
  | 'PERMISOS_GESTIONAR'
  | 'PERFILES_GESTIONAR'
  | 'CONFIGURACION_GLOBAL_GESTIONAR'
  | 'AUDITORIA_GLOBAL_VER'
  | 'PERMISO_COMPARAR_VER'
  | 'FIRMA_FIRMAR'
  | 'ADMIN_USUARIOS'
  | 'REPORTE_LEER'
  | 'CIUDADANO_TRAMITE_INICIAR'
  | 'CIUDADANO_EXPEDIENTE_VER'
  | string;

export interface PerfilOperativoCatalogo {
  perfilId: number;
  codigo: string;
  nombre: string;
  descripcion: string | null;
  vigente: boolean;
  creadoEn: string;
}

export interface AsignacionPerfilOperativo {
  idAsignacionPerfil: string;
  idUsuario: string;
  perfilId: number;
  perfilCodigo: string;
  perfilNombre: string;
  areaId: string | null;
  areaCodigo?: string | null;
  areaNombre?: string | null;
  scope: ScopeOperativo;
  idResponsabilidad: string | null;
  estado: EstadoAsignacionPerfil;
  vigenteDesde: string;
  vigenteHasta: string | null;
  tipoDocumentoSustento?: string | null;
  numeroDocumentoSustento?: string | null;
  fechaDocumentoSustento?: string | null;
  alcance?: Record<string, unknown> | null;
  motivoFinalizacion?: string | null;
  motivoRevocacion?: string | null;
  motivoAnulacion?: string | null;
  anuladoEn?: string | null;
  anuladoPor?: string | null;
  creadoEn: string;
  actualizadoEn: string;
}

export interface ContextoAutorizacion {
  cuenta: {
    idUsuario: string;
    usuario: string;
    correo?: string;
    activo: boolean;
  };
  persona: {
    idPersona: string;
    nombres: string;
    primerApellido: string;
    segundoApellido: string | null;
    tipoDocumento?: number | null;
    numeroDocumento?: string | null;
  } | null;
  vinculos: Array<{
    idVinculo: string;
    codigoTipo: string;
    nombreTipo: string;
    categoria: string;
    estado: string;
    vigenteDesde: string;
    vigenteHasta: string | null;
  }>;
  asignaciones: Array<{
    idAsignacion: string;
    cargoId: string;
    cargoCodigo: string;
    cargoNombre: string;
    areaId: string;
    areaCodigo: string;
    areaNombre: string;
    areaJerarquia?: string | null;
    estado: string;
    vigenteDesde: string;
    vigenteHasta: string | null;
  }>;
  responsabilidadesTemporales: Array<{
    idResponsabilidad: string;
    tipo: 'ENCARGATURA' | 'SUPLENCIA' | 'DELEGACION' | 'DESIGNACION_ESPECIFICA';
    titularUsuarioId?: string | null;
    cargoId: string;
    areaId: string;
    estado: string;
    vigenteDesde: string;
    vigenteHasta: string | null;
    alcance?: Record<string, unknown> | null;
  }>;
  perfilesOperativos: Array<{
    idAsignacionPerfil: string;
    perfilId: number;
    perfilCodigo: string;
    perfilNombre: string;
    areaId: string | null;
    scope: ScopeOperativo;
    idResponsabilidad: string | null;
    estado: string;
    vigenteDesde: string;
    vigenteHasta: string | null;
    permisos: string[];
    alcance?: Record<string, unknown> | null;
  }>;
  rolesCanonicos: string[];
}

export interface RecursoAutorizacion {
  tipo:
    | 'EXPEDIENTE'
    | 'DOCUMENTO'
    | 'PAGO'
    | 'DEVOLUCION'
    | 'ORGANIZACION'
    | 'CUENTA'
    | 'CONFIGURACION'
    | string;
  id?: string;
  areaId?: string;
  areaCustodiaActualId?: string;
  requiereCustodia?: boolean;
  tipoDocumentoCodigo?: string;
  propietarioPersonaId?: string;
  propietarioUsuarioId?: string;
  expedienteAsignadoAUsuarioId?: string;
  solicitanteUsuarioId?: string;
  solicitantePersonaId?: string;
  autorizadorUsuarioId?: string;
  metadatos?: Record<string, unknown>;
}

export interface SolicitudAutorizacion {
  usuarioId: string;
  rolesDeclarados?: string[];
  accion: AccionPermiso;
  recurso?: RecursoAutorizacion;
  fechaReferencia?: Date;
  contextoOperacion?: ContextoOperacion;
  modoEstricto?: boolean;
  registrarComparacion?: boolean;
  reglasSegregacion?: {
    prohibirAutoaprobacion?: boolean;
    prohibirAutorizadorComoEjecutor?: boolean;
  };
}

export interface ResultadoAutorizacion {
  autorizado: boolean;
  codigoDenegacion?: string;
  motivoInterno?: string;
  perfilAplicado?: string;
  scopeAplicado?: ScopeOperativo;
  modeloEvaluado?: 'NUEVO_CONTEXTUAL' | 'PUENTE_RBAC' | 'REGLA_SEGREGACION' | 'CUSTODIA';
  fuenteAutoridad?: string;
  reglaDenegacion?: string;
  custodiaValidada?: boolean;
}

export type OrigenPermisoEfectivo =
  | 'PERFIL_OPERATIVO'
  | 'RESPONSABILIDAD_TEMPORAL'
  | 'FACULTAD_DESPACHO'
  | 'ENCARGATURA_DESPACHO'
  | 'RBAC_BRIDGE_COMPATIBILIDAD';

export interface PermisoEfectivoDetalle {
  permiso: string;
  origen: OrigenPermisoEfectivo;
  origenId: string | null;
  origenCodigo: string;
  areaId: string | null;
  areaCodigo: string | null;
  scope: ScopeOperativo;
  vigenteDesde: string | null;
  vigenteHasta: string | null;
  vigente: boolean;
  restriccionCustodia: boolean;
  competenciaDocumental: string | null;
}

export interface EncargaturaEvaluadaResumen {
  idResponsabilidad: string;
  tipo: string;
  areaId: string;
  areaCodigo: string | null;
  estado: string;
  vigenteDesde: string;
  vigenteHasta: string | null;
  vigenteEnCorte: boolean;
  motivoInvalidez: string | null;
}

export interface ResultadoComparacionAutorizacion {
  accion: AccionPermiso;
  contextoOperacion: ContextoOperacion;
  recursoTipo: string | null;
  areaId: string | null;
  decisionNueva: {
    autorizado: boolean;
    codigoDenegacion?: string;
    perfilAplicado?: string;
    scopeAplicado?: ScopeOperativo;
  };
  decisionAntigua: {
    autorizado: boolean;
    codigoDenegacion?: string;
    perfilAplicado?: string;
    scopeAplicado?: ScopeOperativo;
  };
  hayDiscrepancia: boolean;
  resumenDiscrepanciaSinPii: string | null;
}

export interface InformePermisosEfectivos {
  usuarioId: string;
  cuentaActiva: boolean;
  fechaCorte: string;
  modoEstrictoActivo: boolean;
  vinculosActivosSinPermisoAutomatico: Array<{
    codigoTipo: string;
    estado: string;
  }>;
  asignacionesCargo: Array<{
    cargoCodigo: string;
    areaId: string;
    areaCodigo: string;
    vigenteDesde: string;
    vigenteHasta: string | null;
  }>;
  encargaturas: EncargaturaEvaluadaResumen[];
  competenciasFirmaPorArea: Array<{
    areaId: string | null;
    areaCodigo: string | null;
    fuente: 'FACULTAD_DESPACHO' | 'ENCARGATURA_DESPACHO' | 'RESPONSABILIDAD_TEMPORAL';
    tipoResolucion: string | null;
    vigente: boolean;
  }>;
  permisosEfectivos: PermisoEfectivoDetalle[];
  discrepanciasVsPuente: ResultadoComparacionAutorizacion[];
}

// Zod Schemas para Validación de Asignación de Perfiles Operativos
const UUID_HEX_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const crearAsignacionPerfilSchema = z.object({
  idUsuario: z.string().regex(UUID_HEX_RE, 'UUID de usuario inválido'),
  perfilCodigo: z.string().min(1).max(50),
  areaId: z.string().regex(UUID_HEX_RE, 'UUID de área inválido').nullable().optional(),
  scope: z
    .enum(['PROPIO', 'EXPEDIENTE_ASIGNADO', 'AREA', 'SUBARBOL', 'INSTITUCIONAL', 'GLOBAL_TECNICO'])
    .default('AREA'),
  idResponsabilidad: z.string().regex(UUID_HEX_RE, 'UUID de responsabilidad inválido').nullable().optional(),
  vigenteDesde: z.string().optional(),
  vigenteHasta: z.string().nullable().optional(),
  tipoDocumentoSustento: z.string().max(50).nullable().optional(),
  numeroDocumentoSustento: z.string().max(100).nullable().optional(),
  fechaDocumentoSustento: z.string().nullable().optional(),
  alcance: z.record(z.string(), z.unknown()).nullable().optional(),
});

export const finalizarAsignacionPerfilSchema = z.object({
  fechaFinalizacion: z.string().optional(),
  motivoFinalizacion: z.string().max(255).optional(),
});

export const revocarAsignacionPerfilSchema = z.object({
  fechaRevocacion: z.string().optional(),
  motivoRevocacion: z.string().min(1, 'El motivo de revocación es obligatorio').max(255),
});

export const anularAsignacionPerfilSchema = z.object({
  motivoAnulacion: z.string().min(1, 'El motivo de anulación es obligatorio').max(255),
});

/**
 * Permisos canónicos de solo consulta documental que NO otorgan capacidad de recepción operativa.
 */
export const PERMISOS_CONSULTA_RUTADOC: readonly AccionPermiso[] = [
  'EXPEDIENTE_VER',
] as const;

/**
 * Permisos canónicos mínimos que facultan operativamente a un funcionario para recibir y/o atender
 * expedientes en una unidad orgánica (capacidad real de receptor operativo en RutaDoc).
 */
export const PERMISOS_OPERATIVOS_RECEPTOR_RUTADOC: readonly AccionPermiso[] = [
  'EXPEDIENTE_RECIBIR',
  'EXPEDIENTE_ATENDER',
] as const;

/**
 * Roles funcionales canónicos que facultan operativamente la gestión de recepción y despacho
 * de expedientes en una unidad orgánica (o a nivel directivo/institucional).
 *
 * NOTA DE SEGURIDAD Y GOBIERNO (Fase C0.1B):
 * Ni SUPERADMINISTRADOR ni ADMINISTRADOR pertenecen a esta lista.
 * Los roles de gobierno técnico o administración no convierten por sí solos un área en enrutable.
 */
export const ROLES_OPERATIVOS_RECEPTOR_RUTADOC = [
  'DIRECTOR',
  'SECRETARIO',
  'ESPECIALISTA',
  'MESA_PARTES',
] as const;
export type RolOperativoReceptorRutaDoc = (typeof ROLES_OPERATIVOS_RECEPTOR_RUTADOC)[number];

export interface AuditoriaRbacEvento {
  idAuditoria: string;
  correlationId: string | null;
  usuarioId: string | null;
  actorNombre: string | null;
  ipOrigen: string | null;
  esquema: string;
  tabla: string;
  operacion: string;
  resumen: string;
  fechaHora: string;
  datosAntes: Record<string, unknown> | null;
  datosDespues: Record<string, unknown> | null;
}

export type CategoriaPermisoUi =
  | 'Expedientes'
  | 'Documentos'
  | 'Firma'
  | 'Tesorería'
  | 'Auditoría'
  | 'Administración'
  | 'Portal ciudadano';

export interface PermisoCatalogoDetalle {
  permisoId: string;
  codigo: string;
  nombre: string;
  ambito: string;
  categoriaBd: string;
  categoriaUi: CategoriaPermisoUi;
  estadoCatalogo: 'ACTIVO' | 'COMPATIBILIDAD' | 'RETIRADO';
  codigoReemplazo: string | null;
  esPrivilegioCritico: boolean;
  restringidoEnArbol: boolean;
  esHeredadoCompatibilidad: boolean;
  motivoRestriccion: string | null;
  descripcion: string | null;
}

export interface PerfilOperativoDetalle {
  perfilId: number;
  codigo: string;
  nombre: string;
  descripcion: string | null;
  vigente: boolean;
  categoriaFuncional: string;
  soloLectura: boolean;
  esAdministracionTecnica: boolean;
  esSistema: boolean;
  creadoEn: string;
  permisos: string[];
  usuariosActivosCount: number;
}

export interface UsuarioAsociadoPerfil {
  idAsignacionPerfil: string;
  idUsuario: string;
  usuario: string;
  nombreCompleto: string;
  areaId: string | null;
  areaCodigo: string | null;
  areaNombre: string | null;
  scope: ScopeOperativo;
  estado: EstadoAsignacionPerfil;
  vigenteDesde: string;
  vigenteHasta: string | null;
}

export interface UnidadOrganicaDetalle {
  areaId: string;
  codigo: string;
  nombre: string;
  tipoUnidad: string;
  areaPadreId: string | null;
  areaPadreCodigo: string | null;
  areaPadreNombre: string | null;
  path: string;
  nivel: number;
  vigente: boolean;
  cargosJefatura: Array<{
    cargoCodigo: string;
    cargoNombre: string;
    titularNombre: string;
    idUsuario: string | null;
  }>;
  personalAsignado: Array<{
    idAsignacion: string;
    idUsuario: string | null;
    nombreCompleto: string;
    cargoCodigo: string;
    cargoNombre: string;
    vigenteDesde: string;
    vigenteHasta: string | null;
  }>;
  perfilesVigentes: Array<{
    idAsignacionPerfil: string;
    idUsuario: string;
    usuarioNombre: string;
    perfilCodigo: string;
    perfilNombre: string;
    scope: ScopeOperativo;
    vigenteDesde: string;
    vigenteHasta: string | null;
  }>;
  encargaturasActivas: Array<{
    idResponsabilidad: string;
    tipoResponsabilidad: string;
    encargadoNombre: string;
    titularNombre: string | null;
    cargoNombre: string;
    vigenteDesde: string;
    vigenteHasta: string | null;
    numeroDocumentoSustento: string | null;
  }>;
  competenciasDocumentales: {
    siglaDocumental: string | null;
    siglaAprobadaOficial: boolean;
    facultadesDespacho: Array<{
      usuarioId: string;
      nombreCompleto: string;
      cargoNombre: string | null;
      tipoResolucion: string | null;
      vigente: boolean;
    }>;
    politicasActivasCount: number;
  };
}

export const crearPerfilOperativoSchema = z.object({
  codigo: z
    .string()
    .trim()
    .min(3)
    .max(50)
    .regex(/^[A-Z0-9_]+$/i, 'El código debe contener solo letras, números y guiones bajos'),
  nombre: z.string().trim().min(3).max(120),
  descripcion: z.string().trim().max(500).nullable().optional(),
  categoriaFuncional: z.string().trim().min(2).max(30).default('OPERATIVO'),
  permisos: z.array(z.string().trim().min(2).max(60)).optional().default([]),
});

export const actualizarPerfilOperativoSchema = z.object({
  nombre: z.string().trim().min(3).max(120).optional(),
  descripcion: z.string().trim().max(500).nullable().optional(),
  vigente: z.boolean().optional(),
});

export const duplicarPerfilOperativoSchema = z.object({
  nuevoCodigo: z
    .string()
    .trim()
    .min(3)
    .max(50)
    .regex(/^[A-Z0-9_]+$/i, 'El código debe contener solo letras, números y guiones bajos'),
  nuevoNombre: z.string().trim().min(3).max(120),
  descripcion: z.string().trim().max(500).nullable().optional(),
});

export const configurarPermisosPerfilSchema = z.object({
  permisos: z.array(z.string().trim().min(2).max(60)),
});

export const cambiarEstadoPerfilSchema = z.object({
  vigente: z.boolean(),
});

// Alias canónicos para compatibilidad hacia atrás
export const PERMISOS_OPERATIVOS_RUTADOC = PERMISOS_OPERATIVOS_RECEPTOR_RUTADOC;
export const ROLES_OPERATIVOS_RUTADOC = ROLES_OPERATIVOS_RECEPTOR_RUTADOC;
export type RolOperativoRutaDoc = RolOperativoReceptorRutaDoc;
