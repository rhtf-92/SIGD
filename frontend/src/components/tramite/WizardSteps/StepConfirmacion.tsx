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

import React, { useState, useCallback, useEffect } from 'react';
import { Link } from 'react-router-dom';
import type {
  TramiteWizardState,
  WizardAction,
  WizardStep,
  CargoDigitalResponse,
} from '../../../types/tramiteWizardState';
import { apiClient } from '../../../api/client';
import { ApiHttpError } from '../../../types/api';
import { etiquetaEstadoPago, obtenerLiquidacionTramite } from '../../../services/tesoreriaService';
import type { LiquidacionTramiteDto, OrdenPagoResumen } from '../../../types/tesoreria';

function formatearFechaLima(valor: string | null | undefined): string {
  if (!valor) return 'No registrada';
  const fecha = new Date(valor);
  if (Number.isNaN(fecha.getTime())) return valor;
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(fecha);
}

interface RadicacionVirtualResponse {
  expedienteId: string;
  cut: string;
  anioFiscal: number;
  fechaEnvioReal: string;
  fechaRadicacionLegal: string;
  diferidoPorCorte: boolean;
  totalFolios: number;
  qrSeguimientoUrl: string;
  cargoDigital: {
    codigo: string;
    hashSha256: string;
    qrContenido: string;
  };
  mensajeLegal: string;
  pago?: OrdenPagoResumen | null;
}

interface TipoTramiteCatalogo {
  id: string;
  codigo: string;
  denominacion: string;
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
}

