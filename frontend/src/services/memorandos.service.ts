import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { ApiHttpError } from '../types/api';

export type EstadoDocumentoInterno =
  | 'BORRADOR'
  | 'PENDIENTE_REVISION'
  | 'PENDIENTE_FIRMA'
  | 'EMITIDO'
  | 'FIRMADO'
  | 'ANULADO';

export interface OficioAnexo {
  descripcion: string;
  referencia?: string | null;
}

export interface OficioReferenciaDoc {
  tipo?: string | null;
  numero: string;
  documento_interno_id?: string | null;
  descripcion?: string | null;
}

export interface DatosOficio {
  tipo_destinatario: 'INTERNO' | 'EXTERNO';
  destinatario_entidad?: string | null;
  destinatario_direccion?: string | null;
  anexos?: OficioAnexo[];
  referencias_documentales?: OficioReferenciaDoc[];
  fecha_documento?: string | null;
}

export interface OficioDetalle {
  codigo_trazabilidad: string;
  tipo_destinatario: 'INTERNO' | 'EXTERNO';
  destinatario_entidad: string | null;
  destinatario_cargo: string | null;
  destinatario_nombre: string | null;
  destinatario_direccion: string | null;
  anexos: OficioAnexo[];
  referencias_documentales: OficioReferenciaDoc[];
  fecha_documento: string;
  version_documental: number;
  es_solo_laboratorio: boolean;
  emision_sintetica_lab: boolean;
  autoridad_confirmada_oficial: boolean;
  estado_remision: 'NO_PREPARADA' | 'PREPARADA_INTERNA' | 'PREPARADA_EXTERNA';
  canal_remision_previsto: string | null;
  observacion_remision: string | null;
  remision_preparada_por: string | null;
  remision_preparada_en: string | null;
  revisado_por: string | null;
  revisado_en: string | null;
  observacion_revision: string | null;
}

export interface OficioHistorialItem {
  historial_id: string;
  version_documental: number;
  tipo_evento: string;
  estado_anterior: string | null;
  estado_posterior: string;
  actor_usuario_id: string | null;
  actor_nombre: string | null;
  area_actor_id: string | null;
  area_actor_codigo: string | null;
  sha256_pdf: string | null;
  snapshot_datos: Record<string, unknown>;
  detalle: string | null;
  creado_en: string;
}

export interface CapacidadesOficioActor {
  area_id: string | null;
  area_codigo: string | null;
  puede_redactar: boolean;
  puede_enviar_revision: boolean;
  puede_preparar_firma_lab: boolean;
  puede_emitir_sintetico_lab: boolean;
  puede_firmar_oficial: false;
  puede_emitir_oficial: false;
  es_entorno_laboratorio: boolean;
  autoridad_oficial_confirmada: false;
  motivo_bloqueo_oficial: string;
  motivo_bloqueo_emision_lab: string | null;
}

export type SubtipoConstancia = 'NO_ADEUDAR' | 'ESTUDIOS' | 'EGRESADO' | 'OTRA';

export type EstadoConstancia =
  | 'BORRADOR'
  | 'PENDIENTE_VERIFICACION'
  | 'VERIFICACION_INCOMPLETA'
  | 'VERIFICACION_COMPLETA'
  | 'PENDIENTE_AUTORIZACION'
  | 'ANULADO';

export type EstadoVerificacionArea =
  | 'PENDIENTE'
  | 'NO_INTEGRADA'
  | 'CONFORME'
  | 'CON_OBSERVACION'
  | 'NO_CONFORME';

export interface ConstanciaEvidencia {
  tipo: string;
  referencia: string;
  descripcion?: string | null;
  documento_adjunto_id?: string | null;
}

export interface DatosConstancia {
  subtipo_constancia: SubtipoConstancia;
  solicitante_persona_id?: string | null;
  solicitante_nombre: string;
  solicitante_tipo_doc: string;
  solicitante_num_doc: string;
  programa_estudio_id?: string | null;
  programa_estudio_nombre?: string | null;
  motivo: string;
  fecha_documento?: string | null;
  autoridad_validadora_area_id?: string | null;
  autoridad_validadora_cargo?: string | null;
  codigo_procedimiento_tupa?: string | null;
  evidencias_adjuntas?: ConstanciaEvidencia[];
}

export interface ConsultaTesoreriaConstancia {
  fuente_consultada: 'sigd_tra.orden_pago';
  consultado_en: string;
  expediente_id: string | null;
  expediente_cut: string | null;
  pago_tupa_confirmado: boolean;
  total_ordenes_relacionadas: number;
  ordenes_pagadas: number;
  ordenes_pendientes: number;
  ultimo_recibo: string | null;
  ultimo_monto_soles: number | null;
  acreditacion_suficiente_no_adeudar: false;
  advertencia_honesta: string;
}

export interface ConstanciaVerificacionArea {
  verificacion_id: string;
  documento_interno_id: string;
  codigo_dependencia: string;
  nombre_dependencia: string;
  area_competente_id: string | null;
  area_competente_codigo: string | null;
  area_competente_nombre: string | null;
  fuente_integrada: boolean;
  estado_verificacion: EstadoVerificacionArea;
  resultado_detalle: string | null;
  evidencia_tipo: string | null;
  evidencia_referencia: string | null;
  documento_adjunto_id: string | null;
  responsable_usuario_id: string | null;
  responsable_nombre: string | null;
  verificado_en: string | null;
  orden: number;
  actor_puede_verificar: boolean;
  motivo_restriccion_verificacion: string | null;
}

export interface ConstanciaHistorialItem {
  historial_id: string;
  version_documental: number;
  tipo_evento: string;
  estado_anterior: string | null;
  estado_posterior: string;
  actor_usuario_id: string | null;
  actor_nombre: string | null;
  area_actor_id: string | null;
  area_actor_codigo: string | null;
  sha256_pdf: string | null;
  detalle: string | null;
  creado_en: string;
}

