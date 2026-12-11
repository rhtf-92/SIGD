import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';
import { apiClient } from '../api/client';
import {
  memorandosKeys,
  type CapacidadesConstanciaActor,
  type CapacidadesOficioActor,
  type CapacidadesResolucionActor,
  type ConstanciaDetalle,
  type ConstanciaHistorialItem,
  type ConsultaTesoreriaConstancia,
  type ContenidoEstructuradoDoc,
  type DatosConstancia,
  type DatosOficio,
  type DatosPlantillaNsp,
  type DatosResolucionInstitucional,
  type EstadoDocumentoInterno,
  type MemorandoInstitucional,
  type OficioDetalle,
  type OficioHistorialItem,
  type CapacidadesInformeActor,
  type DatosInformeTecnico,
  type EvidenciaFirmaResolucion,
  type InformeTecnicoDetalle,
  type InformeTecnicoHistorialItem,
  type PrevalidacionFirmaResolucion,
  type SustentoAtencionExpediente,
  type ResolucionDetalle,
  type ResolucionHistorialItem,
} from './memorandos.service';

export interface PlantillaDocumentalDisponibleDto {
  codigo: string;
  version: number;
  etiqueta_ui: string;
  subtitulo_encabezado: string;
  especialidad: 'GENERAL' | 'NSP';
  es_predeterminada: boolean;
  aprobado_oficial: boolean;
  laboratorio_solo: boolean;
}

export interface ConfiguracionTipoDocumentoDto {
  tipo_documental_id: string;
  codigo: string;
  nombre: string;
  estado_implementacion: 'OPERATIVO' | 'EN_DISENO' | 'SOLO_EXPEDIENTE';
  es_operativo: boolean;
  vigente: boolean;
  plantilla_codigo: string;
  plantillas_disponibles?: PlantillaDocumentalDisponibleDto[];
  campos_requeridos: string[];
  firma_requerida: boolean;
  requiere_numeracion: boolean;
  flujo_aprobacion: string;
  admite_autonomo: boolean;
  requiere_expediente: boolean;
  admite_expediente: boolean;
  entrega_tipo: 'INTERNA' | 'EXTERNA' | 'MIXTA';
  estados_permitidos: string[];
  formato_numeracion: string | null;
  prefijo_titulo_pdf: string;
  subtitulo_pdf: string;
  aprobado_oficial: boolean;
  observaciones: string | null;
  puede_redactar_en_area?: boolean;
  puede_preparar_o_emitir?: boolean;
}

export interface ReglaActuacionRutaDocDto {
  accion_rutadoc: string;
  tipo_documental_id: string;
  tipo_documental_codigo: string;
  tipo_documental_nombre: string;
  es_operativo: boolean;
  firma_requerida: boolean;
  requiere_numeracion: boolean;
  modo_sustento: 'OBLIGATORIO' | 'OPCIONAL' | 'NO_REQUIERE';
  exige_estado_minimo: string;
  aprobado_oficial: boolean;
}

export interface VinculoActuacionDocumentalDto {
  vinculo_actuacion_id: string;
  documento_interno_id: string;
  expediente_id: string;
  accion_rutadoc: string;
  movimiento_id: string | null;
  movimiento_fecha_hora: string | null;
  estado_documento_al_vincular: string;
  sha256_documento: string | null;
  observacion: string | null;
  creado_en: string;
}

export interface DocumentoExpedienteResumenDto {
  documento_interno_id: string;
  tipo_documental_id: string;
  tipo_documental_codigo: string;
  tipo_documental_nombre: string;
  firma_requerida: boolean;
  requiere_numeracion: boolean;
  area_emisora_id: string;
  area_emisora_codigo: string;
  area_emisora_nombre: string;
  area_destinataria_id: string;
  area_destinataria_codigo: string;
  area_destinataria_nombre: string;
  asunto: string;
  estado: EstadoDocumentoInterno;
  numero_documento: string | null;
  cvd: string | null;
  sha256_preliminar: string | null;
  sha256_firmado: string | null;
  creado_en: string;
  emitido_en: string | null;
  creado_por_nombre?: string | null;
  version_documental?: number | null;
  estado_revision?: string | null;
  vinculos_actuacion: VinculoActuacionDocumentalDto[];
}

export interface ContextoDocumentalExpedienteDto {
  expediente: {
    expediente_id: string;
    codigo_expediente: string;
    asunto: string;
    estado_actual: string;
    area_actual_id: string | null;
    area_actual_codigo: string | null;
    area_actual_nombre: string | null;
    tupa_codigo: string | null;
    tupa_denominacion: string | null;
    unidad_responsable_id: string | null;
    unidad_resolutiva_id: string | null;
    vinculado_tupa: boolean;
  };
  diagnostico_actor: {
    id_usuario: string;
    roles: string[];
    custodia_activa: boolean;
    encargatura_activa: boolean;
    motivos_bloqueo_actuacion: Array<{
      actuacion: string;
      visible: boolean;
      habilitado: boolean;
      codigo: string | null;
      motivo: string;
    }>;
  };
  reglas_actuacion: Record<string, ReglaActuacionRutaDocDto[]>;
  tipos_permitidos_area: ConfiguracionTipoDocumentoDto[];
  documentos_vinculados: DocumentoExpedienteResumenDto[];
  sustento_atencion?: SustentoAtencionExpediente | null;
  migracion_m61_instalada: boolean;
}

export interface ExpedienteBusquedaItem {
  expediente_id: string;
  codigo_expediente: string;
  numero: string;
  estado_actual: string;
  area_actual_id: string | null;
  area_actual_codigo: string | null;
  area_actual_nombre: string | null;
  tupa_codigo?: string | null;
  tupa_denominacion: string | null;
  solicitante_persona_id?: string | null;
  solicitante_nombre?: string | null;
  solicitante_dni?: string | null;
  programa_estudio_id?: string | null;
  programa_estudio_nombre?: string | null;
  fecha_radicacion: string;
}

