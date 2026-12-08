import { apiClient } from "../api/client";

export interface IdentidadRemitenteDto {
  usuarioId: string;
  usuario: string;
  nombreCompleto: string;
  rolCodigo: string;
  rolNombre: string;
  cargoCodigo: string | null;
  cargoNombre: string;
  areaId: string | null;
  areaCodigo: string | null;
  areaNombre: string | null;
  siglaEmisor: string | null;
}

export interface DestinatarioSugeridoDto {
  areaId: string;
  areaCodigo: string;
  areaNombre: string;
  destinatarioNombre: string | null;
  destinatarioCargo: string | null;
}

export interface DocumentoVinculadoExpedienteDto {
  documentoAdjuntoId: string;
  nombreArchivo: string;
  tipoDocumental: string;
  folios: string | null;
  sha256: string | null;
  creadoEn: string | null;
}

export interface ProveidoEmitidoResumenDto {
  documento_interno_id: string;
  tipo_documental_codigo: "PROV";
  plantilla_codigo: "PROVEIDO_A4_V1";
  numero_documento: string;
  numero_correlativo: number;
  anio_fiscal: number;
  sigla_emisor: string;
  codigo_verificacion: string;
  sha256: string;
  asunto: string;
  instruccion: string;
  fecha_emision: string;
  estado_documento: "EMITIDO";
  estado_recepcion: "EN_TRANSITO_PENDIENTE_RECEPCION" | "RECEPCIONADO";
  remitente?: IdentidadRemitenteDto;
  area_origen?: { id: string; codigo: string; nombre: string };
  area_destino?: {
    id: string;
    codigo: string;
    nombre: string;
    destinatario_nombre: string | null;
    destinatario_cargo: string | null;
  };
  entrega_id?: string | null;
}

export interface AcuseRecepcionDto {
  codigo_acuse: string;
  expediente_id: string;
  expediente_cut: string;
  movimiento_recepcion_id: string;
  movimiento_derivacion_id: string | null;
  fecha_hora_recepcion: string;
  estado_anterior: string;
  estado_nuevo: string;
  area_origen_id: string | null;
  area_origen_codigo: string | null;
  area_origen_nombre: string | null;
  remitente_nombre: string | null;
  remitente_rol: string | null;
  remitente_cargo: string | null;
  fecha_hora_derivacion: string | null;
  area_receptora_id: string;
  area_receptora_codigo: string;
  area_receptora_nombre: string;
  receptor_usuario_id: string;
  receptor_nombre: string;
  receptor_rol: string;
  receptor_cargo: string;
  proveido_documento_id: string | null;
  proveido_numero: string | null;
  proveido_asunto: string | null;
  proveido_sha256: string | null;
  observacion_recepcion: string | null;
}

export interface DerivacionEntranteResumenDto {
  movimiento_derivacion_id: string;
  fecha_hora_envio: string;
  motivo: string;
  estado_recepcion: "EN_TRANSITO_PENDIENTE_RECEPCION" | "RECEPCIONADO";
  remitente_nombre: string | null;
  remitente_rol: string | null;
  remitente_cargo: string | null;
  area_origen_id: string | null;
  area_origen_codigo: string | null;
  area_origen_nombre: string | null;
  area_destino_id: string | null;
  area_destino_codigo: string | null;
  area_destino_nombre: string | null;
  proveido: {
    documento_interno_id: string;
    numero_documento: string | null;
    asunto: string;
    codigo_verificacion: string | null;
    sha256: string | null;
    estado_documento: string;
    estado_entrega: string | null;
  } | null;
  documentos_vinculados: DocumentoVinculadoExpedienteDto[];
  acuse_recepcion: AcuseRecepcionDto | null;
}