export interface ConstanciaDetalle {
  documento_interno_id: string;
  codigo_trazabilidad: string;
  subtipo_constancia: SubtipoConstancia;
  estado_constancia: EstadoConstancia;
  solicitante_persona_id: string | null;
  solicitante_nombre: string;
  solicitante_tipo_doc: string;
  solicitante_num_doc: string;
  programa_estudio_id: string | null;
  programa_estudio_nombre: string | null;
  motivo: string;
  fecha_documento: string;
  autoridad_validadora_area_id: string | null;
  autoridad_validadora_area_codigo: string | null;
  autoridad_validadora_area_nombre: string | null;
  autoridad_validadora_cargo: string;
  codigo_procedimiento_tupa: string | null;
  evidencias_adjuntas: ConstanciaEvidencia[];
  consulta_tesoreria_resumen: ConsultaTesoreriaConstancia | null;
  version_documental: number;
  es_solo_laboratorio: boolean;
  autoridad_confirmada_oficial: boolean;
  motivo_bloqueo_emision: string | null;
  motivos_bloqueo: string[];
  dependencias_pendientes: string[];
  fuentes_faltantes: string[];
  verificaciones: ConstanciaVerificacionArea[];
  actualizado_en: string;
}

export type TipoResolucionInstitucional =
  | 'DIRECTORAL_ADMINISTRATIVA'
  | 'DIRECTORAL_ACADEMICA'
  | 'DIRECTORAL_TITULACION'
  | 'DIRECTORAL_CONVALIDACION'
  | 'OTRA';

export type EstadoResolucionInstitucional =
  | 'BORRADOR'
  | 'PENDIENTE_REVISION'
  | 'OBSERVADA'
  | 'REVISION_CONFORME'
  | 'ANULADO';

export interface ArticuloResolucionInstitucional {
  numero: number;
  titulo?: string | null;
  texto: string;
}

export interface ReferenciaResolucionInstitucional {
  tipo?: string | null;
  numero: string;
  fecha?: string | null;
  descripcion?: string | null;
}

export interface DatosResolucionInstitucional {
  tipo_resolucion: TipoResolucionInstitucional;
  unidad_revision_area_id?: string | null;
  fecha_borrador?: string;
  vistos: string;
  considerandos: string[];
  articulos: ArticuloResolucionInstitucional[];
  disposiciones_finales: string[];
  referencias_documentales: ReferenciaResolucionInstitucional[];
  distribucion: string[];
}

export interface ResolucionDetalle {
  documento_interno_id: string;
  codigo_trazabilidad: string;
  tipo_resolucion: TipoResolucionInstitucional;
  unidad_proyectista_area_id: string;
  unidad_proyectista_codigo?: string | null;
  unidad_proyectista_nombre?: string | null;
  unidad_revision_area_id: string | null;
  unidad_revision_codigo?: string | null;
  unidad_revision_nombre?: string | null;
  estado_resolucion: EstadoResolucionInstitucional;
  vistos: string;
  considerandos: string[];
  articulos: ArticuloResolucionInstitucional[];
  disposiciones_finales: string[];
  referencias_documentales: ReferenciaResolucionInstitucional[];
  distribucion: string[];
  fecha_borrador: string;
  version_documental: number;
  expediente_custodia_area_id: string | null;
  expediente_custodia_area_codigo?: string | null;
  expediente_custodia_estado: string | null;
  vinculado_expediente_en: string | null;
  ultima_observacion: string | null;
  es_solo_laboratorio: boolean;
  autoridad_confirmada_oficial: boolean;
  motivo_bloqueo_emision: string | null;
  motivos_bloqueo: string[];
  dependencias_pendientes: string[];
  revisado_por: string | null;
  revisado_por_nombre?: string | null;
  revisado_en: string | null;
  actualizado_en: string;
}

export interface ResolucionHistorialItem {
  historial_id: string;
  version_documental: number;
  tipo_evento: string;
  estado_anterior: string | null;
  estado_posterior: string;
  actor_usuario_id: string | null;
  actor_nombre: string | null;
  area_actor_id: string | null;
  area_actor_codigo: string | null;
  sha256_pdf: string | null;
  snapshot_datos: Record<string, unknown>;
  detalle: string | null;
  creado_en: string;
}

export interface CapacidadesResolucionActor {
  area_id: string | null;
  area_codigo: string | null;
  puede_redactar: boolean;
  puede_revisar: boolean;
  puede_enviar_revision: boolean;
  puede_devolver: boolean;
  puede_preparar_firma_oficial: false;
  puede_firmar_oficial: false;
  puede_emitir_oficial: false;
  es_entorno_laboratorio: boolean;
  motivo_denegacion_redactar: string | null;
  motivo_denegacion_revisar: string | null;
  motivo_bloqueo_emision_oficial: string;
  dependencias_fase2b: string[];
}

export interface CondicionPrevalidacionFirmaRes {
  codigo: string;
  nombre: string;
  categoria: 'DOCUMENTAL' | 'EXPEDIENTE_RUTADOC' | 'AUTORIDAD_RBAC' | 'INFRAESTRUCTURA_OFICIAL';
  cumplida: boolean;
  estado: 'CUMPLIDA' | 'PENDIENTE' | 'BLOQUEADA';
  detalle: string;
}

export interface BloqueoPrevalidacionFirmaRes {
  codigo: string;
  categoria: 'DOCUMENTAL' | 'EXPEDIENTE_RUTADOC' | 'AUTORIDAD_RBAC' | 'INFRAESTRUCTURA_OFICIAL';
  mensaje: string;
}