export interface ProgramaEstudioConstanciaItem {
  programa_id: string;
  codigo: string;
  nombre_oficial: string;
  nivel_formacion: string | null;
  area_coordinacion_id: string | null;
}

export interface ResponsableUnidadOrganicaDto {
  usuario_id: string;
  nombre_completo: string;
  cargo: string;
  fuente: string;
}

export interface FirmanteUnidadOrganicaDto {
  usuario_id: string;
  nombre_completo: string;
  cargo_o_fuente: string;
}

export interface UnidadEmisoraDto {
  area_id: string;
  codigo: string;
  nombre: string;
  tipo_unidad: string;
  sigla_documental: string | null;
  aprobado_oficial: boolean | null;
  actor_habilitado_emisor: boolean;
  sigla_aprobada_oficial: boolean;
  cargo_actor_actual: string | null;
  responsable_oficial_vigente: ResponsableUnidadOrganicaDto | null;
  firmantes_habilitados: FirmanteUnidadOrganicaDto[];
  actor_es_firmante_en_area: boolean;
}

export interface CrearDocumentoInstitucionalPayload {
  tipo_documental_codigo: string;
  area_emisora_id: string;
  area_destinataria_id?: string | null;
  asunto: string;
  referencia?: string | null;
  cuerpo?: string;
  contenido_estructurado?: ContenidoEstructuradoDoc | null;
  remitente_cargo?: string | null;
  remitente_nombre?: string | null;
  destinatario_cargo?: string | null;
  destinatario_nombre?: string | null;
  expediente_id?: string | null;
  documento_origen_id?: string | null;
  plantilla_codigo?: string;
  datos_nsp?: DatosPlantillaNsp | null;
  datos_oficio?: DatosOficio | null;
  datos_constancia?: DatosConstancia | null;
  datos_resolucion?: DatosResolucionInstitucional | null;
  datos_informe?: DatosInformeTecnico | null;
}

export interface VistaPreviaEnVivoPayload {
  documento_interno_id?: string | null;
  tipo_documental_codigo: string;
  plantilla_codigo?: string;
  datos_nsp?: DatosPlantillaNsp | null;
  datos_oficio?: DatosOficio | null;
  datos_constancia?: Partial<DatosConstancia> | null;
  datos_resolucion?: Partial<DatosResolucionInstitucional> | null;
  datos_informe?: Partial<DatosInformeTecnico> | null;
  area_emisora_id: string;
  area_destinataria_id?: string | null;
  expediente_id?: string | null;
  asunto: string;
  referencia?: string | null;
  cuerpo: string;
  contenido_estructurado?: ContenidoEstructuradoDoc | null;
  remitente_cargo?: string | null;
  remitente_nombre?: string | null;
  destinatario_cargo?: string | null;
  destinatario_nombre?: string | null;
}

export interface ReglaRespuestaDocumentalDto {
  tipoOrigen: string;
  tiposPermitidos: string[];
  tipoRecomendado: string;
  tituloRegla: string;
  descripcionRegla: string;
  prefijoAsunto: string;
  plantillaCuerpo: string;
}

const BASE_MOTOR_URL = '/api/v1/documentos/institucionales';

function resolverUrlMotor(ruta: string): string {
  return new URL(
    ruta,
    new URL(apiClient.defaults.baseURL || '/', window.location.origin),
  ).href;
}

export const motorDocumentalKeys = {
  todos: ['motor-documental'] as const,
  catalogo: (areaId?: string) => ['motor-documental', 'catalogo', areaId ?? 'global'] as const,
  reglasRespuesta: (tipoOrigen?: string) =>
    ['motor-documental', 'reglas-respuesta', tipoOrigen ?? 'ALL'] as const,
  unidadesEmisoras: ['motor-documental', 'unidades-emisoras'] as const,
  lista: (filtros?: Record<string, unknown>) => ['motor-documental', 'lista', filtros ?? {}] as const,
  buscarExp: (q: string) => ['motor-documental', 'expedientes-buscar', q] as const,
  contextoExp: (expedienteId: string) => ['motor-documental', 'contexto-expediente', expedienteId] as const,
};