export const StepConfirmacion: React.FC<StepConfirmacionProps> = ({
  state,
  dispatch,
  onBack,
  onGoToStep,
  onSuccess,
}) => {
  const [copiado, setCopiado] = useState(false);
  const {
    identificacion,
    documentos,
    declaracionJurada,
    cargoEmitido,
    isSubmitting,
    error,
  } = state;

  const [tiposTramite, setTiposTramite] = useState<TipoTramiteCatalogo[]>([]);
  const [cargandoTipos, setCargandoTipos] = useState(true);
  const [liquidacion, setLiquidacion] = useState<LiquidacionTramiteDto | null>(null);

  const textoTipoTramite = (() => {
    if (cargandoTipos || !documentos.tipoTramiteId) return 'Procedimiento seleccionado';
    const encontrado = tiposTramite.find((t) => t.id === documentos.tipoTramiteId);
    return encontrado ? `${encontrado.codigo} — ${encontrado.denominacion}` : 'Procedimiento seleccionado';
  })();

  const navigateToStep = useCallback(
    (step: WizardStep) => {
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

  useEffect(() => {
    let ignorar = false;
    (async () => {
      try {
        const res = await apiClient.get<TipoTramiteCatalogo[]>('/api/v1/tramites/tipos');
        if (!ignorar) {
          setTiposTramite(res.data);
          setCargandoTipos(false);
        }
      } catch {
        if (!ignorar) setCargandoTipos(false);
      }
    })();
    return () => {
      ignorar = true;
    };
  }, []);

  useEffect(() => {
    let ignorar = false;
    const idTramite = documentos.tipoTramiteId;
    if (!idTramite || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idTramite)) {
      setLiquidacion(null);
      return;
    }
    obtenerLiquidacionTramite(idTramite)
      .then((liq) => {
        if (!ignorar) setLiquidacion(liq);
      })
      .catch(() => {
        if (!ignorar) setLiquidacion(null);
      });
    return () => {
      ignorar = true;
    };
  }, [documentos.tipoTramiteId]);

  const handleRadicar = async () => {
    if (isSubmitting) return;

    dispatch({ type: 'SET_SUBMITTING', payload: true });
    try {
      const nombreCompleto =
        identificacion.tipoDocumento === 'RUC'
          ? identificacion.nombres
          : `${identificacion.nombres} ${identificacion.apellidos}`.trim();

      const asuntoFinal =
        documentos.asunto.trim().length >= 10
          ? documentos.asunto.trim()
          : `${documentos.asunto.trim()} - Solicitud de Trámite Institucional`;

      const idTipoTramite = documentos.tipoTramiteId;
      const esUuidValido =
        Boolean(idTipoTramite) &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idTipoTramite);
      if (!esUuidValido) {
        dispatch({ type: 'SET_SUBMITTING', payload: false });
        dispatch({
          type: 'SET_ERROR',
          payload:
            'El trámite seleccionado no es válido. Elija un procedimiento del catálogo oficial antes de radicar.',
        });
        return;
      }

            if (!documentos.noRequiereDocumentos && documentos.archivos.length === 0) {
        dispatch({ type: 'SET_SUBMITTING', payload: false });
        dispatch({ type: 'SET_ERROR', payload: 'Debe adjuntar al menos un archivo PDF antes de radicar.' });
        return;
      }
      const archivoInvalido = documentos.archivos.some(
        (a) => !a.hashSha256 || !/^[0-9a-f]{64}$/i.test(a.hashSha256) || !(Number(a.peso) > 0),
      );
      if (archivoInvalido) {
        dispatch({ type: 'SET_SUBMITTING', payload: false });
        dispatch({ type: 'SET_ERROR', payload: 'Un archivo no tiene huella o tamano valido. Vuelva a adjuntarlo.' });
        return;
      }
      const correoReal = identificacion.correo.trim().toLowerCase();
      if (nombreCompleto.length < 2 || !correoReal) {
        dispatch({ type: 'SET_SUBMITTING', payload: false });
        dispatch({ type: 'SET_ERROR', payload: 'Faltan el nombre o el correo del solicitante. Vuelva al paso 1.' });
        return;
      }

      const archivosPayload = documentos.archivos.map((a) => ({
        nombreArchivo: a.nombre,
        contentType: 'application/pdf',
        tamanoBytes: Number(a.peso),
        hashSha256: a.hashSha256.toLowerCase(),
      }));

      const totalFoliosPayload = documentos.noRequiereDocumentos
        ? (documentos.archivos.length > 0 ? Number(documentos.numeroFolios || 0) : 0)
        : Number(documentos.numeroFolios);

      const direccionTrim = (identificacion.direccion ?? '').trim();
      const payload = {
        asunto: asuntoFinal,
        idTipoTramiteTupa: idTipoTramite,
        nombreSolicitante: nombreCompleto,
        tipoDocumento: identificacion.tipoDocumento,
        numeroDocumento: identificacion.numeroDocumento.trim(),
        nombres: identificacion.nombres.trim(),
        apellidos: (identificacion.apellidos ?? '').trim(),
        telefono: identificacion.telefono.trim(),
        ...(direccionTrim ? { direccion: direccionTrim } : {}),
        correo: correoReal,
        totalFolios: totalFoliosPayload,
        documentos: archivosPayload,
      };

      const res = await apiClient.post<RadicacionVirtualResponse>(
        '/api/v1/tramites/radicacion-virtual',
        payload,
      );

      const serverData = res.data;
      const cargoEmitido: CargoDigitalResponse = {
        cut: serverData.cut,
        fechaRadicacion: serverData.fechaRadicacionLegal,
        fechaRecepcionOficial: serverData.fechaEnvioReal,
        asunto: documentos.asunto,
        remitente: nombreCompleto,
        hashTransaccion:
          serverData.cargoDigital?.hashSha256 ?? '',
        qrValidationUrl: serverData.qrSeguimientoUrl,
        totalFolios: serverData.totalFolios ?? totalFoliosPayload,
        pago: serverData.pago ?? null,
      };

      dispatch({ type: 'SET_CARGO', payload: cargoEmitido });

      if (onSuccess) {
        onSuccess(cargoEmitido, serverData.cut);
      }
    } catch (err: unknown) {
      console.error('[StepConfirmacion] Error en la radicación formal:', err);
      const detail =
        err instanceof ApiHttpError
          ? err.problemDetails.invalidParams?.[0]?.reason || err.problemDetails.detail
          : null;
      dispatch({
        type: 'SET_ERROR',
        payload:
          detail ||
          'No se pudo radicar formalmente el expediente en la sede digital. Verifique su conexión y requisitos.',
      });
    }
  };

  const handleIniciarNuevoTramite = () => {
    dispatch({ type: 'RESET' });
  };

  // ===========================================================================
  // ESCENARIO 2: CARGO DIGITAL YA RADICADO CON ÉXITO
  // ===========================================================================
  if (cargoEmitido) {
    return (
      <div className="space-y-6">
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-sm [print-color-adjust:exact] [-webkit-print-color-adjust:exact]">
          {/* Cabecera Institucional */}
          <div className="bg-[#0B2545] text-white px-6 py-4 border-b-4 border-amber-400">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3.5 text-left">
                <img
                  src="/img/logo.jpg"
                  alt='Escudo oficial del IESTP "Suiza"'
                  className="h-12 w-12 rounded-xl border-2 border-amber-400/80 bg-white object-cover p-0.5 shrink-0"
                />
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-amber-300">
                    Radicación Formal Exitosa · Mesa de Partes Virtual
                  </p>
                  <h2 className="text-base sm:text-lg font-extrabold leading-tight">
                    IESTP &ldquo;Suiza&rdquo; — Constancia Oficial de Recepción
                  </h2>
                  <p className="text-[11px] text-blue-100">
                    Pucallpa, Ucayali · TUO de la Ley N.° 27444
                  </p>
                </div>
              </div>
              <span className="hidden sm:inline-block rounded-full bg-emerald-500/20 border border-emerald-300/50 px-3 py-1 text-[11px] font-bold text-emerald-200">
                Asentado
              </span>
            </div>
          </div>

          <div className="p-6 sm:p-8 text-center">
            {/* Tarjeta Destacada del CUT */}
            <div className="inline-block rounded-xl border-2 border-[#0B2545]/25 bg-blue-50/70 px-6 py-4">
              <p className="text-[11px] font-bold uppercase tracking-wider text-blue-800">
                Código Único de Trámite (CUT)
              </p>
              <p className="text-2xl sm:text-3xl font-black tracking-tight text-[#0B2545] mt-1 font-mono">
                {cargoEmitido.cut}
              </p>
              <div className="mt-2 flex items-center justify-center gap-2 print:hidden">
                <button
                  type="button"
                  onClick={handleCopiarCut}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#006EC7] hover:underline cursor-pointer"
                >
                  {copiado ? '✓ ¡CUT Copiado al Portapapeles!' : 'Copiar Código CUT'}
                </button>
              </div>
            </div>

            {/* Resumen del Cargo */}
            <div className="mt-6 max-w-lg mx-auto text-left rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-2 text-xs text-slate-700">
              <div className="flex justify-between gap-3 border-b border-slate-200 pb-1.5">
                <span className="font-bold text-slate-900">Remitente:</span>
                <span className="text-right font-medium">{cargoEmitido.remitente}</span>
              </div>
              <div className="flex justify-between gap-3 border-b border-slate-200 pb-1.5">
                <span className="font-bold text-slate-900">Asunto:</span>
                <span className="text-right">{cargoEmitido.asunto}</span>
              </div>
              <div className="flex justify-between gap-3 border-b border-slate-200 pb-1.5">
                <span className="font-bold text-slate-900">Cómputo Legal (Lima):</span>
                <span className="font-mono">{formatearFechaLima(cargoEmitido.fechaRadicacion)}</span>
              </div>
              <div className="flex justify-between gap-3 border-b border-slate-200 pb-1.5">
                <span className="font-bold text-slate-900">Recepción Real (Lima):</span>
                <span className="font-semibold text-emerald-700 font-mono">
                  {formatearFechaLima(cargoEmitido.fechaRecepcionOficial)}
                </span>
              </div>
              <div className="flex justify-between gap-3 pt-0.5">
                <span className="font-bold text-slate-900">Hash SHA-256:</span>
                <span className="text-[10px] text-slate-500 font-mono truncate max-w-[240px]">
                  {cargoEmitido.hashTransaccion}
                </span>
              </div>
              {cargoEmitido.pago && (
                <div className="border-t border-slate-200 pt-2 space-y-1">
                  <div className="flex justify-between">
                    <span className="font-bold text-slate-900">Orden de Pago Tesorería:</span>
                    <span className="font-mono font-semibold text-blue-800">{cargoEmitido.pago.codigoOrden}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="font-bold text-slate-900">Monto / Estado:</span>
                    <span className="font-semibold text-slate-900">
                      S/ {cargoEmitido.pago.montoRequerido.toFixed(2)} · {etiquetaEstadoPago(cargoEmitido.pago.estado)}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Botonera Posterior */}
            <div className="mt-7 flex flex-wrap justify-center gap-3 print:hidden">
              {cargoEmitido.pago &&
                cargoEmitido.pago.estado !== 'VALIDADO' &&
                cargoEmitido.pago.estado !== 'EXONERADO' && (
                  <Link
                    to={`/tesoreria?cut=${encodeURIComponent(cargoEmitido.cut)}`}
                    className="inline-flex items-center gap-2 rounded-lg bg-amber-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-amber-700 transition shadow-xs"
                  >
                    Pagar / Registrar Comprobante →
                  </Link>
                )}
              <button
                type="button"
                onClick={handleImprimir}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 transition cursor-pointer shadow-xs"
              >
                Descargar / Imprimir Cargo (PDF)
              </button>
              <button
                type="button"
                onClick={handleIniciarNuevoTramite}
                className="inline-flex items-center gap-2 rounded-lg bg-[#006EC7] px-6 py-2.5 text-xs font-bold text-white hover:bg-[#005ba3] transition cursor-pointer shadow-xs"
              >
                Iniciar Nuevo Trámite
              </button>
            </div>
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
            {textoTipoTramite}
          </p>
          <p className="text-xs text-slate-600">
            <span className="font-semibold">Folios:</span>{' '}
            <span className="font-mono">
              {documentos.noRequiereDocumentos && (!documentos.numeroFolios || documentos.numeroFolios === 0)
                ? '0 (Trámite virtual sin folios documentales)'
                : documentos.numeroFolios}
            </span>
          </p>
          <p className="text-xs text-slate-600 italic bg-white p-2.5 rounded border border-slate-200 line-clamp-2">
            &ldquo;{documentos.asunto || 'Sin asunto especificado'}&rdquo;
          </p>
          <p className="text-xs text-slate-600">
            <span className="font-semibold">Archivos adjuntos:</span>{' '}
            {documentos.archivos.length === 0 && documentos.noRequiereDocumentos
              ? 'Sin documentos adjuntos (Trámite no requiere folios ni sustento en PDF)'
              : `${documentos.archivos.length} archivo(s) PDF verificado(s)`}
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

        {/* Tarjeta 4: Derecho de Tramitación y Medios de Pago (solo al final del wizard) */}
        {liquidacion && (
          <div className="md:col-span-2 rounded-xl border border-blue-200 bg-blue-50/50 p-4.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-200 pb-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-blue-900">
                4. Pago en Tesorería (Derecho de Tramitación)
              </h3>
              <span className="font-mono text-base font-black text-blue-900">
                {liquidacion.requierePago ? `S/ ${liquidacion.monto.toFixed(2)}` : 'Gratuito (S/ 0.00)'}
              </span>
            </div>

            {liquidacion.requierePago ? (
              <>
                <p className="text-xs text-slate-700">
                  Al radicar su trámite se generará su orden de pago. Sin pago validado en Tesorería el expediente no avanzará hacia Subdirección.
                </p>
                {liquidacion.mediosPagoActivos.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    {liquidacion.mediosPagoActivos.map((mp) => {
                      const destino = [mp.entidadFinanciera, mp.numeroCuentaODestino]
                        .map((v) => v?.trim())
                        .filter(Boolean)
                        .join(' · ');
                      const beneficiario = mp.beneficiario?.trim() ?? '';
                      const instrucciones = mp.instrucciones?.trim() ?? '';
                      const tieneDetalle = Boolean(beneficiario || destino || instrucciones);
                      return (
                        <div key={mp.codigo} className="rounded-lg border border-blue-200 bg-white p-3 space-y-1">
                          <p className="font-bold text-slate-900">
                            {mp.nombre} ({mp.codigo})
                          </p>
                          {beneficiario && (
                            <p className="text-slate-700">
                              <span className="font-semibold">A quién pagar:</span> {beneficiario}
                            </p>
                          )}
                          {destino && (
                            <p className="text-slate-700">
                              <span className="font-semibold">Destino:</span> {destino}
                            </p>
                          )}
                          {instrucciones && <p className="text-slate-600">{instrucciones}</p>}
                          {!tieneDetalle && (
                            <p className="text-slate-500">
                              Consulte en Tesorería las indicaciones para este medio de pago.
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="rounded-lg border border-blue-200 bg-white p-3 text-xs text-slate-600">
                    Aún no hay medios de pago habilitados en línea. Consulte en Tesorería del instituto cómo efectuar el pago con su código CUT.
                  </p>
                )}
              </>
            ) : (
              <p className="text-xs text-emerald-800 font-medium">
                Este procedimiento es gratuito y no requiere pago en Tesorería.
              </p>
            )}
          </div>
        )}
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