export interface PrevalidacionFirmaResolucion {
  documento_interno_id: string;
  codigo_trazabilidad: string;
  es_solo_consulta: true;
  estado_resumen: 'PREPARACION_DOCUMENTAL_COMPLETA' | 'FIRMA_OFICIAL_HABILITADA' | 'BLOQUEADA';
  preparacion_documental_completa: boolean;
  firma_oficial_habilitada: boolean;
  apto_para_firma: boolean;
  motivo_general_bloqueo_firma: string;
  identificacion_acto: {
    documento_interno_id: string;
    expediente_id: string | null;
    expediente_cut: string | null;
    unidad_proyectista: { area_id: string; codigo: string; nombre: string };
    unidad_revision: { area_id: string; codigo: string; nombre: string } | null;
    unidad_custodia_expediente: { area_id: string; codigo: string; nombre: string } | null;
    version_borrador: number;
    estado_documento: string;
    estado_resolucion: EstadoResolucionInstitucional;
    estado_expediente: string | null;
    codigo_trazabilidad: string;
    autoridad_firmante_requerida: {
      area_id: string | null;
      area_codigo: string;
      area_nombre: string;
      cargo_requerido: string;
      responsable_actual_nombre: string | null;
      confirmada_oficial: boolean;
      origen: string;
    };
    evidencia_documental: {
      pdf_disponible: boolean;
      es_pdf_provisional: boolean;
      sha256_preliminar: string | null;
      sha256_integro: boolean;
      sha256_firmado: string | null;
      cvd: string | null;
      numero_documento: string | null;
      nivel_confianza_firma: 'NO_FIRMADO' | 'SOLO_LABORATORIO' | 'OFICIAL_RENIEC';
      nota_evidencia: string;
    };
    unicidad_acto: {
      sin_duplicidad_heredada: boolean;
      resoluciones_heredadas_expediente: number;
      otros_borradores_res_expediente: number;
      vinculos_actuacion_registrados: number;
      ultimo_vinculo_version_sha_vigente: boolean | null;
      observacion: string;
    };
    vinculos_actuacion: Array<{
      vinculo_actuacion_id: string;
      accion_rutadoc: string;
      estado_documento_al_vincular: string;
      sha256_documento: string | null;
      movimiento_id: string | null;
      creado_en: string;
    }>;
  };
  condiciones: CondicionPrevalidacionFirmaRes[];
  condiciones_cumplidas: string[];
  bloqueos: BloqueoPrevalidacionFirmaRes[];
  compatibilidad_rutadoc: {
    enviar_a_firma_compatible: boolean;
    motivos_rutadoc_bloqueantes: string[];
    requiere_cambios_fase2b2: boolean;
    servicios_sin_modificar: string[];
    requisitos_fase2b2: string[];
  };
}

export type ClasificacionEvidenciaFirmaRes =
  | 'SIN_EVIDENCIA'
  | 'EVIDENCIA_LABORATORIO'
  | 'EVIDENCIA_INCOMPLETA'
  | 'VERIFICACION_NO_DISPONIBLE'
  | 'EVIDENCIA_RECHAZADA'
  | 'EVIDENCIA_CRIPTOGRAFICA_VERIFICADA';

export interface MotivoEvidenciaFirmaRes {
  codigo: string;
  severidad: 'BLOQUEANTE' | 'ADVERTENCIA' | 'INFO';
  detalle: string;
}

export interface EvidenciaFirmaResolucion {
  evaluado_en: string;
  entorno: string;
  documento_interno_id: string;
  codigo_trazabilidad: string;
  expediente_id: string | null;
  clasificacion: ClasificacionEvidenciaFirmaRes;
  firma_criptografica_valida: boolean;
  apta_para_uso_oficial: boolean;
  habilitada_firma_oficial: boolean;
  autoriza_resolver_expediente: boolean;
  etiqueta_estado: string;
  resumen_diagnostico: string;
  motivos_clasificacion: MotivoEvidenciaFirmaRes[];
  verificaciones: {
    existe_registro_firma: boolean;
    coincide_documento_interno: boolean;
    coincide_cvd: boolean;
    coincide_sha256_documento: boolean;
    version_vigente_sin_edicion_posterior: boolean;
    sin_reuso_firma_otra_fuente: boolean;
    es_evidencia_laboratorio: boolean;
    archivos_pdf_disponibles: boolean;
    pades_cms_integro: boolean | null;
    certificado_x509_vigente: boolean | null;
    cadena_pki_confiable: boolean | null;
    estado_revocacion:
      | 'OCSP_VALIDO'
      | 'CRL_VALIDO'
      | 'REVOCADO'
      | 'REVOCACION_NO_VERIFICABLE'
      | 'NO_EVALUADA';
    fuente_revocacion: string | null;
    competencia_institucional_firmante: boolean;
    politica_firma_res_habilitada: boolean;
  };
  firma_evaluada: {
    firma_documento_interno_id: string;
    cvd: string | null;
    sha256_preparado: string | null;
    sha256_firmado: string | null;
    sha256_byte_range: string | null;
    firmante_nombre: string | null;
    firmante_dni: string | null;
    nivel_confianza: string | null;
    naturaleza_firma: string | null;
    estado_verificacion_bd: string | null;
    estado_revocacion_bd: string | null;
    algoritmo_firma: string | null;
    proveedor_firma: string | null;
    certificado_emisor: string | null;
    certificado_serial: string | null;
    certificado_valido_desde: string | null;
    certificado_valido_hasta: string | null;
    fecha_sello_firma: string | null;
  } | null;
  competencia_firmante: {
    id_usuario_evaluado: string | null;
    dni_esperado: string | null;
    area_resolutiva_id: string | null;
    area_resolutiva_codigo: string | null;
    es_auditor_o_admin_excluido: boolean;
    facultad_despacho_vigente: boolean;
    politica_res_firmar_autorizada: boolean;
    detalle: string;
  };
  contexto_documental: {
    estado_documento: string;
    estado_resolucion: EstadoResolucionInstitucional;
    version_documental: number;
    sha256_preliminar: string | null;
    sha256_firmado_doc: string | null;
    cvd_doc: string | null;
    ultima_edicion_borrador_en: string | null;
    vinculos_actuacion_vigentes: number;
    firmas_historicas_expediente: number;
  };
}

export interface CapacidadesConstanciaActor {
  area_id: string | null;
  area_codigo: string | null;
  puede_redactar: boolean;
  puede_solicitar_verificacion: boolean;
  puede_autorizar_oficial: false;
  puede_firmar_oficial: false;
  puede_emitir_oficial: false;
  es_entorno_laboratorio: boolean;
  motivo_bloqueo_emision_oficial: string;
}

export type EstadoRevisionInformeTecnico =
  | 'BORRADOR'
  | 'PENDIENTE_REVISION'
  | 'OBSERVADA'
  | 'REVISION_CONFORME'
  | 'ANULADO';

export interface ReferenciaAnexoInforme {
  tipo: string;
  referencia: string;
  descripcion?: string | null;
}

export interface DatosInformeTecnico {
  unidad_revision_area_id?: string | null;
  procedimiento_codigo_ref?: string | null;
  antecedentes: string;
  documentos_evaluados: string[];
  analisis_tecnico: string;
  observaciones_tecnicas?: string | null;
  conclusiones: string;
  recomendaciones: string[];
  referencias_anexos: ReferenciaAnexoInforme[];
  limitacion_datos_academicos?: string | null;
}

