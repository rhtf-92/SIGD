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
 * - Soporte para trámites simplificados que NO requieren folios ni PDFs obligatorios.
 * - Detección automática según catálogo TUPA y control accesible para el administrado.
 * - Validación reactiva de obligatoriedad, longitud mínima de asunto y archivos PDF.
 * - Validación de tamaño máximo de archivo (límite 25 MB según directiva LPAG).
 * - Accesibilidad WCAG 2.1 AA con contraste reforzado y alertas de error en rojo.
 * - Cero 'any', 100% tipado estricto con contratos de tramiteWizardState.ts.
 * ==============================================================================
 */

import React, { useId, useMemo, useRef, useState, useEffect } from 'react';
import type {
  DocumentosData,
  ArchivoTramite,
  WizardAction,
} from '../../../types/tramiteWizardState';
import { apiClient } from '../../../api/client';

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

interface TipoTramiteCatalogo {
  id: string;
  codigo: string;
  denominacion: string;
  unidad_organica?: string | null;
  derecho_monto?: number | string | null;
  es_gratuito?: boolean;
  total_requisitos?: number;
  requiere_documentos?: boolean;
  requiere_adjuntos?: boolean;
}

function admiteExencionTramite(t?: TipoTramiteCatalogo | null): boolean {
  if (!t) return false;
  if (t.requiere_documentos === false || t.requiere_adjuntos === false) return true;
  if (
    t.requiere_documentos === undefined &&
    t.requiere_adjuntos === undefined &&
    t.total_requisitos === 0
  ) {
    return true;
  }
  return false;
}

function formatearCostoTramite(t: TipoTramiteCatalogo): string {
  if (t.es_gratuito) return 'Gratuito';
  if (t.derecho_monto === undefined || t.derecho_monto === null || t.derecho_monto === '') {
    return '';
  }
  const monto = Number(t.derecho_monto);
  if (!Number.isFinite(monto)) return '';
  if (monto <= 0) return 'Gratuito';
  return `S/ ${monto.toFixed(2)}`;
}

const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB

export const StepDocumentos: React.FC<StepDocumentosProps> = ({
  data,
  dispatch,
  onNext,
  onBack,
  isSubmitting = false,
}) => {
  const formId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [fileError, setFileError] = useState<string | null>(null);
  const [tiposTramite, setTiposTramite] = useState<TipoTramiteCatalogo[]>([]);
  const [cargandoTipos, setCargandoTipos] = useState(true);
  const [errorTipos, setErrorTipos] = useState<string | null>(null);

  useEffect(() => {
    let ignorar = false;
    const cargarTipos = async () => {
      setCargandoTipos(true);
      setErrorTipos(null);
      try {
        const resp = await apiClient.get<TipoTramiteCatalogo[]>(
          '/api/v1/tramites/tipos',
        );
        if (!ignorar) setTiposTramite(resp.data ?? []);
      } catch {
        if (!ignorar)
          setErrorTipos(
            'No se pudo cargar el catálogo de trámites. Intente nuevamente.',
          );
      } finally {
        if (!ignorar) setCargandoTipos(false);
      }
    };
    cargarTipos();
    return () => {
      ignorar = true;
    };
  }, []);

  const tramiteSeleccionado = useMemo(
    () => tiposTramite.find((t) => t.id === data.tipoTramiteId) ?? null,
    [tiposTramite, data.tipoTramiteId],
  );
  const permiteExencionDocumentos = admiteExencionTramite(tramiteSeleccionado);
  const esSinDocumentos = permiteExencionDocumentos && Boolean(data.noRequiereDocumentos);

  useEffect(() => {
    if (!tramiteSeleccionado) return;
    if (!permiteExencionDocumentos && data.noRequiereDocumentos) {
      dispatch({
        type: 'UPDATE_DOCUMENTOS',
        payload: {
          noRequiereDocumentos: false,
          numeroFolios: data.numeroFolios > 0 ? data.numeroFolios : 1,
        },
      });
    }
  }, [
    tramiteSeleccionado,
    permiteExencionDocumentos,
    data.noRequiereDocumentos,
    data.numeroFolios,
    dispatch,
  ]);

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
    if (!esSinDocumentos) {
      if (!data.numeroFolios || data.numeroFolios < 1) {
        errs.numeroFolios = 'La cantidad de folios debe ser al menos 1 folio útil.';
      } else if (data.numeroFolios > 500) {
        errs.numeroFolios = 'La cantidad máxima estimada por expediente es de 500 folios.';
      }

      // 4. Archivos adjuntos obligatorios (solo si requiere documentos)
      if (data.archivos.length === 0) {
        errs.archivos = 'Debe adjuntar al menos un documento probatorio principal en formato PDF.';
      }
    } else {
      if (data.numeroFolios < 0) {
        errs.numeroFolios = 'La cantidad de folios no puede ser negativa.';
      } else if (data.numeroFolios > 500) {
        errs.numeroFolios = 'La cantidad máxima estimada por expediente es de 500 folios.';
      }
    }

    return errs;
  }, [data, esSinDocumentos]);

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

  const handleSelectTramite = (nuevoId: string) => {
    const tramiteEncontrado = tiposTramite.find((t) => t.id === nuevoId);
    const esTramiteSinRequisitos = admiteExencionTramite(tramiteEncontrado);

    dispatch({
      type: 'UPDATE_DOCUMENTOS',
      payload: {
        tipoTramiteId: nuevoId,
        noRequiereDocumentos: esTramiteSinRequisitos,
        numeroFolios: esTramiteSinRequisitos ? 0 : (data.numeroFolios > 0 ? data.numeroFolios : 1),
      },
    });
  };

  const handleToggleNoRequiereDocumentos = (checked: boolean) => {
    if (!permiteExencionDocumentos) return;
    dispatch({
      type: 'UPDATE_DOCUMENTOS',
      payload: {
        noRequiereDocumentos: checked,
        numeroFolios: checked ? 0 : (data.numeroFolios > 0 ? data.numeroFolios : 1),
      },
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

    // Validación de tamaño máximo (25 MB)
    if (file.size > MAX_FILE_SIZE_BYTES) {
      setFileError(
        `El archivo excede el tamaño máximo permitido de 25 MB (tamaño actual: ${(
          file.size /
          (1024 * 1024)
        ).toFixed(2)} MB).`
      );
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    try {
      const buffer = await file.arrayBuffer();
      const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      const hashHex = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');

      const nuevoArchivo: ArchivoTramite = {
        nombre: file.name,
        peso: file.size,
        hashSha256: hashHex,
        storageUrl: URL.createObjectURL(file),
      };

      dispatch({
        type: 'UPDATE_DOCUMENTOS',
        payload: {
          archivos: [...data.archivos, nuevoArchivo],
        },
      });
    } catch {
      setFileError('No se pudo calcular la huella criptográfica SHA-256 del archivo seleccionado.');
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

  const handleSimularArchivoPrueba = () => {
    const dummy: ArchivoTramite = {
      nombre: 'solicitud_firmada_estudios_2026.pdf',
      peso: 154230,
      hashSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    };
    dispatch({
      type: 'UPDATE_DOCUMENTOS',
      payload: { archivos: [...data.archivos, dummy] },
    });
    setFileError(null);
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
          Seleccione el procedimiento TUPA formal, describa el petitorio y adjunte los documentos probatorios en PDF si el trámite lo exige.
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
            onChange={(e) => handleSelectTramite(e.target.value)}
            onBlur={() => markTouched('tipoTramiteId')}
            disabled={isSubmitting}
            className={`w-full rounded-lg border px-3.5 py-2.5 text-sm shadow-xs focus:outline-none focus:ring-2 transition cursor-pointer ${
              touched.tipoTramiteId && errors.tipoTramiteId
                ? 'border-red-500 bg-red-50/30 text-red-900 focus:border-red-500 focus:ring-red-200'
                : 'border-slate-300 bg-white text-slate-900 focus:border-[#006EC7] focus:ring-[#006EC7]/20'
            } disabled:bg-slate-100`}
          >
            <option value="">-- Seleccione un procedimiento oficial --</option>
            {cargandoTipos ? (
              <option disabled>
                Cargando trámites...
              </option>
            ) : errorTipos ? (
              <option disabled>{errorTipos}</option>
            ) : (
              tiposTramite.map((t) => {
                const costo = formatearCostoTramite(t);
                return (
                  <option key={t.id} value={t.id}>
                    {t.codigo} — {t.denominacion}
                    {costo ? ` — ${costo}` : ''}
                  </option>
                );
              })
            )}
          </select>
          {cargandoTipos && (
            <p id={`${formId}-tipoTramiteId-carga`} className="mt-1 text-xs text-slate-500">
              Cargando catálogo de trámites…
            </p>
          )}
          {errorTipos && !cargandoTipos && (
            <p
              id={`${formId}-tipoTramiteId-error`}
              role="alert"
              className="mt-1 text-xs text-red-600 font-medium"
            >
              {errorTipos}
            </p>
          )}
          {touched.tipoTramiteId && errors.tipoTramiteId && !cargandoTipos && !errorTipos && (
            <p
              id={`${formId}-tipoTramiteId-error`}
              role="alert"
              className="mt-1 text-xs text-red-600 font-medium"
            >
              {errors.tipoTramiteId}
            </p>
          )}
        </div>

        {/* Notificación cuando el trámite no requiere documentos */}
        {esSinDocumentos && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/80 p-3.5 text-xs text-emerald-900 flex items-start gap-2.5">
            <span className="text-base leading-none">✨</span>
            <div>
              <p className="font-bold">Procedimiento sin requisitos documentales obligatorios</p>
              <p className="text-[11px] text-emerald-800 mt-0.5">
                Este trámite no exige folios ni documentos sustentatorios en PDF según la normativa TUPA. Puede continuar directamente con su solicitud o adjuntar documentos de manera facultativa si lo desea.
              </p>
            </div>
          </div>
        )}

        {/* Casilla interactiva solo disponible cuando el TUPA admite exención */}
        <div>
          <label
            className={`flex items-center gap-2.5 rounded-lg border p-3 text-xs font-semibold transition ${
              permiteExencionDocumentos
                ? 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100/80 cursor-pointer'
                : 'border-slate-200 bg-slate-100/80 text-slate-400 cursor-not-allowed opacity-75'
            }`}
          >
            <input
              type="checkbox"
              id={`${formId}-noRequiereDocumentos`}
              checked={esSinDocumentos}
              onChange={(e) => handleToggleNoRequiereDocumentos(e.target.checked)}
              disabled={isSubmitting || !permiteExencionDocumentos}
              className="h-4 w-4 rounded border-slate-300 text-[#006EC7] focus:ring-[#006EC7] disabled:cursor-not-allowed"
            />
            <span>
              Trámite exento de requisitos documentales o PDFs adjuntos (solicitud o declaración directa)
            </span>
          </label>
          {!permiteExencionDocumentos && (
            <p className="mt-1 text-[11px] text-slate-500">
              {tramiteSeleccionado
                ? 'Este procedimiento exige documentación sustentatoria en PDF y folios según el TUPA vigente; no puede marcarse como exento.'
                : 'Seleccione primero un procedimiento TUPA para validar si admite exención documental.'}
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
            placeholder="Describa claramente su solicitud dirigida a la Dirección del Instituto de Educación Superior Tecnológico Público..."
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
            min={esSinDocumentos ? 0 : 1}
            max={500}
            required={!esSinDocumentos}
            aria-required={!esSinDocumentos}
            aria-invalid={touched.numeroFolios && Boolean(errors.numeroFolios)}
            aria-describedby={
              touched.numeroFolios && errors.numeroFolios
                ? `${formId}-numeroFolios-error`
                : undefined
            }
            value={data.numeroFolios}
            onChange={(e) =>
              handleFieldChange('numeroFolios', parseInt(e.target.value, 10) || 0)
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
              {esSinDocumentos
                ? 'Trámite virtual sin folios documentales obligatorios (0 folios).'
                : 'Número de caras numeradas o páginas útiles que componen el expediente.'}
            </p>
          )}
        </div>

        {/* 4. Carga Documentaria con cálculo de SHA-256 */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
                {esSinDocumentos ? (
                  <>Documentación Sustentatoria <span className="text-emerald-700 font-normal">(Opcional / Facultativa)</span></>
                ) : (
                  <>Documentación Sustentatoria Principal en PDF <span className="text-red-600">*</span></>
                )}
              </h3>
              <p className="text-xs text-slate-500">
                {esSinDocumentos
                  ? 'No se requiere documentación obligatoria. Puede adjuntar archivos PDF si desea sustentar facultativamente su trámite (máx. 25 MB).'
                  : 'Suba su solicitud o formulario formal en formato PDF (máximo 25 MB por archivo).'}
              </p>
              <p className="text-xs text-amber-800">
                El archivo se verifica con su huella SHA-256. El almacenamiento definitivo es la siguiente etapa.
              </p>
            </div>
            <button
              type="button"
              onClick={handleSimularArchivoPrueba}
              disabled={isSubmitting}
              className="text-xs font-bold text-[#006EC7] hover:underline self-start sm:self-auto cursor-pointer"
            >
              + Cargar PDF de prueba
            </button>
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

          {/* Error de archivo */}
          {fileError && (
            <p role="alert" className="text-xs font-semibold text-red-600">
              ⚠️ {fileError}
            </p>
          )}

          {/* Alerta si no hay archivos y el trámite exige documentos */}
          {!esSinDocumentos && touched.archivos && errors.archivos && (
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
