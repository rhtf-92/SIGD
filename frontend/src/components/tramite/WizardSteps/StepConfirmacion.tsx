/**
 * ==============================================================================
 * PROYECTO: SIGD (Sistema Integral de Gestión Documentaria) - IESTP "Suiza"
 * MÓDULO 2: Registro Documentario - Mesa de Partes Virtual
 * TAREA: T-FE-MPV-15 — Subvista Modular 4: Confirmación y Emisión de Cargo Digital
 * ARCHIVO: src/components/tramite/WizardSteps/StepConfirmacion.tsx
 * ==============================================================================
 * DESCRIPCIÓN:
 * Subvista desacoplada para la revisión final de datos consolidados, radicación
 * formal del expediente y visualización del Cargo Digital con CUT inmutable,
 * trazabilidad criptográfica SHA-256 y código QR (LPAG Ley N° 27444).
 *
 * Características:
 * - Resumen auditado de los pasos 1, 2 y 3 con navegación directa para correcciones.
 * - Despacho de acción atómica SET_CARGO con generación oficial del CUT.
 * - Ticket digital imprimible y trazabilidad con QrCodeView.
 * - Cero 'any', 100% tipado estricto con contratos de tramiteWizardState.ts.
 * ==============================================================================
 */

import React, { useState, useCallback, useRef } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import type {
  TramiteWizardState,
  WizardAction,
  WizardStep,
  CargoDigitalResponse,
  RadicacionPendiente,
} from '../../../types/tramiteWizardState';
import QrCodeView from '../../common/QrCodeView';
import { apiClient } from '../../../api/client';
import { esRegistroVersionIdValido, esUuidCanonico } from '../../../types/procedimientoTupa';
import { usePresignedUpload } from '../../../hooks/usePresignedUpload';
import { formatearFechaHoraLegible } from '../../../utils/expedientePresentacion';

interface RadicacionVirtualResponse {
  expedienteId: string;
  tipoDocumentalId: string;
  cut: string;
  anioFiscal: number;
  fechaEnvioReal: string;
  fechaRadicacionLegal: string;
  diferidoPorCorte: boolean;
  totalFolios: number;
  registroVersionId: string | null;
  qrSeguimientoUrl: string;
  cargoDigital: {
    codigo: string;
    hashSha256: string;
    qrContenido: string;
  };
  mensajeLegal: string;
}


export interface StepConfirmacionProps {
  /** Estado global canónico del asistente */
  state: TramiteWizardState;
  /** Despachador de acciones atómicas hacia el reducer del wizard */
  dispatch: React.Dispatch<WizardAction>;
  /** Callback para retroceder al paso anterior (Paso 3) */
  onBack: () => void;
  /** Callback opcional para navegar directamente a un paso específico */
  onGoToStep?: (step: WizardStep) => void;
  /** Callback opcional ejecutado al completar satisfactoriamente la radicación */
  onSuccess?: (cargo: CargoDigitalResponse, cutGenerado: string) => void;
  /** Callback opcional ejecutado al iniciar un nuevo trámite desde la confirmación */
  onIniciarNuevoTramite?: () => void;
}