export const motorDocumentalService = {
  async obtenerUnidadesEmisoras(): Promise<UnidadEmisoraDto[]> {
    const res = await apiClient.get<{ registros: UnidadEmisoraDto[] }>(
      `${BASE_MOTOR_URL}/unidades-emisoras`,
    );
    return res.data.registros ?? [];
  },

  async obtenerCatalogo(areaId?: string): Promise<{
    migracion_m61_instalada: boolean;
    tipos: ConfiguracionTipoDocumentoDto[];
  }> {
    const res = await apiClient.get<{
      migracion_m61_instalada: boolean;
      tipos: ConfiguracionTipoDocumentoDto[];
    }>(`${BASE_MOTOR_URL}/catalogo`, {
      params: areaId ? { area_id: areaId } : undefined,
    });
    return res.data;
  },

  async obtenerReglasRespuesta(
    tipoOrigen?: string,
  ): Promise<{ regla?: ReglaRespuestaDocumentalDto; reglas?: ReglaRespuestaDocumentalDto[] }> {
    const res = await apiClient.get<{
      regla?: ReglaRespuestaDocumentalDto;
      reglas?: ReglaRespuestaDocumentalDto[];
    }>(`${BASE_MOTOR_URL}/reglas-respuesta`, {
      params: tipoOrigen ? { tipoOrigen } : undefined,
    });
    return res.data;
  },

  async listarDocumentos(
    filtros?: {
      estado?: string;
      tipo_documental_codigo?: string;
      alcance?: 'TODOS' | 'AUTONOMOS' | 'EXPEDIENTE';
      expediente_id?: string;
      q?: string;
      limite?: number;
      offset?: number;
    },
    signal?: AbortSignal,
  ): Promise<{ total: number; registros: MemorandoInstitucional[] }> {
    const res = await apiClient.get<{ total: number; registros: MemorandoInstitucional[] }>(
      resolverUrlMotor(BASE_MOTOR_URL),
      { params: filtros, signal },
    );
    return res.data;
  },

  async buscarExpedientesPorCut(q: string): Promise<ExpedienteBusquedaItem[]> {
    const res = await apiClient.get<{ registros: ExpedienteBusquedaItem[] }>(
      `${BASE_MOTOR_URL}/expedientes-buscar`,
      { params: { q } },
    );
    return res.data.registros ?? [];
  },

  async crearBorrador(payload: CrearDocumentoInstitucionalPayload): Promise<{
    mensaje: string;
    documento: MemorandoInstitucional;
    memorando: MemorandoInstitucional;
  }> {
    const res = await apiClient.post<{
      mensaje: string;
      documento: MemorandoInstitucional;
      memorando: MemorandoInstitucional;
    }>(BASE_MOTOR_URL, payload);
    return res.data;
  },

  async consolidarSinFirma(
    id: string,
    payload: { sha256_esperado?: string | null },
    idempotencyKey: string,
  ): Promise<{
    ok: boolean;
    idempotente: boolean;
    mensaje: string;
    documento: MemorandoInstitucional;
    memorando: MemorandoInstitucional;
  }> {
    const res = await apiClient.post<{
      ok: boolean;
      idempotente: boolean;
      mensaje: string;
      documento: MemorandoInstitucional;
      memorando: MemorandoInstitucional;
    }>(`${BASE_MOTOR_URL}/${id}/consolidar`, payload, {
      headers: { 'Idempotency-Key': idempotencyKey },
    });
    return res.data;
  },

  async obtenerContextoExpediente(
    expedienteId: string,
    signal?: AbortSignal,
  ): Promise<ContextoDocumentalExpedienteDto> {
    const res = await apiClient.get<ContextoDocumentalExpedienteDto>(
      resolverUrlMotor(`/api/v1/expedientes/${encodeURIComponent(expedienteId)}/contexto-documental`),
      { signal },
    );
    return res.data;
  },

  async vincularAExpediente(
    documentoId: string,
    payload: { expediente_id: string; accion_rutadoc?: string; observacion?: string },
  ): Promise<{ ok: boolean; mensaje: string; documento: MemorandoInstitucional }> {
    const res = await apiClient.post<{ ok: boolean; mensaje: string; documento: MemorandoInstitucional }>(
      `${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/vincular-expediente`,
      payload,
    );
    return res.data;
  },

  async obtenerVistaPreviaPdfEnVivo(
    payload: VistaPreviaEnVivoPayload,
    signal?: AbortSignal,
  ): Promise<Blob> {
    const res = await apiClient.post(`${BASE_MOTOR_URL}/vista-previa-pdf`, payload, {
      responseType: 'blob',
      signal,
    });
    return res.data as Blob;
  },

  async descargarVistaPreviaPdfCongelado(documentoId: string, signal?: AbortSignal): Promise<Blob> {
    const res = await apiClient.get(
      `${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/vista-previa-pdf`,
      {
        responseType: 'blob',
        signal,
      },
    );
    return res.data as Blob;
  },

  async descargarPdfProvisional(documentoId: string): Promise<{ blob: Blob; sha256?: string }> {
    const res = await apiClient.get(
      `${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/pdf?descargar=1`,
      {
        responseType: 'blob',
      },
    );
    const sha256 =
      typeof res.headers?.['x-content-sha256'] === 'string'
        ? res.headers['x-content-sha256']
        : undefined;
    return { blob: res.data as Blob, sha256 };
  },

  async obtenerCapacidadesOficio(areaId?: string): Promise<CapacidadesOficioActor> {
    const res = await apiClient.get<CapacidadesOficioActor>(
      `${BASE_MOTOR_URL}/oficios/capacidades`,
      { params: areaId ? { area_id: areaId } : undefined },
    );
    return res.data;
  },

  async obtenerHistorialOficio(documentoId: string): Promise<{
    documento_interno_id: string;
    estado: EstadoDocumentoInterno;
    numero_documento: string | null;
    detalle: OficioDetalle | null;
    historial: OficioHistorialItem[];
    capacidades_oficio: CapacidadesOficioActor;
  }> {
    const res = await apiClient.get<{
      documento_interno_id: string;
      estado: EstadoDocumentoInterno;
      numero_documento: string | null;
      detalle: OficioDetalle | null;
      historial: OficioHistorialItem[];
      capacidades_oficio: CapacidadesOficioActor;
    }>(`${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/oficio/historial`);
    return res.data;
  },

  async enviarOficioARevision(
    documentoId: string,
    observacion?: string,
  ): Promise<{ ok: boolean; mensaje: string; documento: MemorandoInstitucional }> {
    const res = await apiClient.post<{
      ok: boolean;
      mensaje: string;
      documento: MemorandoInstitucional;
    }>(`${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/oficio/enviar-revision`, {
      observacion: observacion || null,
    });
    return res.data;
  },

  async devolverOficioABorrador(
    documentoId: string,
    observacion: string,
  ): Promise<{ ok: boolean; mensaje: string; documento: MemorandoInstitucional }> {
    const res = await apiClient.post<{
      ok: boolean;
      mensaje: string;
      documento: MemorandoInstitucional;
    }>(`${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/oficio/devolver-borrador`, {
      observacion,
    });
    return res.data;
  },

  async prepararFirmaLabOficio(
    documentoId: string,
    payload: { confirmar_numeracion: true; sha256_esperado?: string | null },
    idempotencyKey: string,
  ): Promise<{ ok: boolean; mensaje: string; documento: MemorandoInstitucional }> {
    const res = await apiClient.post<{
      ok: boolean;
      mensaje: string;
      documento: MemorandoInstitucional;
    }>(`${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/oficio/preparar-firma-laboratorio`, payload, {
      headers: { 'Idempotency-Key': idempotencyKey },
    });
    return res.data;
  },

  async emitirLaboratorioOficio(
    documentoId: string,
    payload: { confirmar_emision_laboratorio: true; sha256_esperado?: string | null; observacion?: string | null },
    idempotencyKey: string,
  ): Promise<{ ok: boolean; idempotente: boolean; emision_sintetica_lab: boolean; mensaje: string; documento: MemorandoInstitucional }> {
    const res = await apiClient.post<{
      ok: boolean;
      idempotente: boolean;
      emision_sintetica_lab: boolean;
      mensaje: string;
      documento: MemorandoInstitucional;
    }>(`${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/oficio/emitir-laboratorio`, payload, {
      headers: { 'Idempotency-Key': idempotencyKey },
    });
    return res.data;
  },

  async prepararRemisionOficio(
    documentoId: string,
    payload: {
      estado_remision: 'PREPARADA_INTERNA' | 'PREPARADA_EXTERNA';
      canal_remision_previsto: string;
      observacion_remision?: string | null;
    },
  ): Promise<{ ok: boolean; mensaje: string; detalle: OficioDetalle; documento: MemorandoInstitucional }> {
    const res = await apiClient.post<{
      ok: boolean;
      mensaje: string;
      detalle: OficioDetalle;
      documento: MemorandoInstitucional;
    }>(`${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/oficio/preparar-remision`, payload);
    return res.data;
  },

  async obtenerCapacidadesConstancia(areaId?: string): Promise<CapacidadesConstanciaActor> {
    const res = await apiClient.get<CapacidadesConstanciaActor>(
      `${BASE_MOTOR_URL}/constancias/capacidades`,
      { params: areaId ? { area_id: areaId } : undefined },
    );
    return res.data;
  },

  async listarProgramasConstancia(): Promise<ProgramaEstudioConstanciaItem[]> {
    const res = await apiClient.get<{ registros: ProgramaEstudioConstanciaItem[] }>(
      `${BASE_MOTOR_URL}/constancias/programas`,
    );
    return res.data.registros ?? [];
  },

  async consultarTesoreriaPreviaConstancia(params: {
    expediente_id?: string;
    dni?: string;
  }): Promise<ConsultaTesoreriaConstancia> {
    const res = await apiClient.get<ConsultaTesoreriaConstancia>(
      `${BASE_MOTOR_URL}/constancias/tesoreria`,
      { params },
    );
    return res.data;
  },

  async obtenerHistorialConstancia(documentoId: string): Promise<{
    documento_interno_id: string;
    estado: EstadoDocumentoInterno;
    numero_documento: string | null;
    detalle: ConstanciaDetalle | null;
    historial: ConstanciaHistorialItem[];
    capacidades_constancia: CapacidadesConstanciaActor;
  }> {
    const res = await apiClient.get<{
      documento_interno_id: string;
      estado: EstadoDocumentoInterno;
      numero_documento: string | null;
      detalle: ConstanciaDetalle | null;
      historial: ConstanciaHistorialItem[];
      capacidades_constancia: CapacidadesConstanciaActor;
    }>(`${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/constancia/historial`);
    return res.data;
  },

  async refrescarConsultaTesoreriaConstancia(
    documentoId: string,
  ): Promise<{ ok: boolean; consulta_tesoreria: ConsultaTesoreriaConstancia; documento: MemorandoInstitucional }> {
    const res = await apiClient.post<{
      ok: boolean;
      consulta_tesoreria: ConsultaTesoreriaConstancia;
      documento: MemorandoInstitucional;
    }>(`${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/constancia/consultar-tesoreria`, {});
    return res.data;
  },

  async solicitarVerificacionConstancia(
    documentoId: string,
    observacion?: string,
  ): Promise<{ ok: boolean; mensaje: string; documento: MemorandoInstitucional }> {
    const res = await apiClient.post<{ ok: boolean; mensaje: string; documento: MemorandoInstitucional }>(
      `${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/constancia/solicitar-verificacion`,
      { observacion: observacion || null },
    );
    return res.data;
  },

  async devolverConstanciaABorrador(
    documentoId: string,
    observacion: string,
  ): Promise<{ ok: boolean; mensaje: string; documento: MemorandoInstitucional }> {
    const res = await apiClient.post<{ ok: boolean; mensaje: string; documento: MemorandoInstitucional }>(
      `${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/constancia/devolver-borrador`,
      { observacion },
    );
    return res.data;
  },

  async registrarVerificacionAreaConstancia(
    documentoId: string,
    codigoDependencia: string,
    payload: {
      estado_verificacion: 'CONFORME' | 'CON_OBSERVACION' | 'NO_CONFORME';
      resultado_detalle: string;
      evidencia_tipo: string;
      evidencia_referencia: string;
      documento_adjunto_id?: string | null;
    },
  ): Promise<{ ok: boolean; mensaje: string; documento: MemorandoInstitucional }> {
    const res = await apiClient.post<{ ok: boolean; mensaje: string; documento: MemorandoInstitucional }>(
      `${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/constancia/verificaciones/${encodeURIComponent(codigoDependencia)}`,
      payload,
    );
    return res.data;
  },

  async solicitarAutorizacionConstancia(
    documentoId: string,
    observacion?: string,
  ): Promise<{ ok: boolean; mensaje: string; documento: MemorandoInstitucional }> {
    const res = await apiClient.post<{ ok: boolean; mensaje: string; documento: MemorandoInstitucional }>(
      `${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/constancia/solicitar-autorizacion`,
      { observacion: observacion || null },
    );
    return res.data;
  },

  async intentarEmisionOficialConstancia(
    documentoId: string,
    observacion?: string,
  ): Promise<never> {
    const res = await apiClient.post<never>(
      `${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/constancia/intentar-emision-oficial`,
      { observacion: observacion || null },
    );
    return res.data;
  },

  async obtenerCapacidadesResolucion(areaId?: string): Promise<CapacidadesResolucionActor> {
    const res = await apiClient.get<CapacidadesResolucionActor>(
      `${BASE_MOTOR_URL}/resoluciones/capacidades`,
      { params: areaId ? { area_id: areaId } : undefined },
    );
    return res.data;
  },

  async obtenerHistorialResolucion(documentoId: string): Promise<{
    documento_interno_id: string;
    detalle: ResolucionDetalle | null;
    historial: ResolucionHistorialItem[];
  }> {
    const res = await apiClient.get<{
      documento_interno_id: string;
      detalle: ResolucionDetalle | null;
      historial: ResolucionHistorialItem[];
    }>(`${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/resolucion/historial`);
    return res.data;
  },

  async obtenerPrevalidacionFirmaResolucion(documentoId: string): Promise<PrevalidacionFirmaResolucion> {
    const res = await apiClient.get<PrevalidacionFirmaResolucion>(
      `${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/resolucion/preparacion-firma`,
    );
    return res.data;
  },

  async obtenerEvidenciaFirmaResolucion(documentoId: string): Promise<EvidenciaFirmaResolucion> {
    const res = await apiClient.get<EvidenciaFirmaResolucion>(
      `${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/resolucion/evidencia-firma`,
    );
    return res.data;
  },

  async obtenerCapacidadesInforme(areaId: string): Promise<CapacidadesInformeActor> {
    const res = await apiClient.get<CapacidadesInformeActor>(
      `${BASE_MOTOR_URL}/informes/capacidades`,
      { params: { area_id: areaId } },
    );
    return res.data;
  },

  async obtenerHistorialInforme(documentoId: string): Promise<{
    documento_interno_id: string;
    detalle: InformeTecnicoDetalle | null;
    historial: InformeTecnicoHistorialItem[];
  }> {
    const res = await apiClient.get<{
      documento_interno_id: string;
      detalle: InformeTecnicoDetalle | null;
      historial: InformeTecnicoHistorialItem[];
    }>(`${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/informe/historial`);
    return res.data;
  },

  async ejecutarAccionInforme(
    documentoId: string,
    accion: 'enviar-revision' | 'observar' | 'devolver-borrador' | 'aprobar-revision-lab',
    payload: {
      observacion?: string | null;
      version_esperada?: number;
      clave_idempotencia?: string | null;
    },
  ): Promise<{ ok: boolean; estado_revision: string; mensaje: string; documento: MemorandoInstitucional }> {
    const res = await apiClient.post<{
      ok: boolean;
      estado_revision: string;
      mensaje: string;
      documento: MemorandoInstitucional;
    }>(`${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/informe/${accion}`, payload);
    return res.data;
  },

  async enviarRevisionResolucion(
    documentoId: string,
    payload: {
      unidad_revision_area_id?: string | null;
      observacion?: string | null;
      version_esperada?: number;
      clave_idempotencia?: string | null;
    },
  ): Promise<{ ok: boolean; mensaje: string; documento: MemorandoInstitucional }> {
    const res = await apiClient.post<{ ok: boolean; mensaje: string; documento: MemorandoInstitucional }>(
      `${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/resolucion/enviar-revision`,
      payload,
    );
    return res.data;
  },

  async observarResolucion(
    documentoId: string,
    payload: {
      observacion: string;
      devolver_a_borrador?: boolean;
      version_esperada?: number;
      clave_idempotencia?: string | null;
    },
  ): Promise<{ ok: boolean; mensaje: string; documento: MemorandoInstitucional }> {
    const res = await apiClient.post<{ ok: boolean; mensaje: string; documento: MemorandoInstitucional }>(
      `${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/resolucion/observar`,
      payload,
    );
    return res.data;
  },

  async devolverBorradorResolucion(
    documentoId: string,
    payload: {
      observacion: string;
      version_esperada?: number;
      clave_idempotencia?: string | null;
    },
  ): Promise<{ ok: boolean; mensaje: string; documento: MemorandoInstitucional }> {
    const res = await apiClient.post<{ ok: boolean; mensaje: string; documento: MemorandoInstitucional }>(
      `${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/resolucion/devolver-borrador`,
      payload,
    );
    return res.data;
  },

  async aprobarRevisionLabResolucion(
    documentoId: string,
    payload: {
      observacion?: string | null;
      version_esperada?: number;
      clave_idempotencia?: string | null;
    },
  ): Promise<{ ok: boolean; mensaje: string; documento: MemorandoInstitucional }> {
    const res = await apiClient.post<{ ok: boolean; mensaje: string; documento: MemorandoInstitucional }>(
      `${BASE_MOTOR_URL}/${encodeURIComponent(documentoId)}/resolucion/aprobar-revision-lab`,
      payload,
    );
    return res.data;
  },
};

