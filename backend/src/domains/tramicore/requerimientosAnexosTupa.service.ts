import {
  CATALOGO_DOCUMENTAL_POR_CODIGO_INTERNO,
  type ConfiguracionDocumentalProcedimiento,
} from './catalogoDocumentalTupa2026.js';
import {
  clasificarCategoriaProcedimientoTupa,
  type CategoriaProcedimientoTupa,
} from './futCamposProcedimiento.js';

export type FormaCumplimientoRequerimiento =
  | 'FORMULARIO_WEB_FUT'
  | 'ADJUNTAR_ANEXO'
  | 'VERIFICACION_TESORERIA'
  | 'VERIFICACION_DISPONIBILIDAD_AREA'
  | 'VERIFICACION_ACADEMICA_INSTITUCIONAL'
  | 'VERIFICACION_MESA_PARTES';

export type TipoValidacionRequerimiento =
  | 'AUTOMATICA_SISTEMA'
  | 'REVISION_DOCUMENTAL_MESA_PARTES'
  | 'VALIDACION_TESORERIA'
  | 'VERIFICACION_AREA_RESPONSABLE';

export type EstadoCumplimientoRequerimiento =
  | 'CUMPLIDO_CON_FORMULARIO'
  | 'PENDIENTE_ANEXO'
  | 'PENDIENTE_PAGO_TESORERIA'
  | 'PENDIENTE_VERIFICACION_INSTITUCIONAL'
  | 'OPCIONAL';

/**
 * REQUERIMIENTO del procedimiento TUPA: exigencia, condición o acción que el
 * solicitante debe cumplir (puede requerir 0, 1 o varios anexos, o una
 * verificación institucional sin archivo adjunto, p. ej. pago en Tesorería).
 */
export interface RequerimientoProcedimientoTupaDTO {
  id: string;
  codigo: string;
  denominacion: string;
  descripcion: string;
  obligatorio: boolean;
  formaCumplimiento: FormaCumplimientoRequerimiento;
  tipoValidacion: TipoValidacionRequerimiento;
  estadoCumplimiento: EstadoCumplimientoRequerimiento;
  requiereArchivoAdjunto: boolean;
  anexosRelacionadosIds: string[];
  fuente?: string;
}

/**
 * ANEXO del procedimiento TUPA: documento o archivo que el solicitante adjunta
 * para respaldar o acreditar un requerimiento específico (nunca incluye el FUT
 * automático ni el comprobante de pago emitido por Tesorería).
 */
export interface AnexoProcedimientoTupaDTO {
  id: string;
  codigo: string;
  nombreDocumento: string;
  descripcion: string;
  requerimientoRelacionadoId: string | null;
  requerimientoRelacionadoDenominacion: string | null;
  obligatorio: boolean;
  formatosPermitidos: readonly string[];
  cantidadArchivosPermitidos: number;
  tipoValidacion: 'PDF_MAGIC_BYTES_SHA256' | 'FORMATO_ADMITIDO_Y_REVISION_MESA_PARTES';
  estadoPresentacion: 'PENDIENTE' | 'OPCIONAL';
  clasificacion: 'EXPEDIENTE' | 'ANEXO';
  observaciones?: string;
  fuente?: string;
}

export interface ConfiguracionRequerimientosYAnexosTupaDTO {
  codigo: string;
  denominacion: string;
  categoria: CategoriaProcedimientoTupa;
  categoriaEtiqueta: string;
  requerimientosProcedimiento: RequerimientoProcedimientoTupaDTO[];
  anexosProcedimiento: AnexoProcedimientoTupaDTO[];
}

function esCostoConTasa(costoFuente?: string | null, importeTarifa?: string | number | null): boolean {
  if (importeTarifa !== null && importeTarifa !== undefined && Number(importeTarifa) > 0) {
    return true;
  }
  const c = (costoFuente ?? '').trim().toLowerCase();
  if (!c || c.includes('gratuit') || /^s\/\.?\s*0(\.00)?\b/.test(c)) return false;
  return /s\/|soles|\d+[.,]\d{2}|\d+/.test(c);
}

function esRequisitoFutItem(codigo: string, nombre: string): boolean {
  const cod = codigo.trim().toUpperCase();
  const nom = nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  return cod === 'FUT' || /(?:^|[-_])FUT$/.test(cod) || (/SOLICITUD/.test(nom) && /\bFUT\b/.test(nom));
}

/**
 * Construye la configuración individual de REQUERIMIENTOS y ANEXOS para cada
 * uno de los 72 procedimientos TUPA 2026 del IESTP «Suiza» basándose
 * estrictamente en su ficha TUPA oficial y su condición financiera real.
 *
 * Reglas:
 * - Nunca confunde un requerimiento con un anexo.
 * - Nunca trata el pago en Tesorería como un anexo que el ciudadano deba subir.
 * - Nunca inventa requisitos ni anexos ajenos al TUPA.
 */
