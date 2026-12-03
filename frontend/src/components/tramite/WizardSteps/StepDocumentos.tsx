import { usePresignedUpload } from '../../../hooks/usePresignedUpload';
import { apiClient } from '../../../api/client';
/**
 * ==============================================================================
 * PROYECTO: SIGD (Sistema Integral de Gestión Documentaria) - IESTP "Suiza"
 * MÓDULO 2: Registro Documentario - Mesa de Partes Virtual
 * TAREA: T-FE-MPV-15 — Subvista Modular 2: Documentos del Trámite
 * ARCHIVO: src/components/tramite/WizardSteps/StepDocumentos.tsx
 * ==============================================================================
 * DESCRIPCIÓN:
 * Subvista desacoplada para la selección de trámite TUPA institucional, registro
 * del asunto o petitorio sucinto, conteo de folios y carga probatoria de PDFs
 * con cálculo de huella criptográfica SHA-256.
 *
 * Características:
 * - Validación reactiva de obligatoriedad, longitud mínima de asunto y archivos PDF.
 * - Validación de tamaño máximo de archivo (límite 20 MB según directiva LPAG).
 * - Accesibilidad WCAG 2.1 AA con contraste reforzado y alertas de error en rojo.
 * - Cero 'any', 100% tipado estricto con contratos de tramiteWizardState.ts.
 * ==============================================================================
 */

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import type {
  DocumentosData,
  ArchivoTramite,
  WizardAction,
} from '../../../types/tramiteWizardState';

export interface StepDocumentosProps {
  /** Datos reactivos del paso de documentos */
  data: DocumentosData;
  /** Despachador de acciones atómicas hacia el reducer del wizard */
  dispatch: React.Dispatch<WizardAction>;
  /** Callback para avanzar al siguiente paso del asistente */
  onNext: () => void;
  /** Callback para retroceder al paso anterior */
  onBack: () => void;
  /** Indicador de procesamiento asíncrono o bloqueo de formulario */
  isSubmitting?: boolean;
}



const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB

export const StepDocumentos: React.FC<StepDocumentosProps> = ({
  data,
  dispatch,
  onNext,
  onBack,
  isSubmitting = false,
}) => {
  const formId = useId();
  const { upload, status: uploadStatus, progress: uploadProgress, error: uploadError } = usePresignedUpload();
  const [CATALOGO_TUPA_INSTITUCIONAL,setCatalogo]=useState<{
    id:string;
    codigo:string;
    nombre:string;
    descripcion?:string | null;
    unidad:string;
    plazoDias?:number;
    derechoPago?:string | null;
  }[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [fileError, setFileError] = useState<string | null>(null);
  useEffect(() => {
    const control = new AbortController();
    apiClient
      .get<Array<{
        id: string;
        codigo?: string;
        denominacion: string;
        descripcion?: string | null;
        unidad_organica: string;
        plazo_dias?: number;
        monto_soles?: string | number | null;
        derecho_pago_texto?: string | null;
      }>>(
        '/api/v1/tramites/tupa',
        { signal: control.signal },
      )
      .then((respuesta) => {
        setCatalogo(
          respuesta.data.map((tramite) => ({
            id: tramite.id,
            codigo: tramite.codigo ?? tramite.id,
            nombre: tramite.denominacion,
            descripcion: tramite.descripcion ?? null,
            unidad: tramite.unidad_organica,
            plazoDias: tramite.plazo_dias,
            derechoPago:
              tramite.derecho_pago_texto ??
              (tramite.monto_soles != null ? `S/. ${Number(tramite.monto_soles).toFixed(2)}` : null),
          })),
        );
      })
      .catch((error: unknown) => {
        if (!control.signal.aborted) {
          setFileError(
            error instanceof Error
              ? `No se pudo cargar el catálogo de trámites: ${error.message}`
              : 'No se pudo cargar el catálogo de trámites.',
          );
        }
      });
    return () => control.abort();
  }, []);

  // ===========================================================================
  // VALIDACIÓN REACTIVA EN TIEMPO REAL
  // ===========================================================================
  const errors = useMemo(() => {
    const errs: Record<string, string> = {};

    // 1. Procedimiento Institucional
    if (!data.tipoTramiteId.trim()) {
      errs.tipoTramiteId = 'Debe seleccionar un procedimiento institucional o trámite TUPA.';
    }

    // 2. Asunto / Petitorio sucinto
    const asuntoTrim = data.asunto.trim();
    if (!asuntoTrim) {
      errs.asunto = 'El asunto o petitorio sucinto es obligatorio.';
    } else if (asuntoTrim.length < 10) {
      errs.asunto = `El asunto debe contener al menos 10 caracteres (actual: ${asuntoTrim.length}).`;
    }

    // 3. Cantidad de Folios
    if (!data.numeroFolios || data.numeroFolios < 1) {
      errs.numeroFolios = 'La cantidad de folios debe ser al menos 1 folio útil.';
    } else if (data.numeroFolios > 500) {
      errs.numeroFolios = 'La cantidad máxima estimada por expediente es de 500 folios.';
    }

    // 4. Archivos adjuntos obligatorios
    if (data.archivos.length === 0) {
      errs.archivos = 'Debe adjuntar al menos un documento probatorio principal en formato PDF.';
    }

    return errs;
  }, [data]);

  const isValid = Object.keys(errors).length === 0;

  const markTouched = (field: string) => {
    setTouched((prev) => ({ ...prev, [field]: true }));
  };

  const handleFieldChange = (field: keyof DocumentosData, value: unknown) => {
    dispatch({
      type: 'UPDATE_DOCUMENTOS',
      payload: { [field]: value },
    });
  };

  // Carga y validación binaria de archivos PDF con SHA-256
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setFileError(null);
    const file = e.target.files?.[0];
    if (!file) return;

    // Validación de tipo de archivo
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setFileError('Solo se permiten archivos en formato PDF (Estándar PDF/A).');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    // Validación de tamaño máximo (20 MB)
    if (file.size > MAX_FILE_SIZE_BYTES) {
      setFileError(
        `El archivo excede el tamaño máximo permitido de 20 MB (tamaño actual: ${(
          file.size /
          (1024 * 1024)
        ).toFixed(2)} MB).`
      );
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    try {
      const cargado = await upload(file);
      if (!cargado) {
        setFileError(
          uploadError?.message ||
            'No se pudo completar la carga y confirmación del archivo PDF en el servidor.',
        );
        return;
      }
      const nuevoArchivo: ArchivoTramite = {
        nombre:file.name,peso:file.size,hashSha256:cargado.sha256,storageUrl:cargado.s3Key,
      };
      dispatch({
        type: 'UPDATE_DOCUMENTOS',
        payload: {
          archivos: [...data.archivos, nuevoArchivo],
        },
      });
    } catch (err: unknown) {
      setFileError(
        err instanceof Error
          ? err.message
          : 'No se pudo procesar o subir el archivo PDF seleccionado.',
      );
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleRemoveArchivo = (indexToRemove: number) => {
    const filtrados = data.archivos.filter((_, idx) => idx !== indexToRemove);
    dispatch({
      type: 'UPDATE_DOCUMENTOS',
      payload: { archivos: filtrados },
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setTouched({
      tipoTramiteId: true,
      asunto: true,
      numeroFolios: true,
      archivos: true,
    });

    if (isValid && !isSubmitting) {
      onNext();
    }
  };

  return (
    <form
      id={`${formId}-form`}
      onSubmit={handleSubmit}
      noValidate
      className="space-y-6"
    >
      <header className="border-b border-slate-200 pb-4">
        <span className="text-xs font-bold uppercase tracking-wider text-[#006EC7]">
          Paso 2 de 4
        </span>
        <h2 className="text-xl sm:text-2xl font-black text-slate-900 mt-1">
          Documentos del Trámite
        </h2>
        <p className="mt-1 text-sm text-slate-500">
          Seleccione el procedimiento TUPA formal, describa el petitorio y adjunte los documentos probatorios escaneados en PDF.
        </p>
      </header>

      <div className="space-y-5">
        {/* 1. Selección de Procedimiento TUPA */}
        <div>
          <label
            htmlFor={`${formId}-tipoTramiteId`}
            className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5"
          >
            Procedimiento Institucional o Trámite TUPA <span className="text-red-600">*</span>
          </label>
          <select
            id={`${formId}-tipoTramiteId`}
            name="tipoTramiteId"
            required
            aria-required="true"
            aria-invalid={touched.tipoTramiteId && Boolean(errors.tipoTramiteId)}
            aria-describedby={
              touched.tipoTramiteId && errors.tipoTramiteId
                ? `${formId}-tipoTramiteId-error`
                : undefined
            }
            value={data.tipoTramiteId}
            onChange={(e) => handleFieldChange('tipoTramiteId', e.target.value)}
            onBlur={() => markTouched('tipoTramiteId')}
            disabled={isSubmitting}
            className={`w-full rounded-lg border px-3.5 py-2.5 text-sm shadow-xs focus:outline-none focus:ring-2 transition cursor-pointer ${
              touched.tipoTramiteId && errors.tipoTramiteId
                ? 'border-red-500 bg-red-50/30 text-red-900 focus:border-red-500 focus:ring-red-200'
                : 'border-slate-300 bg-white text-slate-900 focus:border-[#006EC7] focus:ring-[#006EC7]/20'
            } disabled:bg-slate-100`}
          >
            <option value="">-- Seleccione un procedimiento oficial --</option>
            {CATALOGO_TUPA_INSTITUCIONAL.map((t) => (
              <option key={t.id} value={t.id}>
                {t.codigo} — {t.nombre}{t.derechoPago ? ` · ${t.derechoPago}` : ''} ({t.unidad})
              </option>
            ))}
          </select>
          {(() => {
            const seleccionado = CATALOGO_TUPA_INSTITUCIONAL.find((t) => t.id === data.tipoTramiteId);
            if (!seleccionado) return null;
            const requierePago = Boolean(
              seleccionado.derechoPago
              && !/gratuito|0\.00|revisi[oó]n/i.test(seleccionado.derechoPago),
            );
            return (
              <>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-slate-700">
                  <span>
                    <strong>Área:</strong> {seleccionado.unidad}
                  </span>
                  {seleccionado.derechoPago && (
                    <span>
                      <strong>Derecho de pago:</strong>{' '}
                      <span className="font-bold text-[#006EC7]">{seleccionado.derechoPago}</span>
                    </span>
                  )}
                  {seleccionado.plazoDias && (
                    <span>
                      <strong>Plazo legal:</strong> {seleccionado.plazoDias} días hábiles
                    </span>
                  )}
                  {seleccionado.descripcion && (
                    <p className="w-full pt-1 border-t border-blue-200/70 text-slate-700">
                      <strong>Qué presentar / Requisitos:</strong> {seleccionado.descripcion}.{' '}
                      <span className="text-slate-600">Adjunte su solicitud (FUT) y sustento en formato PDF.</span>
                    </p>
                  )}
                </div>
                {requierePago && (
                  <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-950">
                    <p className="font-bold text-amber-900">
                      Medios de pago habilitados (TUPA 2026)
                    </p>
                    <ul className="mt-1 list-disc list-inside space-y-0.5 text-amber-900/90">
                      <li><strong>Banco de la Nación:</strong> ventanilla o agente autorizado.</li>
                      <li><strong>Transferencia bancaria:</strong> hacia la cuenta recaudadora institucional.</li>
                      <li><strong>Caja / Tesorería presencial:</strong> directamente en el IESTP &ldquo;Suiza&rdquo;.</li>
                    </ul>
                    <p className="mt-1.5 text-[11px] text-amber-800">
                      Puede adjuntar el comprobante o voucher escaneado en PDF en los anexos de abajo, o validarlo con su código <strong>CUT</strong> en Tesorería.
                    </p>
                  </div>
                )}
              </>
            );
          })()}
          {touched.tipoTramiteId && errors.tipoTramiteId && (
            <p
              id={`${formId}-tipoTramiteId-error`}
              role="alert"
              className="mt-1.5 text-xs text-red-600 font-medium"
            >
              {errors.tipoTramiteId}
            </p>
          )}
        </div>

        {/* 2. Asunto / Petitorio Sucinto */}
        <div>
          <div className="flex justify-between items-center mb-1.5">
            <label
              htmlFor={`${formId}-asunto`}
              className="block text-xs font-bold uppercase tracking-wider text-slate-700"
            >
              Asunto o Petitorio Sucinto <span className="text-red-600">*</span>
            </label>
            <span
              className={`text-[11px] font-mono ${
                data.asunto.trim().length < 10 && touched.asunto
                  ? 'text-red-600 font-bold'
                  : 'text-slate-400'
              }`}
            >
              {data.asunto.length}/300 caracteres (mínimo 10)
            </span>
          </div>
          <textarea
            id={`${formId}-asunto`}
            name="asunto"
            rows={3}
            maxLength={300}
            required
            aria-required="true"
            aria-invalid={touched.asunto && Boolean(errors.asunto)}
            aria-describedby={
              touched.asunto && errors.asunto ? `${formId}-asunto-error` : undefined
            }
            placeholder="Describa claramente su solicitud dirigida a la Dirección del Instituto de Educación Superior Tecnológico Público Suiza..."
            value={data.asunto}
            onChange={(e) => handleFieldChange('asunto', e.target.value)}
            onBlur={() => markTouched('asunto')}
            disabled={isSubmitting}
            className={`w-full rounded-lg border px-3.5 py-2.5 text-sm shadow-xs focus:outline-none focus:ring-2 transition ${
              touched.asunto && errors.asunto
                ? 'border-red-500 bg-red-50/30 text-red-900 focus:border-red-500 focus:ring-red-200'
                : 'border-slate-300 bg-white text-slate-900 focus:border-[#006EC7] focus:ring-[#006EC7]/20'
            } disabled:bg-slate-100 placeholder:text-slate-400`}
          />
          {touched.asunto && errors.asunto && (
            <p
              id={`${formId}-asunto-error`}
              role="alert"
              className="mt-1.5 text-xs text-red-600 font-medium"
            >
              {errors.asunto}
            </p>
          )}
        </div>

        {/* 3. Cantidad de Folios */}
        <div className="max-w-xs">
          <label
            htmlFor={`${formId}-numeroFolios`}
            className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5"
          >
            Cantidad Estimada de Folios <span className="text-red-600">*</span>
          </label>
          <input
            id={`${formId}-numeroFolios`}
            name="numeroFolios"
            type="number"
            min={1}
            max={500}
            required
            aria-required="true"
            aria-invalid={touched.numeroFolios && Boolean(errors.numeroFolios)}
            aria-describedby={
              touched.numeroFolios && errors.numeroFolios
                ? `${formId}-numeroFolios-error`
                : undefined
            }
            value={data.numeroFolios}
            onChange={(e) =>
              handleFieldChange('numeroFolios', parseInt(e.target.value, 10) || 1)
            }
            onBlur={() => markTouched('numeroFolios')}
            disabled={isSubmitting}
            className={`w-full rounded-lg border px-3.5 py-2.5 text-sm font-mono shadow-xs focus:outline-none focus:ring-2 transition ${
              touched.numeroFolios && errors.numeroFolios
                ? 'border-red-500 bg-red-50/30 text-red-900 focus:border-red-500 focus:ring-red-200'
                : 'border-slate-300 bg-white text-slate-900 focus:border-[#006EC7] focus:ring-[#006EC7]/20'
            } disabled:bg-slate-100`}
          />
          {touched.numeroFolios && errors.numeroFolios ? (
            <p
              id={`${formId}-numeroFolios-error`}
              role="alert"
              className="mt-1.5 text-xs text-red-600 font-medium"
            >
              {errors.numeroFolios}
            </p>
          ) : (
            <p className="mt-1 text-[11px] text-slate-500">
              Número de caras numeradas o páginas útiles que componen el expediente.
            </p>
          )}
        </div>

        {/* 4. Carga Documentaria con cálculo de SHA-256 */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
                Documentación Sustentatoria Principal en PDF <span className="text-red-600">*</span>
              </h3>
              <p className="text-xs text-slate-500">
                Suba su solicitud o formulario formal en formato PDF (máximo 20 MB por archivo).
              </p>
            </div>

          </div>

          {/* Zona de Drop / Carga de Archivo */}
          <label
            htmlFor={`${formId}-file-upload`}
            className="flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 bg-white p-5 text-center cursor-pointer hover:border-[#006EC7] hover:bg-blue-50/20 transition"
          >
            <svg
              className="h-8 w-8 text-slate-400 mb-1.5"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.5}
                d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"
              />
            </svg>
            <span className="text-sm font-semibold text-[#006EC7]">
              Haga clic aquí para seleccionar su archivo PDF
            </span>
            <span className="text-xs text-slate-400 mt-0.5">
              Cálculo de integridad criptográfica SHA-256 en navegador
            </span>
            <input
              id={`${formId}-file-upload`}
              ref={fileInputRef}
              type="file"
              accept=".pdf,application/pdf"
              className="sr-only"
              onChange={handleFileChange}
              disabled={isSubmitting}
            />
          </label>

          {/* Progreso de carga y verificación criptográfica */}
          {(uploadStatus === 'validating' ||
            uploadStatus === 'hashing' ||
            uploadStatus === 'requesting-url' ||
            uploadStatus === 'uploading') && (
            <div className="space-y-1.5" role="status" aria-live="polite">
              <div className="flex justify-between text-xs font-medium text-[#006EC7]">
                <span>
                  {uploadStatus === 'validating' && 'Validando estructura PDF…'}
                  {uploadStatus === 'hashing' && 'Calculando huella SHA-256…'}
                  {uploadStatus === 'requesting-url' && 'Preparando canal seguro…'}
                  {uploadStatus === 'uploading' && 'Subiendo y verificando documento…'}
                </span>
                <span>{uploadProgress}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                <div
                  className="h-full bg-[#006EC7] transition-all duration-150"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          {/* Error de archivo */}
          {(fileError || (uploadStatus === 'error' && uploadError)) && (
            <p role="alert" className="text-xs font-semibold text-red-600">
              ⚠️ {fileError || uploadError?.message}
            </p>
          )}

          {/* Alerta si no hay archivos y el paso fue tocado */}
          {touched.archivos && errors.archivos && (
            <p role="alert" className="text-xs font-semibold text-red-600">
              ⚠️ {errors.archivos}
            </p>
          )}

          {/* Listado de archivos cargados */}
          {data.archivos.length > 0 && (
            <div className="space-y-2 pt-2">
              <p className="text-xs font-bold text-slate-700">
                Archivos adjuntados al expediente ({data.archivos.length}):
              </p>
              {data.archivos.map((archivo, index) => (
                <div
                  key={`${archivo.nombre}-${index}`}
                  className="flex items-center justify-between rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-xs"
                >
                  <div className="flex items-center gap-3 overflow-hidden">
                    <span className="shrink-0 rounded bg-red-100 px-2 py-0.5 font-bold text-red-700">
                      PDF
                    </span>
                    <div className="truncate">
                      <p className="font-semibold text-slate-900 truncate">
                        {archivo.nombre}
                      </p>
                      <p className="text-slate-400 font-mono text-[10px] truncate">
                        SHA-256: {archivo.hashSha256.substring(0, 24)}... •{' '}
                        {(archivo.peso / 1024).toFixed(1)} KB
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveArchivo(index)}
                    disabled={isSubmitting}
                    className="ml-3 shrink-0 rounded px-2 py-1 font-bold text-red-600 hover:bg-red-50 cursor-pointer"
                  >
                    Eliminar
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* BOTONERA DE NAVEGACIÓN ACCESIBLE */}
      <footer className="mt-8 flex flex-col sm:flex-row items-center justify-between gap-4 border-t border-slate-200 pt-5">
        <button
          type="button"
          onClick={onBack}
          disabled={isSubmitting}
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-xs font-bold text-slate-700 shadow-xs transition hover:bg-slate-50 cursor-pointer"
        >
          ← Anterior
        </button>

        <button
          type="submit"
          disabled={!isValid || isSubmitting}
          className={`w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-lg px-6 py-2.5 text-xs font-bold text-white shadow-xs transition ${
            isValid && !isSubmitting
              ? 'bg-[#006EC7] hover:bg-[#005ba3] cursor-pointer'
              : 'bg-slate-300 text-slate-500 cursor-not-allowed'
          }`}
        >
          Siguiente →
        </button>
      </footer>
    </form>
  );
};

export default StepDocumentos;