export interface InformeTecnicoDetalle {
  documento_interno_id: string;
  codigo_trazabilidad: string;
  expediente_id: string | null;
  procedimiento_codigo_ref: string | null;
  unidad_revision_area_id: string | null;
  unidad_revision_codigo: string | null;
  unidad_revision_nombre: string | null;
  antecedentes: string;
  documentos_evaluados: string[];
  analisis_tecnico: string;
  observaciones_tecnicas: string | null;
  conclusiones: string;
  recomendaciones: string[];
  referencias_anexos: ReferenciaAnexoInforme[];
  limitacion_datos_academicos: string;
  estado_revision: EstadoRevisionInformeTecnico;
  version_documental: number;
  ultima_observacion: string | null;
  es_solo_laboratorio: boolean;
  motivo_bloqueo_oficial: string | null;
  revisado_por: string | null;
  revisado_por_nombre: string | null;
  revisado_en: string | null;
  actualizado_en: string;
}

export interface InformeTecnicoHistorialItem {
  historial_id: string;
  documento_interno_id: string;
  version_documental: number;
  tipo_evento: string;
  estado_anterior: string | null;
  estado_posterior: string;
  actor_usuario_id: string | null;
  actor_nombre: string | null;
  area_actor_id: string | null;
  area_actor_codigo: string | null;
  sha256_pdf: string | null;
  detalle: string | null;
  creado_en: string;
}

export interface CapacidadesInformeActor {
  area_id: string;
  area_codigo: string;
  puede_redactar: boolean;
  puede_revisar: boolean;
  puede_firmar_oficial: false;
  puede_emitir_oficial: false;
  es_entorno_laboratorio: boolean;
  motivo_bloqueo_oficial: string;
}

export interface SustentoAtencionExpediente {
  expediente_id: string;
  procedimiento_codigo_ref: string | null;
  requiere_atencion_tecnica: boolean;
  actuacion_atencion_registrada: boolean;
  tiene_asignacion_activa: boolean;
  custodia_legitima_area_actual: boolean;
  informe_sustento_valido: boolean;
  informe_principal: {
    documento_interno_id: string;
    asunto: string;
    estado_documento: string;
    estado_revision: EstadoRevisionInformeTecnico;
    version_documental: number;
    sha256_actual: string | null;
    creado_por: string;
    autor_nombre: string;
    revisado_por: string | null;
    revisado_por_nombre: string | null;
    fecha_creacion: string;
    vinculado_con_sha_vigente: boolean;
    vinculado_en_atencion: boolean;
    limitacion_datos_academicos: string | null;
  } | null;
  puede_registrar_atencion_provisional_lab: boolean;
  atencion_tecnica_completa_oficial: false;
  bloqueos: Array<{ codigo: string; detalle: string }>;
  dependencias_pendientes: string[];
}

export type AlineacionTextoDocumento = 'left' | 'center' | 'right' | 'justify';

export interface ContenidoEstructuradoDoc {
  type: 'doc';
  content: Array<Record<string, unknown>>;
}

export interface DatosPlantillaNsp {
  procedimiento_tupa?: string | null;
  fecha_citacion?: string | null;
  hora_citacion?: string | null;
  modalidad_citacion?: string | null;
  observacion_comision?: string | null;
}

export interface MemorandoInstitucional {
  documento_interno_id: string;
  tipo_documental_id: string;
  tipo_documental_codigo: string;
  tipo_documental_nombre: string;
  plantilla_codigo?: string;
  plantilla_version?: number;
  datos_nsp?: DatosPlantillaNsp | null;
  datos_oficio?: DatosOficio | null;
  oficio_detalle?: OficioDetalle | null;
  oficio_historial?: OficioHistorialItem[];
  datos_constancia?: DatosConstancia | null;
  constancia_detalle?: ConstanciaDetalle | null;
  constancia_historial?: ConstanciaHistorialItem[];
  datos_resolucion?: DatosResolucionInstitucional | null;
  resolucion_detalle?: ResolucionDetalle | null;
  resolucion_historial?: ResolucionHistorialItem[];
  datos_informe?: DatosInformeTecnico | null;
  informe_detalle?: InformeTecnicoDetalle | null;
  informe_historial?: InformeTecnicoHistorialItem[];
  area_emisora_id: string;
  area_emisora_nombre: string;
  area_emisora_codigo: string;
  sigla_emisor?: string | null;
  sigla_area_propuesta?: string | null;
  sigla_aprobada_oficial?: boolean;
  sigla_observaciones?: string | null;
  area_destinataria_id: string | null;
  area_destinataria_nombre: string | null;
  area_destinataria_codigo: string | null;
  expediente_id?: string | null;
  expediente_cut?: string | null;
  asunto: string;
  referencia?: string | null;
  cuerpo?: string;
  contenido_estructurado?: ContenidoEstructuradoDoc | null;
  remitente_cargo?: string | null;
  remitente_nombre?: string | null;
  destinatario_cargo?: string | null;
  destinatario_nombre?: string | null;
  creado_por: string;
  creado_por_nombre?: string | null;
  emitido_por?: string | null;
  emitido_por_nombre?: string | null;
  estado: EstadoDocumentoInterno;
  creado_en: string;
  actualizado_en: string;
  emitido_en?: string | null;
  firmado_en?: string | null;
  anio_fiscal?: number | null;
  numero_correlativo?: number | null;
  numero_documento?: string | null;
  clave_idempotencia?: string | null;
  sha256_preliminar?: string | null;
  sha256_contenido?: string | null;
  sha256_firmado?: string | null;
  cvd?: string | null;
  estado_entrega?: EstadoEntregaMemorando | null;
  enviado_en?: string | null;
  recibido_en?: string | null;
  acuse_en?: string | null;
  idempotente?: boolean;
}

export type EstadoEntregaMemorando = 'PUESTO_A_DISPOSICION' | 'RECIBIDO' | 'ACUSADO';