export function useUnidadesEmisoras(): UseQueryResult<UnidadEmisoraDto[]> {
  return useQuery({
    queryKey: motorDocumentalKeys.unidadesEmisoras,
    queryFn: () => motorDocumentalService.obtenerUnidadesEmisoras(),
    staleTime: 60_000,
  });
}

export function useCatalogoDocumentos(areaId?: string): UseQueryResult<{
  migracion_m61_instalada: boolean;
  tipos: ConfiguracionTipoDocumentoDto[];
}> {
  return useQuery({
    queryKey: motorDocumentalKeys.catalogo(areaId),
    queryFn: () => motorDocumentalService.obtenerCatalogo(areaId),
    staleTime: 60_000,
  });
}

export function useReglasRespuestaDocumental(
  tipoOrigen?: string,
  habilitado = true,
): UseQueryResult<{ regla?: ReglaRespuestaDocumentalDto; reglas?: ReglaRespuestaDocumentalDto[] }> {
  return useQuery({
    queryKey: motorDocumentalKeys.reglasRespuesta(tipoOrigen),
    queryFn: () => motorDocumentalService.obtenerReglasRespuesta(tipoOrigen),
    enabled: habilitado,
    staleTime: 60_000,
  });
}

export function useListarDocumentosInstitucionales(
  filtros?: {
    estado?: string;
    tipo_documental_codigo?: string;
    alcance?: 'TODOS' | 'AUTONOMOS' | 'EXPEDIENTE';
    q?: string;
  },
  habilitado = true,
): UseQueryResult<{ total: number; registros: MemorandoInstitucional[] }> {
  return useQuery({
    queryKey: motorDocumentalKeys.lista(filtros),
    queryFn: ({ signal }) => motorDocumentalService.listarDocumentos(filtros, signal),
    enabled: habilitado,
  });
}