export function construirRequerimientosYAnexosProcedimiento(params: {
  codigo: string;
  denominacion: string;
  condicionFinanciera: string;
  importeTarifa?: string | number | null;
  requisitosDocumentalesActivos: ReadonlyArray<{
    id: string;
    codigo: string;
    nombre: string;
    descripcion?: string;
    obligatorio: boolean;
    clasificacion: 'EXPEDIENTE' | 'ANEXO';
    formatosAdmitidos?: readonly string[];
    observaciones?: string;
    fuente?: string;
  }>;
}): ConfiguracionRequerimientosYAnexosTupaDTO {
  const cod = params.codigo.trim().toUpperCase();
  const cfg: ConfiguracionDocumentalProcedimiento | undefined = CATALOGO_DOCUMENTAL_POR_CODIGO_INTERNO.get(cod);
  const { categoria, etiqueta: categoriaEtiqueta } = clasificarCategoriaProcedimientoTupa(
    cod,
    params.denominacion,
    cfg?.rubro,
  );

  const requerimientos: RequerimientoProcedimientoTupaDTO[] = [];
  const anexos: AnexoProcedimientoTupaDTO[] = [];

  // 1. Requerimiento base de inicio: Solicitud digital (FUT automático)
  requerimientos.push({
    id: `REQ-FUT-AUTO-${cod}`,
    codigo: 'SOLICITUD_FORMAL_FUT',
    denominacion: 'Solicitud digital',
    descripcion:
      'Se completa directamente en este formulario. Tu FUT se generará automáticamente al presentar la solicitud.',
    obligatorio: true,
    formaCumplimiento: 'FORMULARIO_WEB_FUT',
    tipoValidacion: 'AUTOMATICA_SISTEMA',
    estadoCumplimiento: 'CUMPLIDO_CON_FORMULARIO',
    requiereArchivoAdjunto: false,
    anexosRelacionadosIds: [],
    fuente: cfg?.versionTupa ?? 'TUPA 2026 — IESTP "Suiza"',
  });

  // 2. Requerimiento específico según naturaleza del procedimiento
  if (cod === 'SUZ26-035' || /certificado\s+de\s+estudios\s+superiores/i.test(params.denominacion)) {
    requerimientos.push({
      id: `REQ-PROG-${cod}`,
      codigo: 'PROGRAMA_ESTUDIOS_VERIFICABLE',
      denominacion: 'Verificación académica de estudios',
      descripcion:
        'Secretaría Académica verificará internamente tus registros académicos del programa seleccionado.',
      obligatorio: true,
      formaCumplimiento: 'VERIFICACION_ACADEMICA_INSTITUCIONAL',
      tipoValidacion: 'VERIFICACION_AREA_RESPONSABLE',
      estadoCumplimiento: 'PENDIENTE_VERIFICACION_INSTITUCIONAL',
      requiereArchivoAdjunto: false,
      anexosRelacionadosIds: [],
      fuente: cfg?.versionTupa ?? 'TUPA 2026 — Secretaría Académica',
    });
  } else if (categoria === 'CENTRO_IDIOMAS') {
    requerimientos.push({
      id: `REQ-IDIOMA-${cod}`,
      codigo: 'VERIFICACION_CENTRO_IDIOMAS',
      denominacion: 'Verificación interna del Centro de Idiomas',
      descripcion:
        'El Centro de Idiomas verificará internamente tus registros correspondientes antes de atender la solicitud.',
      obligatorio: true,
      formaCumplimiento: 'VERIFICACION_ACADEMICA_INSTITUCIONAL',
      tipoValidacion: 'VERIFICACION_AREA_RESPONSABLE',
      estadoCumplimiento: 'PENDIENTE_VERIFICACION_INSTITUCIONAL',
      requiereArchivoAdjunto: false,
      anexosRelacionadosIds: [],
      fuente: cfg?.versionTupa ?? 'TUPA 2026 — Centro de Idiomas',
    });
  } else if (categoria === 'VENTA_SERVICIO_PRODUCTIVO') {
    requerimientos.push({
      id: `REQ-STOCK-${cod}`,
      codigo: 'VERIFICACION_STOCK_DISPONIBILIDAD',
      denominacion: 'Confirmación de disponibilidad',
      descripcion:
        'El área responsable confirmará el stock disponible antes de habilitar el pago en Tesorería.',
      obligatorio: true,
      formaCumplimiento: 'VERIFICACION_DISPONIBILIDAD_AREA',
      tipoValidacion: 'VERIFICACION_AREA_RESPONSABLE',
      estadoCumplimiento: 'PENDIENTE_VERIFICACION_INSTITUCIONAL',
      requiereArchivoAdjunto: false,
      anexosRelacionadosIds: [],
      fuente: cfg?.versionTupa ?? 'TUPA 2026 — Proyectos Productivos',
    });
  } else if (categoria === 'ALQUILER') {
    requerimientos.push({
      id: `REQ-DISP-${cod}`,
      codigo: 'VERIFICACION_DISPONIBILIDAD_AMBIENTE',
      denominacion: 'Confirmación de disponibilidad',
      descripcion:
        'El área responsable confirmará fecha, horario y disponibilidad antes de habilitar el pago.',
      obligatorio: true,
      formaCumplimiento: 'VERIFICACION_DISPONIBILIDAD_AREA',
      tipoValidacion: 'VERIFICACION_AREA_RESPONSABLE',
      estadoCumplimiento: 'PENDIENTE_VERIFICACION_INSTITUCIONAL',
      requiereArchivoAdjunto: false,
      anexosRelacionadosIds: [],
      fuente: cfg?.versionTupa ?? 'TUPA 2026 — Alquiler Institucional',
    });
  }

  // 3. Requerimiento económico (si aplica tasa TUPA) — pago en Tesorería, nunca voucher manual
  const requierePago =
    params.condicionFinanciera === 'SUJETO_PAGO' ||
    params.condicionFinanciera === 'TARIFA_VARIABLE' ||
    (params.condicionFinanciera !== 'GRATUITO' && esCostoConTasa(cfg?.costoFuente, params.importeTarifa));

  if (requierePago) {
    const montoRef =
      params.importeTarifa !== null && params.importeTarifa !== undefined && Number(params.importeTarifa) > 0
        ? `S/ ${Number(params.importeTarifa).toFixed(2)}`
        : 'según tarifa vigente';
    requerimientos.push({
      id: `REQ-PAGO-${cod}`,
      codigo: 'DERECHO_TRAMITACION_TESORERIA',
      denominacion: `Pago en Tesorería (${montoRef})`,
      descripcion:
        categoria === 'VENTA_SERVICIO_PRODUCTIVO' || categoria === 'ALQUILER'
          ? 'Se habilita en Tesorería únicamente después de confirmar disponibilidad.'
          : 'Se abona en Tesorería luego de presentar la solicitud; no requiere adjuntar comprobante.',
      obligatorio: true,
      formaCumplimiento: 'VERIFICACION_TESORERIA',
      tipoValidacion: 'VALIDACION_TESORERIA',
      estadoCumplimiento: 'PENDIENTE_PAGO_TESORERIA',
      requiereArchivoAdjunto: false,
      anexosRelacionadosIds: [],
      fuente: cfg?.versionTupa ?? 'TUPA 2026 — Tesorería',
    });
  }

  // 4. Anexos documentales específicos del procedimiento TUPA (sin FUT ni COMPROBANTE_PAGO)
  for (const item of params.requisitosDocumentalesActivos) {
    if (item.codigo === 'COMPROBANTE_PAGO' || esRequisitoFutItem(item.codigo, item.nombre)) {
      continue;
    }

    const reqId = `REQ-DOC-${item.id}`;
    const formatos = item.formatosAdmitidos && item.formatosAdmitidos.length > 0
      ? item.formatosAdmitidos
      : ['application/pdf'];
    const soloPdf = formatos.every((f) => f === 'application/pdf');

    requerimientos.push({
      id: reqId,
      codigo: item.codigo,
      denominacion: item.nombre,
      descripcion:
        item.descripcion?.trim() ||
        `Acreditar documentalmente "${item.nombre}" conforme a lo previsto para el procedimiento ${cod}.`,
      obligatorio: item.obligatorio,
      formaCumplimiento: 'ADJUNTAR_ANEXO',
      tipoValidacion: 'REVISION_DOCUMENTAL_MESA_PARTES',
      estadoCumplimiento: item.obligatorio ? 'PENDIENTE_ANEXO' : 'OPCIONAL',
      requiereArchivoAdjunto: true,
      anexosRelacionadosIds: [item.id],
      fuente: item.fuente ?? cfg?.versionTupa,
    });

    anexos.push({
      id: item.id,
      codigo: item.codigo,
      nombreDocumento: item.nombre,
      descripcion:
        item.descripcion?.trim() ||
        `Archivo probatorio que respalda el requerimiento "${item.nombre}".`,
      requerimientoRelacionadoId: reqId,
      requerimientoRelacionadoDenominacion: item.nombre,
      obligatorio: item.obligatorio,
      formatosPermitidos: formatos,
      cantidadArchivosPermitidos: 1,
      tipoValidacion: soloPdf ? 'PDF_MAGIC_BYTES_SHA256' : 'FORMATO_ADMITIDO_Y_REVISION_MESA_PARTES',
      estadoPresentacion: item.obligatorio ? 'PENDIENTE' : 'OPCIONAL',
      clasificacion: item.clasificacion,
      observaciones: item.observaciones,
      fuente: item.fuente ?? cfg?.versionTupa,
    });
  }

  return {
    codigo: cod,
    denominacion: params.denominacion,
    categoria,
    categoriaEtiqueta,
    requerimientosProcedimiento: requerimientos,
    anexosProcedimiento: anexos,
  };
}