export interface EventoEntregaMemorandoDto {
  evento_entrega_id: string;
  entrega_id: string;
  documento_interno_id: string;
  tipo_evento:
    | 'EMISION_Y_ENVIO'
    | 'PUESTA_A_DISPOSICION'
    | 'LECTURA_DESTINATARIO'
    | 'RECEPCION_CONFIRMADA'
    | 'ACUSE_RECIBO'
    | 'REINTENTO_NOTIFICACION';
  actor_usuario_id: string;
  actor_nombre?: string | null;
  area_actor_id?: string | null;
  area_actor_nombre?: string | null;
  detalle: Record<string, unknown>;
  correlation_id: string;
  registrado_en: string;
}

export interface EntregaMemorandoDto {
  entrega_id: string;
  documento_interno_id: string;
  area_emisora_id: string;
  area_emisora_codigo: string;
  area_emisora_nombre: string;
  area_destinataria_id: string;
  area_destinataria_codigo: string;
  area_destinataria_nombre: string;
  estado_entrega: EstadoEntregaMemorando;
  enviado_por: string;
  enviado_por_nombre?: string | null;
  enviado_en: string;
  puesto_a_disposicion_en: string;
  recibido_por?: string | null;
  recibido_por_nombre?: string | null;
  recibido_en?: string | null;
  acuse_por?: string | null;
  acuse_por_nombre?: string | null;
  acuse_en?: string | null;
  observacion_recepcion?: string | null;
  outbox_evento_id?: string | null;
  eventos?: EventoEntregaMemorandoDto[];
}

export interface CapacidadesMemorandoActor {
  area_id: string | null;
  area_codigo: string | null;
  area_nombre: string | null;
  tipo_documental_codigo: 'MEM';
  puede_redactar: boolean;
  puede_revisar: boolean;
  puede_preparar_firma: boolean;
  puede_emitir_oficial: boolean;
  motivo_no_preparar_firma: string | null;
  sigla_documental: string | null;
  sigla_aprobada_oficial: boolean;
  motivo_bloqueo_sigla: string | null;
  bloqueado_por_gobernanza: boolean;
  firma_dnie_habilitada: boolean;
  emision_oficial_habilitada: boolean;
}

export interface CrearMemorandoBorradorPayload {
  area_emisora_id: string;
  area_destinataria_id: string;
  asunto: string;
  referencia?: string | null;
  cuerpo?: string;
  contenido_estructurado?: ContenidoEstructuradoDoc | null;
  remitente_cargo?: string | null;
  remitente_nombre?: string | null;
  destinatario_cargo?: string | null;
  destinatario_nombre?: string | null;
  expediente_id?: string | null;
  plantilla_codigo?: string;
  datos_nsp?: DatosPlantillaNsp | null;
}

export interface ActualizarMemorandoBorradorPayload {
  area_destinataria_id?: string | null;
  asunto?: string;
  referencia?: string | null;
  cuerpo?: string;
  contenido_estructurado?: ContenidoEstructuradoDoc | null;
  remitente_cargo?: string | null;
  remitente_nombre?: string | null;
  destinatario_cargo?: string | null;
  destinatario_nombre?: string | null;
  expediente_id?: string | null;
  plantilla_codigo?: string;
  datos_nsp?: DatosPlantillaNsp | null;
  datos_oficio?: DatosOficio | null;
  datos_constancia?: Partial<DatosConstancia> | null;
  datos_resolucion?: Partial<DatosResolucionInstitucional> | null;
  datos_informe?: Partial<DatosInformeTecnico> | null;
  version_esperada?: number | null;
  sha256_esperado?: string | null;
  actualizado_en_esperado?: string | null;
}

export interface PrepararParaFirmaPayload {
  confirmar_numeracion: true;
  sha256_esperado?: string | null;
  clave_idempotencia?: string;
}

export interface EstadoMecanismoFirmaMemorando {
  mecanismo_operativo: 'DISPONIBLE_LABORATORIO' | 'PENDIENTE_HARDWARE_LOCAL';
  lector_esperado: string;
  lector_fisico_en_servidor: false;
  pasarela_refirma_configurada: boolean;
  pasarela_refirma_estado: 'ESPECIFICACION_PROPUESTA_SIN_COMPONENTE_LOCAL';
  verificador_pades_activo: true;
  tabla_evidencia_m59_instalada: boolean;
  perfil_certificado_oficial_reniec: boolean;
  emision_oficial_habilitada: boolean;
  observaciones: string[];
}

export interface ContextoPreparacionFirmaMemorando {
  preparacion_id: string;
  documento_interno_id: string;
  numero_documento: string;
  cvd_reservado: string;
  cvd_estado_publico: 'INACTIVO_PENDIENTE_FIRMA_Y_EMISION';
  sha256_preparado_base: string;
  sha256_firmable_cvd: string;
  algoritmo_recomendado: 'SHA256withRSA';
  firmante_autorizado: {
    usuario_id: string;
    persona_id: string;
    dni: string;
    nombre_completo: string;
  };
  url_paquete_pdf: string;
  expira_en: string;
}

export interface EvidenciaFirmaDocumentoInternoDto {
  firma_documento_interno_id: string;
  documento_interno_id: string;
  cvd: string;
  cvd_estado_publico: 'INACTIVO_NO_EMITIDO' | 'ACTIVO_EMITIDO';
  firmante_nombre: string;
  firmante_dni: string;
  certificado_emisor: string;
  certificado_serial: string;
  certificado_thumbprint: string;
  certificado_valido_desde: string;
  certificado_valido_hasta: string;
  algoritmo_firma: string;
  proveedor_firma: string;
  nivel_confianza: 'OFICIAL_RENIEC' | 'LABORATORIO_NO_OFICIAL';
  naturaleza_firma: 'PADES_PDF' | 'DETACHED_CMS';
  estado_verificacion: string;
  estado_revocacion: string;
  sha256_preparado: string;
  sha256_firmado: string;
  sha256_byte_range: string | null;
  s3_bucket: string;
  s3_key: string;
  fecha_sello_firma: string;
}

export interface RegistrarFirmaDnieMemorandoPayload {
  preparacion_id: string;
  pdf_firmado_b64: string;
  proveedor?: 'DNIE_BIT4ID' | 'REFIRMA_LOCAL' | 'WINDOWS_SMARTCARD_KSP' | 'LAB_CRYPTO_TEST';
  clave_idempotencia?: string;
}