export function useBuscarExpedientesPorCut(
  termino: string,
  habilitado = true,
): UseQueryResult<ExpedienteBusquedaItem[]> {
  return useQuery({
    queryKey: motorDocumentalKeys.buscarExp(termino),
    queryFn: () => motorDocumentalService.buscarExpedientesPorCut(termino),
    enabled: habilitado,
    staleTime: 15_000,
  });
}

export function useContextoDocumentalExpediente(
  expedienteId?: string,
  habilitado = true,
): UseQueryResult<ContextoDocumentalExpedienteDto> {
  return useQuery({
    queryKey: motorDocumentalKeys.contextoExp(expedienteId ?? ''),
    queryFn: ({ signal }) => motorDocumentalService.obtenerContextoExpediente(expedienteId!, signal),
    enabled: Boolean(expedienteId) && habilitado,
    staleTime: 15_000,
  });
}

export function useCrearDocumentoInstitucional(): UseMutationResult<
  { mensaje: string; documento: MemorandoInstitucional; memorando: MemorandoInstitucional },
  Error,
  CrearDocumentoInstitucionalPayload
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload) => motorDocumentalService.crearBorrador(payload),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: motorDocumentalKeys.todos });
      void queryClient.invalidateQueries({ queryKey: memorandosKeys.todos });
      if (res.documento.expediente_id) {
        void queryClient.invalidateQueries({
          queryKey: motorDocumentalKeys.contextoExp(res.documento.expediente_id),
        });
      }
    },
  });
}