export interface ContextoDerivacionInteligenteDto {
  expediente: {
    expediente_id: string;
    cut: string;
    asunto: string;
    estado_actual: string;
    area_actual_id: string | null;
    area_actual_codigo: string | null;
    area_actual_nombre: string | null;
  };
  procedimiento_tupa: {
    vinculado: boolean;
    codigo: string | null;
    nombre: string | null;
    unidad_responsable_id: string | null;
    unidad_responsable_codigo: string | null;
    unidad_responsable_nombre: string | null;
    unidad_resolutiva_id: string | null;
    unidad_resolutiva_codigo: string | null;
    unidad_resolutiva_nombre: string | null;
  };
  remitente: IdentidadRemitenteDto;
  destino_sugerido: DestinatarioSugeridoDto | null;
  documentos_vinculados: DocumentoVinculadoExpedienteDto[];
  borrador_proveido: {
    tipo_documental_codigo: "PROV";
    plantilla_codigo: "PROVEIDO_A4_V1";
    numero_documento: null;
    estado_correlativo: "SIN_ASIGNAR_EN_BORRADOR";
    asunto_sugerido: string;
    instruccion_sugerida: string;
    estado_recepcion: "BORRADOR_VISTA_PREVIA";
  };
  derivacion_entrante: DerivacionEntranteResumenDto | null;
  jerarquia_documental?: {
    area_origen_codigo: string;
    area_destino_codigo: string;
    nivel_origen: 1 | 2 | 3;
    nivel_destino: 1 | 2 | 3;
    relacion: "DESCENDENTE" | "ASCENDENTE" | "HORIZONTAL";
    tipo_documental_sugerido: "MEM" | "INF" | "REQ_INT" | "OFI" | "PROV";
    tipos_documentales_permitidos: string[];
    regla_aplicada: string;
  };
  solo_lectura_auditoria: boolean;
  puede_emitir_y_derivar: boolean;
}

export async function obtenerContextoDerivacionInteligente(
  expedienteId: string,
  signal?: AbortSignal,
): Promise<ContextoDerivacionInteligenteDto> {
  const { data } = await apiClient.get<ContextoDerivacionInteligenteDto>(
    `/api/v1/expedientes/${encodeURIComponent(expedienteId)}/derivacion-inteligente/contexto`,
    { signal },
  );
  return data;
}

export async function descargarVistaPreviaProveidoPdf(
  expedienteId: string,
  payload: {
    area_destino_id: string;
    proveido: string;
    asunto_proveido?: string;
    destinatario_nombre?: string | null;
    destinatario_cargo?: string | null;
  },
): Promise<Blob> {
  const { data } = await apiClient.post<Blob>(
    `/api/v1/expedientes/${encodeURIComponent(expedienteId)}/derivacion-inteligente/vista-previa-pdf`,
    payload,
    { responseType: "blob" },
  );
  return data;
}

export async function descargarProveidoDerivacionPdf(
  expedienteId: string,
  movimientoId: string,
  descargar = false,
): Promise<Blob> {
  const { data } = await apiClient.get<Blob>(
    `/api/v1/expedientes/${encodeURIComponent(expedienteId)}/derivaciones/${encodeURIComponent(movimientoId)}/proveido/pdf`,
    {
      params: descargar ? { descargar: "1" } : undefined,
      responseType: "blob",
    },
  );
  return data;
}

export async function descargarAcuseRecepcionPdf(
  expedienteId: string,
  movimientoId: string,
  descargar = false,
): Promise<Blob> {
  const { data } = await apiClient.get<Blob>(
    `/api/v1/expedientes/${encodeURIComponent(expedienteId)}/derivaciones/${encodeURIComponent(movimientoId)}/acuse-recepcion/pdf`,
    {
      params: descargar ? { descargar: "1" } : undefined,
      responseType: "blob",
    },
  );
  return data;
}

export function abrirBlobPdfEnNuevaPestana(blob: Blob, nombreArchivo: string, forzarDescarga = false): void {
  const url = URL.createObjectURL(blob);
  if (forzarDescarga) {
    const enlace = document.createElement("a");
    enlace.href = url;
    enlace.download = nombreArchivo;
    enlace.rel = "noopener noreferrer";
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
  } else {
    const ventana = window.open(url, "_blank", "noopener,noreferrer");
    if (!ventana) {
      const enlace = document.createElement("a");
      enlace.href = url;
      enlace.download = nombreArchivo;
      document.body.appendChild(enlace);
      enlace.click();
      enlace.remove();
    }
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