export interface FirmarLocalPadesMemorandoPayload {
  thumbprint?: string;
  clave_idempotencia?: string;
}

export interface RegistrarContingenciaEscaneadaPayload {
  pdf_escaneado_b64: string;
  motivo_contingencia: string;
  clave_idempotencia?: string;
}

export interface EvidenciaContingenciaEscaneadaDto {
  documento_interno_id: string;
  cvd: string;
  cvd_estado_publico: 'INACTIVO_NO_EMITIDO' | 'ACTIVO_EMITIDO';
  metodo_firma: 'FIRMA_FISICA_ESCANEADA';
  algoritmo_firma: 'ESCANEO_FISICO_PDF';
  motivo_contingencia: string;
  sha256_firmado: string;
  s3_bucket: string;
  s3_key: string;
  tamano_bytes: number;
}

export interface CancelarFirmaMemorandoPayload {
  preparacion_id?: string;
  codigo_evento:
    | 'DNIE_NO_INSERTADO'
    | 'LECTOR_NO_DETECTADO'
    | 'PIN_INCORRECTO'
    | 'FIRMA_CANCELADA_USUARIO'
    | 'COMPONENTE_NO_DISPONIBLE'
    | 'ERROR_FIRMADOR_LOCAL';
  detalle?: string;
}

export const memorandosKeys = {
  todos: ['memorandos'] as const,
  lista: (filtros?: { estado?: string }) => ['memorandos', 'lista', filtros] as const,
  recibidos: (filtros?: { area_id?: string; estado_entrega?: EstadoEntregaMemorando }) =>
    ['memorandos', 'recibidos', filtros] as const,
  detalle: (id: string) => ['memorandos', 'detalle', id] as const,
  entrega: (id: string) => ['memorandos', 'entrega', id] as const,
  capacidades: (params?: { area_id?: string; documento_id?: string }) =>
    ['memorandos', 'capacidades', params] as const,
  estadoMecanismoFirma: () => ['memorandos', 'firma', 'estado-mecanismo'] as const,
  evidenciaFirma: (id: string) => ['memorandos', 'firma', 'evidencia', id] as const,
};

const BASE_URL = '/api/v1/documentos/memorandos';