export function useConsolidarSinFirmaDocumento(id: string): UseMutationResult<
  { ok: boolean; idempotente: boolean; mensaje: string; documento: MemorandoInstitucional; memorando: MemorandoInstitucional },
  Error,
  { payload: { sha256_esperado?: string | null }; idempotencyKey: string }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ payload, idempotencyKey }) =>
      motorDocumentalService.consolidarSinFirma(id, payload, idempotencyKey),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: motorDocumentalKeys.todos });
      void queryClient.invalidateQueries({ queryKey: memorandosKeys.todos });
      void queryClient.invalidateQueries({ queryKey: memorandosKeys.detalle(id) });
      if (res.documento.expediente_id) {
        void queryClient.invalidateQueries({
          queryKey: motorDocumentalKeys.contextoExp(res.documento.expediente_id),
        });
      }
    },
  });
}

export function useVincularExpedienteDocumento(): UseMutationResult<
  { ok: boolean; mensaje: string; documento: MemorandoInstitucional },
  Error,
  { documentoId: string; expediente_id: string; accion_rutadoc?: string; observacion?: string }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ documentoId, ...payload }) =>
      motorDocumentalService.vincularAExpediente(documentoId, payload),
    onSuccess: (res, vars) => {
      void queryClient.invalidateQueries({ queryKey: motorDocumentalKeys.todos });
      void queryClient.invalidateQueries({ queryKey: memorandosKeys.todos });
      void queryClient.invalidateQueries({ queryKey: memorandosKeys.detalle(vars.documentoId) });
      void queryClient.invalidateQueries({
        queryKey: motorDocumentalKeys.contextoExp(res.documento.expediente_id ?? vars.expediente_id),
      });
    },
  });
}

export function useCapacidadesOficio(areaId?: string, habilitado = true): UseQueryResult<CapacidadesOficioActor> {
  return useQuery({
    queryKey: ['motor-documental', 'oficios', 'capacidades', areaId ?? 'auto'],
    queryFn: () => motorDocumentalService.obtenerCapacidadesOficio(areaId),
    enabled: habilitado,
    staleTime: 30_000,
  });
}

export function useHistorialOficio(documentoId?: string, habilitado = true) {
  return useQuery({
    queryKey: ['motor-documental', 'oficios', 'historial', documentoId ?? ''],
    queryFn: () => motorDocumentalService.obtenerHistorialOficio(documentoId!),
    enabled: Boolean(documentoId) && habilitado,
  });
}