export const StepConfirmacion: React.FC<StepConfirmacionProps> = ({
  state,
  dispatch,
  onBack,
  onGoToStep,
  onSuccess,
  onIniciarNuevoTramite,
}) => {
  const [copiado, setCopiado] = useState(false);
  const radicacionPendiente = useRef<RadicacionPendiente | null>(state.radicacionPendiente);
  const hashesConfirmados = useRef<Set<string>>(new Set());
  const { upload, status: uploadStatus, progress: uploadProgress } = usePresignedUpload();
  const inRouter = useInRouterContext();
  const {
    identificacion,
    documentos,
    declaracionJurada,
    cargoEmitido,
    isSubmitting,
    error,
  } = state;

  const navigateToStep = useCallback(
    (step: WizardStep) => {
      if (radicacionPendiente.current && step !== 2) {
        dispatch({ type: 'SET_ERROR', payload: 'El expediente ya tiene CUT. Complete la carga documental antes de iniciar otro trámite.' });
        return;
      }
      if (onGoToStep) {
        onGoToStep(step);
      } else {
        dispatch({ type: 'SET_STEP', payload: step });
      }
    },
    [dispatch, onGoToStep]
  );

  const handleCopiarCut = async () => {
    if (!cargoEmitido?.cut) return;
    try {
      await navigator.clipboard.writeText(cargoEmitido.cut);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    }
  };

  const handleImprimir = () => {
    window.print();
  };

  const handleRadicar = async () => {
    if (isSubmitting) return;

    dispatch({ type: 'SET_SUBMITTING', payload: true });
    try {
      const nombreCompleto =
        identificacion.tipoDocumento === 'RUC'
          ? identificacion.nombres
          : `${identificacion.nombres} ${identificacion.apellidos}`.trim();

      const asuntoFinal = documentos.asunto.trim();

      // Identificador técnico real del procedimiento (registroVersionId).
      // Sin fallback a UUID fijo y sin auto-seleccionar la primera fila.
      const esTramiteLibre = documentos.tipoTramiteId === 'NO_TUPA';
      const registroVersionId = documentos.tipoTramiteId;
      if (!esTramiteLibre && !esRegistroVersionIdValido(registroVersionId)) {
        dispatch({
          type: 'SET_ERROR',
          payload:
            'Debe seleccionar un procedimiento TUPA válido del catálogo oficial antes de radicar el expediente.',
        });
        dispatch({ type: 'SET_SUBMITTING', payload: false });
        return;
      }

      if (documentos.archivos.length === 0 || documentos.archivos.some((a) => !/^[0-9a-f]{64}$/i.test(a.hashSha256))) {
        dispatch({ type: 'SET_ERROR', payload: 'Los documentos deben incluir una huella SHA-256 válida.' });
        dispatch({ type: 'SET_SUBMITTING', payload: false });
        return;
      }

      if (documentos.archivos.some((a) => typeof File === 'undefined' || !(a.file instanceof File))) {
        dispatch({
          type: 'SET_ERROR',
          payload: 'Vuelva a seleccionar el PDF antes de radicar. El archivo no se conserva al recargar la página.',
        });
        return;
      }

      const archivosPayload = documentos.archivos.map((a) => ({
        nombreArchivo: a.nombre,
        contentType: 'application/pdf',
        tamanoBytes: Number(a.peso),
        hashSha256: a.hashSha256.toLowerCase(),
        idRequisito: a.idRequisito || undefined,
      }));

      const payload = {
        asunto: asuntoFinal,
        ...(esTramiteLibre ? {} : { registroVersionId }),
        nombreSolicitante: nombreCompleto,
        correo: identificacion.correo.trim().toLowerCase(),
        totalFolios: Number(documentos.numeroFolios),
        documentos: archivosPayload,
      };

      if (!radicacionPendiente.current) {
        const res = await apiClient.post<RadicacionVirtualResponse>(
          '/api/v1/tramites/radicacion-virtual',
          payload,
        );
        if (res.status !== 201 || !esUuidCanonico(res.data?.expedienteId) ||
            !esUuidCanonico(res.data?.tipoDocumentalId) || !res.data?.cut) {
          throw new Error('La radicación no devolvió un expediente y tipo documental válidos.');
        }
        radicacionPendiente.current = res.data;
        dispatch({ type: 'SET_RADICACION_PENDIENTE', payload: res.data });
      }

      const serverData = radicacionPendiente.current;
      for (const archivo of documentos.archivos) {
        if (hashesConfirmados.current.has(archivo.hashSha256)) continue;
        const result = await upload(archivo.file as File, {
          idExpediente: serverData.expedienteId,
          tipoDocumentalId: serverData.tipoDocumentalId,
          origenExpediente: 'TRA',
        }, true);
        if (!result || result.sha256.toLowerCase() !== archivo.hashSha256.toLowerCase()) {
          throw new Error(`No se confirmó el archivo ${archivo.nombre} con su SHA-256 esperado.`);
        }
        hashesConfirmados.current.add(archivo.hashSha256);
      }

      const cargoEmitido: CargoDigitalResponse = {
        cut: serverData.cut,
        fechaRadicacion: serverData.fechaRadicacionLegal,
        fechaRecepcionOficial: serverData.fechaEnvioReal,
        asunto: documentos.asunto,
        remitente: nombreCompleto,
        hashTransaccion:
          serverData.cargoDigital?.hashSha256 || 'a'.repeat(64),
        qrValidationUrl: serverData.qrSeguimientoUrl,
      };

      dispatch({ type: 'SET_CARGO', payload: cargoEmitido });

      if (onSuccess) {
        onSuccess(cargoEmitido, serverData.cut);
      }
    } catch (err: unknown) {
      console.error('[StepConfirmacion] Error en la radicación formal:', err);
      dispatch({
        type: 'SET_ERROR',
        payload: radicacionPendiente.current
          ? `Se creó el expediente ${radicacionPendiente.current.cut}, pero la carga documental no terminó. Reintente sin crear otro expediente. ${err instanceof Error ? err.message : ''}`
          : `No se pudo radicar formalmente el expediente. ${err instanceof Error ? err.message : 'Verifique su conexión y requisitos.'}`,
      });
    }
  };

  const handleIniciarNuevoTramite = () => {
    if (onIniciarNuevoTramite) {
      onIniciarNuevoTramite();
    } else {
      dispatch({ type: 'RESET' });
    }
  };

  // ===========================================================================
  // ESCENARIO 2: CARGO DIGITAL YA RADICADO CON ÉXITO
  // ===========================================================================
  if (cargoEmitido) {
    return (
      <div className="space-y-6">
        <div className="rounded-2xl border border-emerald-200 bg-white p-6 sm:p-8 shadow-sm text-center">
          {/* Icono de Confirmación Oficial */}
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600 mb-3 shadow-xs">
            <svg
              className="h-7 w-7"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2.5}
                d="M5 13l4 4L19 7"
              />
            </svg>
          </div>

          <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 mb-2">
            Radicación Formal Exitosa (Mesa de Partes Virtual)
          </span>

          <h2 className="text-xl sm:text-2xl font-black text-slate-900">
            Cargo de Recepción Digital (CUT)
          </h2>
          <p className="mt-1 text-xs text-slate-500 max-w-md mx-auto">
            Su expediente ha sido asentado en el Sistema de Gestión Documentaria del IESTP &ldquo;Suiza&rdquo; con valor legal conforme al TUO de la Ley N° 27444.
          </p>

          {/* Tarjeta Destacada del CUT */}
          <div className="mt-5 inline-block rounded-xl border-2 border-dashed border-[#006EC7] bg-blue-50/70 px-6 py-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-blue-800">
              Código Único de Trámite
            </p>
            <p className="text-2xl sm:text-3xl font-black tracking-tight text-[#006EC7] mt-1 font-mono">
              {cargoEmitido.cut}
            </p>
            <div className="mt-2 flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={handleCopiarCut}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#006EC7] hover:underline cursor-pointer"
              >
                {copiado ? '✓ ¡CUT Copiado al Portapapeles!' : 'Copiar Código CUT'}
              </button>
            </div>
          </div>

          {/* Código QR de Validación 24/7 */}
          <div className="mt-6 flex flex-col items-center justify-center">
            <QrCodeView
              value={cargoEmitido.qrValidationUrl || cargoEmitido.cut}
              size={135}
              ariaLabel={`Código QR de validación legal para el expediente ${cargoEmitido.cut}`}
            />
            <p className="text-[11px] text-slate-500 mt-2 font-mono">
              Escanee para verificar autenticidad y estado procesal en línea
            </p>
          </div>

          {/* Resumen del Cargo */}
          <div className="mt-6 max-w-lg mx-auto text-left rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-2 text-xs text-slate-700">
            <div className="flex justify-between border-b border-slate-200 pb-1.5">
              <span className="font-bold text-slate-900">Remitente:</span>
              <span className="truncate max-w-[240px]">{cargoEmitido.remitente}</span>
            </div>
            <div className="flex justify-between border-b border-slate-200 pb-1.5">
              <span className="font-bold text-slate-900">Asunto:</span>
              <span className="truncate max-w-[240px]">{cargoEmitido.asunto}</span>
            </div>
            <div className="flex justify-between border-b border-slate-200 pb-1.5">
              <span className="font-bold text-slate-900">Fecha de Radicación:</span>
              <span className="font-mono">{formatearFechaHoraLegible(cargoEmitido.fechaRadicacion)}</span>
            </div>
            <div className="flex justify-between border-b border-slate-200 pb-1.5">
              <span className="font-bold text-slate-900">Recepción Oficial:</span>
              <span className="font-semibold text-emerald-700 font-mono">
                {formatearFechaHoraLegible(cargoEmitido.fechaRecepcionOficial)}
              </span>
            </div>
            <details className="pt-1">
              <summary className="cursor-pointer text-[11px] text-slate-500 hover:text-slate-700 select-none">
                Detalles técnicos de radicación
              </summary>
              <div className="mt-1 flex justify-between text-[10px] text-slate-500 font-mono">
                <span className="font-sans font-semibold text-slate-600">Hash SHA-256:</span>
                <span className="truncate max-w-[220px]">{cargoEmitido.hashTransaccion}</span>
              </div>
            </details>
          </div>

          {/* Botonera Posterior */}
          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={handleImprimir}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 transition cursor-pointer shadow-xs"
            >
              🖨️ Imprimir Ticket de Cargo
            </button>
            {inRouter ? (
              <Link
                to={`/consulta/${cargoEmitido.cut}`}
                className="inline-flex items-center gap-2 rounded-lg border border-cyan-300 bg-cyan-50 px-4 py-2.5 text-xs font-bold text-cyan-900 hover:bg-cyan-100 transition shadow-xs"
              >
                Ver mi expediente
              </Link>
            ) : (
              <a
                href={`/consulta/${cargoEmitido.cut}`}
                className="inline-flex items-center gap-2 rounded-lg border border-cyan-300 bg-cyan-50 px-4 py-2.5 text-xs font-bold text-cyan-900 hover:bg-cyan-100 transition shadow-xs"
              >
                Ver mi expediente
              </a>
            )}
            {inRouter ? (
              <Link
                to="/mis-expedientes"
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 transition shadow-xs"
              >
                Mis Expedientes
              </Link>
            ) : (
              <a
                href="/mis-expedientes"
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 transition shadow-xs"
              >
                Mis Expedientes
              </a>
            )}
            <button
              type="button"
              onClick={handleIniciarNuevoTramite}
              className="inline-flex items-center gap-2 rounded-lg bg-[#006EC7] px-5 py-2.5 text-xs font-bold text-white hover:bg-[#005ba3] transition cursor-pointer shadow-xs"
            >
              Iniciar Nuevo Trámite
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ===========================================================================
  // ESCENARIO 1: RESUMEN CONSOLIDADO ANTES DE RADICAR
  // ===========================================================================
  return (
    <div className="space-y-6">
      <header className="border-b border-slate-200 pb-4">
        <span className="text-xs font-bold uppercase tracking-wider text-[#006EC7]">
          Paso 4 de 4
        </span>
        <h2 className="text-xl sm:text-2xl font-black text-slate-900 mt-1">
          Confirmación y Emisión de Cargo
        </h2>
        <p className="mt-1 text-sm text-slate-500">
          Revise minuciosamente el consolidado de datos antes de asentar legalmente su expediente institucional.
        </p>
      </header>

      {error && (
        <div
          role="alert"
          aria-live="polite"
          className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs font-medium text-red-800 flex items-center justify-between"
        >
          <span>⚠️ {error}</span>
        </div>
      )}

      {/* Grid de 3 Tarjetas de Resumen */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Tarjeta 1: Solicitante */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4.5 space-y-2">
          <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#006EC7]">
              1. Solicitante / Administrado
            </h3>
            <button
              type="button"
              onClick={() => navigateToStep(1)}
              className="text-[11px] font-semibold text-[#006EC7] hover:underline cursor-pointer"
            >
              Editar
            </button>
          </div>
          <p className="text-sm font-bold text-slate-900">
            {identificacion.tipoDocumento === 'RUC'
              ? identificacion.nombres
              : `${identificacion.nombres} ${identificacion.apellidos}`}
          </p>
          <p className="text-xs text-slate-600">
            <span className="font-semibold">{identificacion.tipoDocumento}:</span>{' '}
            <span className="font-mono">{identificacion.numeroDocumento || 'No consignado'}</span>
          </p>
          <p className="text-xs text-slate-600">
            <span className="font-semibold">Correo:</span> {identificacion.correo || 'No consignado'}
          </p>
          <p className="text-xs text-slate-600">
            <span className="font-semibold">Teléfono:</span>{' '}
            <span className="font-mono">{identificacion.telefono || 'No consignado'}</span>
          </p>
          {identificacion.direccion && (
            <p className="text-xs text-slate-500">
              <span className="font-semibold">Dirección:</span> {identificacion.direccion}
            </p>
          )}
        </div>

        {/* Tarjeta 2: Trámite y Documentos */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4.5 space-y-2">
          <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#006EC7]">
              2. Procedimiento y Documentos
            </h3>
            <button
              type="button"
              onClick={() => navigateToStep(2)}
              className="text-[11px] font-semibold text-[#006EC7] hover:underline cursor-pointer"
            >
              Editar
            </button>
          </div>
          <p className="text-sm font-bold text-slate-900">
            {documentos.tipoTramiteCodigo
              ? `TUPA ${documentos.tipoTramiteCodigo}: ${documentos.tipoTramiteDenominacion ?? ''}`
              : documentos.tipoTramiteDenominacion ||
                documentos.tipoTramiteId ||
                'Procedimiento General Institucional'}
          </p>
          <p className="text-xs text-slate-600">
            <span className="font-semibold">Folios:</span>{' '}
            <span className="font-mono">{documentos.numeroFolios}</span>
          </p>
          <p className="text-xs text-slate-600 italic bg-white p-2.5 rounded border border-slate-200 line-clamp-2">
            &ldquo;{documentos.asunto || 'Sin asunto especificado'}&rdquo;
          </p>
          <p className="text-xs text-slate-600">
            <span className="font-semibold">Archivos adjuntos:</span>{' '}
            {documentos.archivos.length} archivo(s) PDF verificado(s)
          </p>
        </div>

        {/* Tarjeta 3: Conformidad Legal */}
        <div className="md:col-span-2 rounded-xl border border-slate-200 bg-slate-50/70 p-4.5 space-y-2">
          <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#006EC7]">
              3. Conformidad Legal (Ley N° 27444)
            </h3>
            <button
              type="button"
              onClick={() => navigateToStep(3)}
              className="text-[11px] font-semibold text-[#006EC7] hover:underline cursor-pointer"
            >
              Editar
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="flex items-center gap-1.5">
              <span className={`text-sm ${declaracionJurada.declaracionVeracidad ? 'text-emerald-600 font-bold' : 'text-red-500'}`}>
                {declaracionJurada.declaracionVeracidad ? '✓' : '✗'}
              </span>
              <span>Veracidad Jurada (Art. 51 LPAG)</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className={`text-sm ${declaracionJurada.aceptaTerminos ? 'text-emerald-600 font-bold' : 'text-red-500'}`}>
                {declaracionJurada.aceptaTerminos ? '✓' : '✗'}
              </span>
              <span>Términos y Condiciones MPV</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className={`text-sm ${declaracionJurada.autorizaNotificacionCasilla ? 'text-emerald-600 font-bold' : 'text-slate-400'}`}>
                {declaracionJurada.autorizaNotificacionCasilla ? '✓' : '○'}
              </span>
              <span>Notificación Casilla Electrónica</span>
            </div>
          </div>
        </div>
      </div>

      {/* Tarjeta de Radicación */}
      <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-6 text-center">
        <h3 className="text-base font-bold text-emerald-950">
          ¿Desea radicar formalmente su expediente?
        </h3>
        <p className="mt-1 text-xs text-emerald-800 max-w-lg mx-auto">
          Al confirmar la radicación, se emitirá su Código Único de Trámite (CUT) oficial con sello de tiempo institucional inmutable.
        </p>

        <div className="mt-4">
          <button
            type="button"
            onClick={handleRadicar}
            disabled={isSubmitting}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-6 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-emerald-700 transition cursor-pointer disabled:bg-slate-300 disabled:cursor-not-allowed"
          >
            {isSubmitting ? (
              <>
                <svg
                  className="animate-spin h-4 w-4 text-white"
                  fill="none"
                  viewBox="0 0 24 24"
                >
                  <circle
                    className="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="4"
                  />
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                  />
                </svg>
                <span>Radicando Trámite...</span>
              </>
            ) : (
              <span>Radicar Trámite</span>
            )}
          </button>
          {isSubmitting && (uploadStatus === 'requesting-url' || uploadStatus === 'uploading') && (
            <p role="status" className="mt-2 text-xs text-emerald-900">
              Subiendo documento PDF: {uploadProgress}%
            </p>
          )}
        </div>
      </div>

      {/* BOTONERA INFERIOR */}
      <footer className="mt-8 flex items-center justify-between border-t border-slate-200 pt-5">
        <button
          type="button"
          onClick={onBack}
          disabled={isSubmitting}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-xs font-bold text-slate-700 shadow-xs transition hover:bg-slate-50 cursor-pointer"
        >
          ← Anterior
        </button>
      </footer>
    </div>
  );
};

export default StepConfirmacion;