export const memorandosService = {
  async listar(filtros?: { estado?: string; limite?: number; offset?: number }): Promise<{
    total: number;
    registros: MemorandoInstitucional[];
  }> {
    const res = await apiClient.get<{ total: number; registros: MemorandoInstitucional[] }>(
      BASE_URL,
      { params: filtros },
    );
    return res.data;
  },

  async obtenerPorId(id: string): Promise<MemorandoInstitucional> {
    const res = await apiClient.get<MemorandoInstitucional>(`${BASE_URL}/borradores/${id}`);
    return res.data;
  },

  async obtenerCapacidades(params?: {
    area_id?: string;
    documento_id?: string;
  }): Promise<CapacidadesMemorandoActor> {
    const res = await apiClient.get<CapacidadesMemorandoActor>(`${BASE_URL}/capacidades`, {
      params,
    });
    return res.data;
  },

  async crearBorrador(payload: CrearMemorandoBorradorPayload): Promise<{
    mensaje: string;
    memorando: MemorandoInstitucional;
  }> {
    const res = await apiClient.post<{
      mensaje: string;
      memorando: MemorandoInstitucional;
    }>(`${BASE_URL}/borradores`, payload);
    return res.data;
  },

  async actualizarBorrador(
    id: string,
    payload: ActualizarMemorandoBorradorPayload,
  ): Promise<{
    mensaje: string;
    memorando: MemorandoInstitucional;
  }> {
    const res = await apiClient.put<{
      mensaje: string;
      memorando: MemorandoInstitucional;
    }>(`${BASE_URL}/borradores/${id}`, payload);
    return res.data;
  },

  async prepararParaFirma(
    id: string,
    payload: PrepararParaFirmaPayload,
    idempotencyKey: string,
  ): Promise<{
    mensaje: string;
    idempotente: boolean;
    memorando: MemorandoInstitucional;
  }> {
    const res = await apiClient.post<{
      mensaje: string;
      idempotente: boolean;
      memorando: MemorandoInstitucional;
    }>(`${BASE_URL}/borradores/${id}/preparar-firma`, payload, {
      headers: {
        'Idempotency-Key': idempotencyKey,
      },
    });
    return res.data;
  },

  async descargarVistaPreviaPdf(id: string): Promise<Blob> {
    const res = await apiClient.get(`${BASE_URL}/borradores/${id}/vista-previa-pdf`, {
      responseType: 'blob',
    });
    return res.data as Blob;
  },

  async descargarPdfPreparado(id: string): Promise<Blob> {
    const res = await apiClient.get(`${BASE_URL}/${id}/pdf-preparado`, {
      responseType: 'blob',
    });
    return res.data as Blob;
  },

  async obtenerEstadoMecanismoFirma(): Promise<EstadoMecanismoFirmaMemorando> {
    const res = await apiClient.get<EstadoMecanismoFirmaMemorando>(
      `${BASE_URL}/firma/estado-mecanismo`,
    );
    return res.data;
  },

  async prepararFirmaDnie(id: string): Promise<ContextoPreparacionFirmaMemorando> {
    const res = await apiClient.post<ContextoPreparacionFirmaMemorando>(
      `${BASE_URL}/${id}/firma/preparar`,
      {},
    );
    return res.data;
  },

  async registrarFirmaPdf(
    id: string,
    payload: RegistrarFirmaDnieMemorandoPayload,
    idempotencyKey?: string,
  ): Promise<{
    ok: boolean;
    idempotente: boolean;
    mensaje: string;
    memorando: MemorandoInstitucional;
    evidencia: EvidenciaFirmaDocumentoInternoDto;
  }> {
    const res = await apiClient.post<{
      ok: boolean;
      idempotente: boolean;
      mensaje: string;
      memorando: MemorandoInstitucional;
      evidencia: EvidenciaFirmaDocumentoInternoDto;
    }>(`${BASE_URL}/${id}/firma/registrar`, payload, {
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
    });
    return res.data;
  },

  async firmarLocalPades(
    id: string,
    payload: FirmarLocalPadesMemorandoPayload = {},
    idempotencyKey?: string,
  ): Promise<{
    ok: boolean;
    idempotente: boolean;
    mensaje: string;
    memorando: MemorandoInstitucional;
    evidencia: EvidenciaFirmaDocumentoInternoDto;
  }> {
    const res = await apiClient.post<{
      ok: boolean;
      idempotente: boolean;
      mensaje: string;
      memorando: MemorandoInstitucional;
      evidencia: EvidenciaFirmaDocumentoInternoDto;
    }>(`${BASE_URL}/${id}/firma/firmar-local-pades`, payload, {
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
      timeout: 120000,
    });
    return res.data;
  },

  async registrarContingenciaEscaneada(
    id: string,
    payload: RegistrarContingenciaEscaneadaPayload,
    idempotencyKey?: string,
  ): Promise<{
    ok: boolean;
    idempotente: boolean;
    mensaje: string;
    memorando: MemorandoInstitucional;
    evidencia: EvidenciaContingenciaEscaneadaDto;
  }> {
    const res = await apiClient.post<{
      ok: boolean;
      idempotente: boolean;
      mensaje: string;
      memorando: MemorandoInstitucional;
      evidencia: EvidenciaContingenciaEscaneadaDto;
    }>(`${BASE_URL}/${id}/firma/contingencia-escaneada`, payload, {
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
      timeout: 60000,
    });
    return res.data;
  },

  async registrarCancelacionFirma(
    id: string,
    payload: CancelarFirmaMemorandoPayload,
  ): Promise<{
    registrado: boolean;
    estado_documento: string;
    correlativo_preservado: number | null;
  }> {
    const res = await apiClient.post<{
      registrado: boolean;
      estado_documento: string;
      correlativo_preservado: number | null;
    }>(`${BASE_URL}/${id}/firma/cancelar`, payload);
    return res.data;
  },

  async obtenerEvidenciaFirma(id: string): Promise<EvidenciaFirmaDocumentoInternoDto> {
    const res = await apiClient.get<EvidenciaFirmaDocumentoInternoDto>(
      `${BASE_URL}/${id}/firma/evidencia`,
    );
    return res.data;
  },

  async descargarPdfFirmado(id: string, signal?: AbortSignal): Promise<Blob> {
    const res = await apiClient.get(`${BASE_URL}/${id}/pdf-firmado`, {
      responseType: 'blob',
      signal,
    });
    return res.data as Blob;
  },

  async listarRecibidos(filtros?: {
    area_id?: string;
    estado_entrega?: EstadoEntregaMemorando;
    limite?: number;
    offset?: number;
  }): Promise<{
    total: number;
    registros: MemorandoInstitucional[];
  }> {
    const res = await apiClient.get<{ total: number; registros: MemorandoInstitucional[] }>(
      `${BASE_URL}/recibidos`,
      { params: filtros },
    );
    return res.data;
  },

  async emitirOficialmente(
    id: string,
    payload: { confirmar_emision: true; sha256_firmado_esperado?: string | null },
    idempotencyKey: string,
  ): Promise<{
    ok: boolean;
    idempotente: boolean;
    mensaje: string;
    memorando: MemorandoInstitucional;
    entrega: EntregaMemorandoDto;
    outbox_evento_id: string | null;
  }> {
    const res = await apiClient.post<{
      ok: boolean;
      idempotente: boolean;
      mensaje: string;
      memorando: MemorandoInstitucional;
      entrega: EntregaMemorandoDto;
      outbox_evento_id: string | null;
    }>(`${BASE_URL}/${id}/emitir`, payload, {
      headers: { 'Idempotency-Key': idempotencyKey },
    });
    return res.data;
  },

  async obtenerEntrega(id: string): Promise<EntregaMemorandoDto> {
    const res = await apiClient.get<EntregaMemorandoDto>(`${BASE_URL}/${id}/entrega`);
    return res.data;
  },

  async confirmarRecepcion(
    id: string,
    observacion?: string | null,
  ): Promise<{ ok: boolean; idempotente: boolean; entrega: EntregaMemorandoDto }> {
    const res = await apiClient.post<{
      ok: boolean;
      idempotente: boolean;
      entrega: EntregaMemorandoDto;
    }>(`${BASE_URL}/${id}/entrega/recepcion`, { observacion: observacion ?? null });
    return res.data;
  },

  async registrarAcuse(
    id: string,
    observacion?: string | null,
  ): Promise<{ ok: boolean; idempotente: boolean; entrega: EntregaMemorandoDto }> {
    const res = await apiClient.post<{
      ok: boolean;
      idempotente: boolean;
      entrega: EntregaMemorandoDto;
    }>(`${BASE_URL}/${id}/entrega/acuse`, { observacion: observacion ?? null });
    return res.data;
  },
};

export function useListarMemorandos(filtros?: { estado?: string }): UseQueryResult<{
  total: number;
  registros: MemorandoInstitucional[];
}> {
  return useQuery({
    queryKey: memorandosKeys.lista(filtros),
    queryFn: () => memorandosService.listar(filtros),
    staleTime: 1000 * 30,
  });
}

export function useObtenerMemorando(id?: string): UseQueryResult<MemorandoInstitucional> {
  return useQuery({
    queryKey: memorandosKeys.detalle(id ?? ''),
    queryFn: () => memorandosService.obtenerPorId(id!),
    enabled: Boolean(id),
  });
}

export function useCapacidadesMemorando(params?: {
  area_id?: string;
  documento_id?: string;
}): UseQueryResult<CapacidadesMemorandoActor> {
  return useQuery({
    queryKey: memorandosKeys.capacidades(params),
    queryFn: () => memorandosService.obtenerCapacidades(params),
    enabled: Boolean(params?.area_id || params?.documento_id),
    staleTime: 1000 * 30,
  });
}

export function useCrearMemorandoBorrador(): UseMutationResult<
  { mensaje: string; memorando: MemorandoInstitucional },
  ApiHttpError,
  CrearMemorandoBorradorPayload
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload) => memorandosService.crearBorrador(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: memorandosKeys.todos });
    },
  });
}