export function useAccionesOficio(documentoId: string) {
  const queryClient = useQueryClient();
  const invalidar = () => {
    void queryClient.invalidateQueries({ queryKey: motorDocumentalKeys.todos });
    void queryClient.invalidateQueries({ queryKey: memorandosKeys.todos });
    void queryClient.invalidateQueries({ queryKey: memorandosKeys.detalle(documentoId) });
    void queryClient.invalidateQueries({ queryKey: ['motor-documental', 'oficios', 'historial', documentoId] });
  };

  const enviarRevision = useMutation({
    mutationFn: (observacion?: string) => motorDocumentalService.enviarOficioARevision(documentoId, observacion),
    onSuccess: invalidar,
  });
  const devolverBorrador = useMutation({
    mutationFn: (observacion: string) => motorDocumentalService.devolverOficioABorrador(documentoId, observacion),
    onSuccess: invalidar,
  });
  const prepararFirmaLab = useMutation({
    mutationFn: (vars: { sha256_esperado?: string | null; idempotencyKey: string }) =>
      motorDocumentalService.prepararFirmaLabOficio(
        documentoId,
        { confirmar_numeracion: true, sha256_esperado: vars.sha256_esperado },
        vars.idempotencyKey,
      ),
    onSuccess: invalidar,
  });
  const emitirLab = useMutation({
    mutationFn: (vars: { sha256_esperado?: string | null; observacion?: string | null; idempotencyKey: string }) =>
      motorDocumentalService.emitirLaboratorioOficio(
        documentoId,
        {
          confirmar_emision_laboratorio: true,
          sha256_esperado: vars.sha256_esperado,
          observacion: vars.observacion,
        },
        vars.idempotencyKey,
      ),
    onSuccess: invalidar,
  });
  const prepararRemision = useMutation({
    mutationFn: (payload: {
      estado_remision: 'PREPARADA_INTERNA' | 'PREPARADA_EXTERNA';
      canal_remision_previsto: string;
      observacion_remision?: string | null;
    }) => motorDocumentalService.prepararRemisionOficio(documentoId, payload),
    onSuccess: invalidar,
  });

  return { enviarRevision, devolverBorrador, prepararFirmaLab, emitirLab, prepararRemision };
}

export function useCapacidadesConstancia(areaId?: string, habilitado = true): UseQueryResult<CapacidadesConstanciaActor> {
  return useQuery({
    queryKey: ['motor-documental', 'constancias', 'capacidades', areaId ?? 'auto'],
    queryFn: () => motorDocumentalService.obtenerCapacidadesConstancia(areaId),
    enabled: habilitado,
    staleTime: 30_000,
  });
}

export function useProgramasConstancia(habilitado = true): UseQueryResult<ProgramaEstudioConstanciaItem[]> {
  return useQuery({
    queryKey: ['motor-documental', 'constancias', 'programas'],
    queryFn: () => motorDocumentalService.listarProgramasConstancia(),
    enabled: habilitado,
    staleTime: 120_000,
  });
}

export function useHistorialConstancia(documentoId?: string, habilitado = true) {
  return useQuery({
    queryKey: ['motor-documental', 'constancias', 'historial', documentoId ?? ''],
    queryFn: () => motorDocumentalService.obtenerHistorialConstancia(documentoId!),
    enabled: Boolean(documentoId) && habilitado,
  });
}

export function useAccionesConstancia(documentoId: string) {
  const queryClient = useQueryClient();
  const invalidar = () => {
    void queryClient.invalidateQueries({ queryKey: motorDocumentalKeys.todos });
    void queryClient.invalidateQueries({ queryKey: memorandosKeys.todos });
    void queryClient.invalidateQueries({ queryKey: memorandosKeys.detalle(documentoId) });
    void queryClient.invalidateQueries({ queryKey: ['motor-documental', 'constancias', 'historial', documentoId] });
  };

  const consultarTesoreria = useMutation({
    mutationFn: () => motorDocumentalService.refrescarConsultaTesoreriaConstancia(documentoId),
    onSuccess: invalidar,
  });
  const solicitarVerificacion = useMutation({
    mutationFn: (observacion?: string) => motorDocumentalService.solicitarVerificacionConstancia(documentoId, observacion),
    onSuccess: invalidar,
  });
  const devolverBorrador = useMutation({
    mutationFn: (observacion: string) => motorDocumentalService.devolverConstanciaABorrador(documentoId, observacion),
    onSuccess: invalidar,
  });
  const registrarVerificacionArea = useMutation({
    mutationFn: (vars: {
      codigoDependencia: string;
      payload: {
        estado_verificacion: 'CONFORME' | 'CON_OBSERVACION' | 'NO_CONFORME';
        resultado_detalle: string;
        evidencia_tipo: string;
        evidencia_referencia: string;
        documento_adjunto_id?: string | null;
      };
    }) => motorDocumentalService.registrarVerificacionAreaConstancia(documentoId, vars.codigoDependencia, vars.payload),
    onSuccess: invalidar,
  });
  const solicitarAutorizacion = useMutation({
    mutationFn: (observacion?: string) => motorDocumentalService.solicitarAutorizacionConstancia(documentoId, observacion),
    onSuccess: invalidar,
  });
  const intentarEmisionOficial = useMutation({
    mutationFn: (observacion?: string) => motorDocumentalService.intentarEmisionOficialConstancia(documentoId, observacion),
  });

  return {
    consultarTesoreria,
    solicitarVerificacion,
    devolverBorrador,
    registrarVerificacionArea,
    solicitarAutorizacion,
    intentarEmisionOficial,
  };
}

export function useCapacidadesResolucion(
  areaId?: string,
  habilitado = true,
): UseQueryResult<CapacidadesResolucionActor> {
  return useQuery({
    queryKey: ['motor-documental', 'resoluciones', 'capacidades', areaId ?? 'auto'],
    queryFn: () => motorDocumentalService.obtenerCapacidadesResolucion(areaId),
    enabled: habilitado,
    staleTime: 30_000,
  });
}

export function useHistorialResolucion(documentoId?: string, habilitado = true) {
  return useQuery({
    queryKey: ['motor-documental', 'resoluciones', 'historial', documentoId ?? ''],
    queryFn: () => motorDocumentalService.obtenerHistorialResolucion(documentoId!),
    enabled: Boolean(documentoId) && habilitado,
  });
}

export function usePrevalidacionFirmaResolucion(
  documentoId?: string,
  versionOEstadoKey?: string | number,
  habilitado = true,
): UseQueryResult<PrevalidacionFirmaResolucion> {
  return useQuery({
    queryKey: [
      'motor-documental',
      'resoluciones',
      'preparacion-firma',
      documentoId ?? '',
      String(versionOEstadoKey ?? ''),
    ],
    queryFn: () => motorDocumentalService.obtenerPrevalidacionFirmaResolucion(documentoId!),
    enabled: Boolean(documentoId) && habilitado,
  });
}

export function useEvidenciaFirmaResolucion(
  documentoId?: string,
  versionOEstadoKey?: string | number,
  habilitado = true,
): UseQueryResult<EvidenciaFirmaResolucion> {
  return useQuery({
    queryKey: [
      'motor-documental',
      'resoluciones',
      'evidencia-firma',
      documentoId ?? '',
      String(versionOEstadoKey ?? ''),
    ],
    queryFn: () => motorDocumentalService.obtenerEvidenciaFirmaResolucion(documentoId!),
    enabled: Boolean(documentoId) && habilitado,
  });
}

export function useAccionesResolucion(documentoId: string) {
  const queryClient = useQueryClient();
  const invalidar = () => {
    void queryClient.invalidateQueries({ queryKey: motorDocumentalKeys.todos });
    void queryClient.invalidateQueries({ queryKey: memorandosKeys.todos });
    void queryClient.invalidateQueries({ queryKey: memorandosKeys.detalle(documentoId) });
    void queryClient.invalidateQueries({ queryKey: ['motor-documental', 'resoluciones', 'historial', documentoId] });
    void queryClient.invalidateQueries({
      queryKey: ['motor-documental', 'resoluciones', 'preparacion-firma', documentoId],
    });
    void queryClient.invalidateQueries({
      queryKey: ['motor-documental', 'resoluciones', 'evidencia-firma', documentoId],
    });
  };

  const enviarRevision = useMutation({
    mutationFn: (payload: {
      unidad_revision_area_id?: string | null;
      observacion?: string | null;
      version_esperada?: number;
      clave_idempotencia?: string | null;
    }) => motorDocumentalService.enviarRevisionResolucion(documentoId, payload),
    onSuccess: invalidar,
  });

  const observar = useMutation({
    mutationFn: (payload: {
      observacion: string;
      devolver_a_borrador?: boolean;
      version_esperada?: number;
      clave_idempotencia?: string | null;
    }) => motorDocumentalService.observarResolucion(documentoId, payload),
    onSuccess: invalidar,
  });

  const devolverBorrador = useMutation({
    mutationFn: (payload: {
      observacion: string;
      version_esperada?: number;
      clave_idempotencia?: string | null;
    }) => motorDocumentalService.devolverBorradorResolucion(documentoId, payload),
    onSuccess: invalidar,
  });

  const aprobarRevisionLab = useMutation({
    mutationFn: (payload: {
      observacion?: string | null;
      version_esperada?: number;
      clave_idempotencia?: string | null;
    }) => motorDocumentalService.aprobarRevisionLabResolucion(documentoId, payload),
    onSuccess: invalidar,
  });

  return { enviarRevision, observar, devolverBorrador, aprobarRevisionLab };
}

export function useCapacidadesInforme(areaId?: string, habilitado = true): UseQueryResult<CapacidadesInformeActor> {
  return useQuery({
    queryKey: ['motor-documental', 'informes', 'capacidades', areaId ?? ''],
    queryFn: () => motorDocumentalService.obtenerCapacidadesInforme(areaId!),
    enabled: Boolean(areaId) && habilitado,
  });
}

export function useHistorialInforme(
  documentoId?: string,
  habilitado = true,
): UseQueryResult<{
  documento_interno_id: string;
  detalle: InformeTecnicoDetalle | null;
  historial: InformeTecnicoHistorialItem[];
}> {
  return useQuery({
    queryKey: ['motor-documental', 'informes', 'historial', documentoId ?? ''],
    queryFn: () => motorDocumentalService.obtenerHistorialInforme(documentoId!),
    enabled: Boolean(documentoId) && habilitado,
  });
}

export function useAccionesInforme(documentoId: string) {
  const queryClient = useQueryClient();
  const invalidar = () => {
    void queryClient.invalidateQueries({ queryKey: motorDocumentalKeys.todos });
    void queryClient.invalidateQueries({ queryKey: memorandosKeys.todos });
    void queryClient.invalidateQueries({ queryKey: memorandosKeys.detalle(documentoId) });
    void queryClient.invalidateQueries({ queryKey: ['motor-documental', 'informes', 'historial', documentoId] });
  };

  const enviarRevision = useMutation({
    mutationFn: (payload: { observacion?: string | null; version_esperada?: number; clave_idempotencia?: string | null }) =>
      motorDocumentalService.ejecutarAccionInforme(documentoId, 'enviar-revision', payload),
    onSuccess: invalidar,
  });
  const observar = useMutation({
    mutationFn: (payload: { observacion: string; version_esperada?: number; clave_idempotencia?: string | null }) =>
      motorDocumentalService.ejecutarAccionInforme(documentoId, 'observar', payload),
    onSuccess: invalidar,
  });
  const devolverBorrador = useMutation({
    mutationFn: (payload: { observacion: string; version_esperada?: number; clave_idempotencia?: string | null }) =>
      motorDocumentalService.ejecutarAccionInforme(documentoId, 'devolver-borrador', payload),
    onSuccess: invalidar,
  });
  const aprobarRevisionLab = useMutation({
    mutationFn: (payload: { observacion?: string | null; version_esperada?: number; clave_idempotencia?: string | null }) =>
      motorDocumentalService.ejecutarAccionInforme(documentoId, 'aprobar-revision-lab', payload),
    onSuccess: invalidar,
  });

  return { enviarRevision, observar, devolverBorrador, aprobarRevisionLab };
}