export function useActualizarMemorandoBorrador(
  id: string,
): UseMutationResult<
  { mensaje: string; memorando: MemorandoInstitucional },
  ApiHttpError,
  ActualizarMemorandoBorradorPayload
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload) => memorandosService.actualizarBorrador(id, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: memorandosKeys.todos });
      void queryClient.invalidateQueries({ queryKey: memorandosKeys.detalle(id) });
      void queryClient.invalidateQueries({ queryKey: ['motor-documental'] });
      void queryClient.invalidateQueries({ queryKey: ['motor-documental', 'oficios', 'historial', id] });
      void queryClient.invalidateQueries({ queryKey: ['motor-documental', 'constancias', 'historial', id] });
    },
  });
}

export function usePrepararMemorandoParaFirma(
  id: string,
): UseMutationResult<
  { mensaje: string; idempotente: boolean; memorando: MemorandoInstitucional },
  ApiHttpError,
  { payload: PrepararParaFirmaPayload; idempotencyKey: string }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ payload, idempotencyKey }) =>
      memorandosService.prepararParaFirma(id, payload, idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: memorandosKeys.todos });
      void queryClient.invalidateQueries({ queryKey: memorandosKeys.detalle(id) });
    },
  });
}

export function useEstadoMecanismoFirma(
  enabled = true,
): UseQueryResult<EstadoMecanismoFirmaMemorando> {
  return useQuery({
    queryKey: memorandosKeys.estadoMecanismoFirma(),
    queryFn: () => memorandosService.obtenerEstadoMecanismoFirma(),
    enabled,
    staleTime: 1000 * 60,
  });
}

export function useEvidenciaFirmaMemorando(
  id?: string,
  enabled = false,
): UseQueryResult<EvidenciaFirmaDocumentoInternoDto> {
  return useQuery({
    queryKey: memorandosKeys.evidenciaFirma(id ?? ''),
    queryFn: () => memorandosService.obtenerEvidenciaFirma(id!),
    enabled: Boolean(id) && enabled,
    retry: false,
  });
}

export function usePrepararPaqueteFirmaDnie(
  id: string,
): UseMutationResult<ContextoPreparacionFirmaMemorando, ApiHttpError, void> {
  return useMutation({
    mutationFn: () => memorandosService.prepararFirmaDnie(id),
  });
}

export function useFirmarMemorandoLocalPades(
  id: string,
): UseMutationResult<
  {
    ok: boolean;
    idempotente: boolean;
    mensaje: string;
    memorando: MemorandoInstitucional;
    evidencia: EvidenciaFirmaDocumentoInternoDto;
  },
  ApiHttpError,
  { payload?: FirmarLocalPadesMemorandoPayload; idempotencyKey?: string }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ payload, idempotencyKey }) =>
      memorandosService.firmarLocalPades(id, payload ?? {}, idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: memorandosKeys.todos });
    },
  });
}

export function useRegistrarContingenciaFirmaEscaneada(
  id: string,
): UseMutationResult<
  {
    ok: boolean;
    idempotente: boolean;
    mensaje: string;
    memorando: MemorandoInstitucional;
    evidencia: EvidenciaContingenciaEscaneadaDto;
  },
  ApiHttpError,
  { payload: RegistrarContingenciaEscaneadaPayload; idempotencyKey?: string }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ payload, idempotencyKey }) =>
      memorandosService.registrarContingenciaEscaneada(id, payload, idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: memorandosKeys.todos });
    },
  });
}

export function useRegistrarCancelacionFirma(
  id: string,
): UseMutationResult<
  {
    registrado: boolean;
    estado_documento: string;
    correlativo_preservado: number | null;
  },
  ApiHttpError,
  CancelarFirmaMemorandoPayload
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload) => memorandosService.registrarCancelacionFirma(id, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: memorandosKeys.detalle(id) });
    },
  });
}

export function useListarMemorandosRecibidos(
  filtros?: { area_id?: string; estado_entrega?: EstadoEntregaMemorando },
  enabled = true,
): UseQueryResult<{
  total: number;
  registros: MemorandoInstitucional[];
}> {
  return useQuery({
    queryKey: memorandosKeys.recibidos(filtros),
    queryFn: () => memorandosService.listarRecibidos(filtros),
    enabled,
    staleTime: 1000 * 30,
  });
}

export function useDetalleEntregaMemorando(
  id?: string,
  enabled = false,
): UseQueryResult<EntregaMemorandoDto> {
  return useQuery({
    queryKey: memorandosKeys.entrega(id ?? ''),
    queryFn: () => memorandosService.obtenerEntrega(id!),
    enabled: Boolean(id) && enabled,
    retry: false,
  });
}

export function useEmitirMemorandoOficial(
  id: string,
): UseMutationResult<
  {
    ok: boolean;
    idempotente: boolean;
    mensaje: string;
    memorando: MemorandoInstitucional;
    entrega: EntregaMemorandoDto;
    outbox_evento_id: string | null;
  },
  ApiHttpError,
  { sha256_firmado_esperado?: string | null; idempotencyKey: string }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ sha256_firmado_esperado, idempotencyKey }) =>
      memorandosService.emitirOficialmente(
        id,
        { confirmar_emision: true, sha256_firmado_esperado },
        idempotencyKey,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: memorandosKeys.todos });
      void queryClient.invalidateQueries({ queryKey: memorandosKeys.detalle(id) });
      void queryClient.invalidateQueries({ queryKey: memorandosKeys.entrega(id) });
    },
  });
}

export function useConfirmarRecepcionMemorando(
  id: string,
): UseMutationResult<
  { ok: boolean; idempotente: boolean; entrega: EntregaMemorandoDto },
  ApiHttpError,
  { observacion?: string | null }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ observacion }) => memorandosService.confirmarRecepcion(id, observacion),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: memorandosKeys.todos });
      void queryClient.invalidateQueries({ queryKey: memorandosKeys.detalle(id) });
      void queryClient.invalidateQueries({ queryKey: memorandosKeys.entrega(id) });
    },
  });
}

export function useRegistrarAcuseMemorando(
  id: string,
): UseMutationResult<
  { ok: boolean; idempotente: boolean; entrega: EntregaMemorandoDto },
  ApiHttpError,
  { observacion?: string | null }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ observacion }) => memorandosService.registrarAcuse(id, observacion),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: memorandosKeys.todos });
      void queryClient.invalidateQueries({ queryKey: memorandosKeys.detalle(id) });
      void queryClient.invalidateQueries({ queryKey: memorandosKeys.entrega(id) });
    },
  });
}
