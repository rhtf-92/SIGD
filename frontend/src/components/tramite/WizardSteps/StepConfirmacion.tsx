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

import React, { useState, useCallback, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type {
  TramiteWizardState,
  WizardAction,
  WizardStep,
  CargoDigitalResponse,
  FutExpedienteResumen,
  NotificacionCorreoFutEstado,
} from '../../../types/tramiteWizardState';
import QrCodeView from '../../common/QrCodeView';
import { apiClient } from '../../../api/client';
import { useAuthStore } from '../../../stores/authStore';
import { ApiHttpError } from '../../../types/api';
import { contieneDatosDemoResiduales, TRAMITE_WIZARD_STORAGE_KEY } from '../../../hooks/useTramiteWizardReducer';
import { publicDraftOwner } from '../../../services/radicacionPublicaService';
import { submitPublicRequest, completePublicSubmission, publicTrackingUrl, publicAvailability } from '../../../services/radicacionPublicaService';
import { descargarDocumentoSeguro, descargarFutSeguro, reenviarCorreoFutSeguro } from '../../../services/descargaDocumentoService';
import { Link, useLocation } from 'react-router-dom';
import { OrdenPosteriorRadicacion, type EstadoOrdenPosterior } from '../OrdenPosteriorRadicacion';
import { VerificacionIdentidadCard } from '../VerificacionIdentidadCard';
import { formatearFechaPeru, formatearHoraPeru } from '../../../utils/fechaPeru';

interface RadicacionVirtualResponse {
  tesoreria?: EstadoOrdenPosterior;
  expedienteId: string;
  cut: string;
  numeroExpediente?: string;
  anioFiscal: number;
  fechaEnvioReal: string;
  fechaRadicacionLegal: string;
  diferidoPorCorte: boolean;
  totalFolios: number;
  qrSeguimientoUrl: string;
  tokenSeguimiento?: string;
  enlaceSeguro?: string;
  categoriaProcedimiento?: 'TRAMITE' | 'VENTA' | 'ALQUILER';
  areaDestinatariaNombre?: string;
  areaActualNombre?: string;
  etapaActual?: string;
  estadoExpediente?: string;
  proximaAccion?: string;
  esUsuarioExterno?: boolean;
  recursoSolicitado?: string | null;
  fechaSolicitada?: string | null;
  horarioSolicitado?: string | null;
  fut?: FutExpedienteResumen;
  notificacionCorreo?: NotificacionCorreoFutEstado;
  cargoDigital: {
    codigo: string;
    hashSha256: string;
    qrContenido: string;
  };
  mensajeLegal: string;
}

interface TipoTramiteFormal {
  id: string;
  codigo: string;
  denominacion: string;
  descripcion?: string | null;
  vigente: true;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validarCatalogoFormal(data: unknown): TipoTramiteFormal[] | null {
  if (!Array.isArray(data)) return null;
  const resultado: TipoTramiteFormal[] = [];
  const ids = new Set<string>();
  const codigos = new Set<string>();
  for (const item of data) {
    if (
      typeof item !== 'object' || item === null ||
      !('id' in item) || typeof item.id !== 'string' || !UUID_RE.test(item.id) ||
      !('codigo' in item) || typeof item.codigo !== 'string' || !item.codigo.trim() ||
      !('denominacion' in item) || typeof item.denominacion !== 'string' || !item.denominacion.trim() ||
      !('vigente' in item) || item.vigente !== true ||
      ('descripcion' in item && item.descripcion !== null && typeof item.descripcion !== 'string')
    ) return null;
    const id = item.id.toLowerCase();
    const codigo = item.codigo.trim();
    if (ids.has(id) || codigos.has(codigo)) return null;
    ids.add(id);
    codigos.add(codigo);
    resultado.push({ id: item.id, codigo, denominacion: item.denominacion, descripcion: 'descripcion' in item ? item.descripcion as string | null : undefined, vigente: true });
  }
  return resultado;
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
  /** Evita duplicar la constancia en pantalla mientras CargoDigitalModal está abierto */
  ocultarConstancia?: boolean;
}

function EnlaceInicioSesionParaRetomar(): React.ReactElement {
  let location: { pathname: string; search: string; hash: string } | null = null;
  try {
    location = useLocation();
  } catch {
    location = null;
  }
  if (!location) {
    return (
      <a href="/login" className="font-bold underline">
        Iniciar sesion y volver a la solicitud
      </a>
    );
  }
  return (
    <Link
      to="/login"
      state={{ from: { pathname: location.pathname, search: location.search, hash: location.hash } }}
      className="font-bold underline"
    >
      Iniciar sesion y volver a la solicitud
    </Link>
  );
}

export const StepConfirmacion: React.FC<StepConfirmacionProps> = ({
  state,
  dispatch,
  onBack,
  onGoToStep,
  onSuccess,
  ocultarConstancia = false,
}) => {
  const queryClient = useQueryClient();
  const isAuthenticated = useAuthStore(auth => auth.isAuthenticated);
  const [disponiblePublico, setDisponiblePublico] = useState(false);
  const esPublico = !isAuthenticated && disponiblePublico;
  const esCiudadano = useAuthStore(auth => auth.usuario?.rol === 'CIUDADANO' || Boolean(auth.usuario?.roles?.includes('CIUDADANO')));
  const envioEnCurso = useRef(false);
  const alertaEnvioRef = useRef<HTMLDivElement>(null);
  const [copiado, setCopiado] = useState(false);
  const [descargandoFut, setDescargandoFut] = useState(false);
  const [descargandoOrden, setDescargandoOrden] = useState(false);
  const [errorFut, setErrorFut] = useState<string | null>(null);
  const [reenviandoCorreo, setReenviandoCorreo] = useState(false);
  const [correoEstadoLocal, setCorreoEstadoLocal] = useState<NotificacionCorreoFutEstado | null>(null);
  const [requiereVerificacionIdentidad, setRequiereVerificacionIdentidad] = useState(false);
  const [tiposFormales, setTiposFormales] = useState<TipoTramiteFormal[]>([]);
  const [ordenPosterior,setOrdenPosterior]=useState<{expedienteId:string;inicial?:EstadoOrdenPosterior}|null>(null);
  const [estadoCatalogo, setEstadoCatalogo] = useState<'cargando' | 'disponible' | 'error'>('cargando');
  const [intentoCatalogo, setIntentoCatalogo] = useState(0);
  const {
    identificacion,
    documentos,
    declaracionJurada,
    cargoEmitido,
    isSubmitting,
    error,
  } = state;

  useEffect(() => {
    const controller = new AbortController();
    setEstadoCatalogo('cargando');
    apiClient.get<unknown>('/api/v1/tramites/tipos', { signal: controller.signal })
      .then((respuesta) => {
        if (controller.signal.aborted) return;
        const tipos = validarCatalogoFormal(respuesta.data);
        if (!tipos) {
          setTiposFormales([]);
          setEstadoCatalogo('error');
          return;
        }
        setTiposFormales(tipos);
        setEstadoCatalogo('disponible');
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setTiposFormales([]);
          setEstadoCatalogo('error');
        }
      });
    return () => controller.abort();
  }, [intentoCatalogo]);

  const tipoSeleccionado = tiposFormales.find((tipo) => tipo.id === documentos.tipoTramiteId);
  const [avisoDemo, setAvisoDemo] = useState<string | null>(null);
  useEffect(() => {
    let activo = true;
    publicAvailability().then(tipos => {
      const tipo = tipos.find(t => t.id === documentos.tipoTramiteId);
      if (activo) {
        setDisponiblePublico(Boolean(tipo?.habilitado));
        setAvisoDemo(tipo?.omisionPagoDemo && !documentos.ordenPagoId ? tipo.motivo : null);
      }
    }).catch(() => {
      if (activo) {
        setDisponiblePublico(false);
        setAvisoDemo(null);
      }
    });
    return () => { activo = false; };
  }, [isAuthenticated, documentos.tipoTramiteId, documentos.ordenPagoId]);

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

  const handleVerFut = async () => {
    if (!cargoEmitido || descargandoFut) return;
    setErrorFut(null);
    setDescargandoFut(true);
    try {
      const target = cargoEmitido.expedienteId || cargoEmitido.cut;
      const res = await descargarFutSeguro(target, cargoEmitido.cut, {
        tokenSeguimiento: cargoEmitido.tokenSeguimiento,
        publico: esPublico,
        abrirEnPestaña: true,
      });
      if (!res.ok) {
        setErrorFut(res.detalle || res.mensaje);
      }
    } catch (err) {
      setErrorFut(err instanceof Error ? err.message : 'No se pudo abrir el FUT PDF.');
    } finally {
      setDescargandoFut(false);
    }
  };

  const handleDescargarFut = async () => {
    if (!cargoEmitido || descargandoFut) return;
    setErrorFut(null);
    setDescargandoFut(true);
    try {
      const target = cargoEmitido.expedienteId || cargoEmitido.cut;
      const res = await descargarFutSeguro(target, cargoEmitido.cut, {
        tokenSeguimiento: cargoEmitido.tokenSeguimiento,
        publico: esPublico,
        abrirEnPestaña: false,
      });
      if (!res.ok) {
        setErrorFut(res.detalle || res.mensaje);
      }
    } catch (err) {
      setErrorFut(err instanceof Error ? err.message : 'No se pudo descargar el FUT PDF.');
    } finally {
      setDescargandoFut(false);
    }
  };

  const handleReintentarCorreoFut = async () => {
    if (!cargoEmitido || reenviandoCorreo) return;
    setErrorFut(null);
    setReenviandoCorreo(true);
    try {
      const target = cargoEmitido.expedienteId || cargoEmitido.cut;
      const res = await reenviarCorreoFutSeguro(target, cargoEmitido.cut, {
        tokenSeguimiento: cargoEmitido.tokenSeguimiento,
        publico: esPublico,
      });
      if (res.ok && res.data) {
        setCorreoEstadoLocal(res.data);
      } else {
        setErrorFut(res.error || 'No se pudo reintentar el envío de correo.');
      }
    } finally {
      setReenviandoCorreo(false);
    }
  };

  const handleRadicar = async () => {
    if (isSubmitting || envioEnCurso.current) return;
    if (!state.declaracionJurada.declaracionVeracidad) {
      dispatch({
        type: 'SET_ERROR',
        payload: 'Debe aceptar la Declaración de Veracidad en el Paso 3 antes de completar la radicación.',
      });
      return;
    }
    if (!esPublico && !useAuthStore.getState().accessToken) {
      dispatch({
        type: 'SET_ERROR',
        payload: 'Inicie sesion con una cuenta vinculada a una persona para radicar la solicitud.',
      });
      return;
    }

    if (estadoCatalogo !== 'disponible') {
      dispatch({
        type: 'SET_ERROR',
        payload: 'No se pudo verificar el catálogo formal vigente. No se envió la radicación; vuelva al paso anterior e inténtelo nuevamente.',
      });
      return;
    }

    if (!UUID_RE.test(documentos.tipoTramiteId) || !tipoSeleccionado) {
      dispatch({
        type: 'SET_ERROR',
        payload: 'La selección guardada no tiene un vínculo UUID único con un tipo formal vigente. Vuelva al paso 2 y seleccione nuevamente; no se resolvieron códigos antiguos por semejanza.',
      });
      return;
    }

    if (documentos.archivos.some((a) =>
      !a.storageUrl || !/^expedientes\/\d{4}\/[0-9a-f-]+\.(pdf|jpe?g|png)$/i.test(a.storageUrl) ||
      !/^[0-9a-f]{64}$/i.test(a.hashSha256) || !Number.isInteger(a.peso) || a.peso <= 0
    )) {
      dispatch({ type: 'SET_ERROR', payload: 'Debe volver al paso 2 y subir los documentos al almacenamiento institucional antes de radicar.' });
      return;
    }
    const nombresLimpios = identificacion.nombres.trim().replace(/\s+/g, ' ');
    const apellidosLimpios = identificacion.apellidos.trim().replace(/\s+/g, ' ');
    const nombreCompleto =
        identificacion.tipoDocumento === 'RUC'
          ? nombresLimpios
          : [nombresLimpios, apellidosLimpios].filter(Boolean).join(' ');
    const asuntoFinal = documentos.asunto.trim();
    const correo = identificacion.correo.trim().toLowerCase();
    if (asuntoFinal.length < 10 || asuntoFinal.length > 500 || nombreCompleto.length < 2 || nombreCompleto.length > 120
        || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo) || correo.length > 150
        || !identificacion.numeroDocumento.trim() || identificacion.numeroDocumento.length > 20
        || !Number.isInteger(documentos.numeroFolios)
        || (documentos.archivos.length === 0 ? documentos.numeroFolios !== 0 : documentos.numeroFolios < 1)
        || documentos.numeroFolios > 5000) {
      dispatch({ type: 'SET_ERROR', payload: 'Revise la identificación, el correo, el asunto y los folios en los pasos anteriores. No se sustituirán datos faltantes para enviar la solicitud.' });
      return;
    }
    envioEnCurso.current = true;
    dispatch({ type: 'SET_SUBMITTING', payload: true });
    try {

      const idTipoTramite = tipoSeleccionado.id;

      const archivosPayload = documentos.archivos.map((a) => {
              const lower = a.nombre.toLowerCase();
              const contentType = lower.endsWith('.png')
                ? 'image/png'
                : (lower.endsWith('.jpg') || lower.endsWith('.jpeg'))
                ? 'image/jpeg'
                : 'application/pdf';
              return {
                nombreArchivo: a.nombre,
                contentType,
                tamanoBytes: a.peso,
                hashSha256: a.hashSha256.toLowerCase(),
                storagePath: a.storageUrl,
                ...(a.clasificacion ? { clasificacion: a.clasificacion, requisitoId: a.requisitoId } : {
                  tipoDocumentalCodigo: a.tipoDocumentalCodigo,
                  tipoDocumentalId: a.tipoDocumentalId,
                }),
              };
            });

      const domicilioCompuesto = [
        identificacion.direccion?.trim(),
        identificacion.distrito?.trim(),
        identificacion.provincia?.trim(),
        identificacion.departamento?.trim(),
      ]
        .filter(Boolean)
        .join(', ');

      const datosProcLimpios = documentos.datosProcedimiento
        ? Object.fromEntries(
            Object.entries(documentos.datosProcedimiento)
              .map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v])
              .filter(([, v]) => v !== '' && v !== null && v !== undefined),
          )
        : undefined;

      const payload = {
        asunto: asuntoFinal,
        idTipoTramiteTupa: idTipoTramite,
        tipoDocumento: identificacion.tipoDocumento,
        numeroDocumento: identificacion.numeroDocumento,
        nombreSolicitante: nombreCompleto,
        correo,
        totalFolios: documentos.numeroFolios,
        declaracionVeracidad: state.declaracionJurada.declaracionVeracidad,
        ...(state.declaracionJurada.versionDeclaracionVeracidad
          ? { versionDeclaracionVeracidad: state.declaracionJurada.versionDeclaracionVeracidad }
          : {}),
        ...(documentos.descripcionSolicitud?.trim()
          ? { descripcionSolicitud: documentos.descripcionSolicitud.trim() }
          : {}),
        ...(identificacion.telefono?.trim() ? { telefono: identificacion.telefono.trim() } : {}),
        ...(domicilioCompuesto ? { domicilio: domicilioCompuesto } : {}),
        ...(datosProcLimpios && Object.keys(datosProcLimpios).length > 0
          ? { datosProcedimiento: datosProcLimpios }
          : {}),
        ...(documentos.ordenPagoId ? { ordenPagoId: documentos.ordenPagoId } : {}),
        ...(documentos.programaId ? { programaId: documentos.programaId } : {}),
        documentos: archivosPayload,
      };

      const res = esPublico ? await submitPublicRequest<RadicacionVirtualResponse>({ ...payload,
        nombres: nombresLimpios, apellidos: apellidosLimpios, telefono: identificacion.telefono.trim(),
        declaracionVeracidad: state.declaracionJurada.declaracionVeracidad, aceptaTerminos: state.declaracionJurada.aceptaTerminos,
      }) : await apiClient.post<RadicacionVirtualResponse>(
        '/api/v1/tramites/radicacion-virtual',
        payload,
      );

      const serverData = res.data;
      if (res.status !== 201 || !serverData ||
          !UUID_RE.test(serverData.expedienteId) || !/^EXP-\d{4}-\d{6}$/.test(serverData.cut) ||
          serverData.anioFiscal !== Number(serverData.cut.slice(4, 8)) ||
          typeof serverData.fechaEnvioReal !== 'string' || !serverData.fechaEnvioReal.trim() ||
          typeof serverData.fechaRadicacionLegal !== 'string' || !serverData.fechaRadicacionLegal.trim() ||
          !Number.isSafeInteger(serverData.totalFolios) || serverData.totalFolios < 0
          || (documentos.archivos.length === 0 ? (serverData.fut ? serverData.totalFolios < 1 : serverData.totalFolios !== 0) : serverData.totalFolios < 1)
          || serverData.totalFolios > 5000 || typeof serverData.diferidoPorCorte !== 'boolean' ||
          typeof serverData.qrSeguimientoUrl !== 'string' || !serverData.qrSeguimientoUrl.trim() ||
          serverData.cargoDigital?.codigo !== serverData.cut ||
          serverData.cargoDigital?.qrContenido !== serverData.qrSeguimientoUrl) {
        throw new Error('La respuesta no confirma la radicación del expediente.');
      }
      if (typeof serverData.cargoDigital?.hashSha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(serverData.cargoDigital.hashSha256)) {
        throw new Error('La respuesta no contiene la huella del cargo digital.');
      }
      const cargoEmitido: CargoDigitalResponse = {
        mensajeLegal: serverData.mensajeLegal,
        cut: serverData.cut,
        numeroExpediente: serverData.numeroExpediente ?? serverData.cut,
        procedimientoNombre: `${tipoSeleccionado.codigo} — ${tipoSeleccionado.denominacion}`,
        procedimientoCodigo: tipoSeleccionado.codigo,
        categoriaProcedimiento: serverData.categoriaProcedimiento,
        areaDestinatariaNombre: serverData.areaDestinatariaNombre,
        areaActualNombre: serverData.areaActualNombre,
        etapaActual: serverData.etapaActual,
        estadoExpediente: serverData.estadoExpediente,
        proximaAccion: serverData.proximaAccion,
        esUsuarioExterno: serverData.esUsuarioExterno ?? esPublico,
        recursoSolicitado: serverData.recursoSolicitado ?? undefined,
        fechaSolicitada: serverData.fechaSolicitada ?? undefined,
        horarioSolicitado: serverData.horarioSolicitado ?? undefined,
        correoSolicitante: correo,
        totalFolios: serverData.totalFolios,
        fechaRadicacion: serverData.fechaRadicacionLegal,
        fechaRecepcionOficial: serverData.fechaEnvioReal,
        asunto: documentos.asunto,
        remitente: nombreCompleto,
        hashTransaccion: serverData.cargoDigital.hashSha256,
        qrValidationUrl: esPublico ? publicTrackingUrl(serverData.cut, serverData.tokenSeguimiento) : serverData.qrSeguimientoUrl,
        expedienteId: serverData.expedienteId,
        tokenSeguimiento: serverData.tokenSeguimiento,
        enlaceSeguro: serverData.enlaceSeguro,
        fut: serverData.fut,
        notificacionCorreo: serverData.notificacionCorreo,
        tesoreria: serverData.tesoreria,
      };
      setRequiereVerificacionIdentidad(false);
      if (serverData.notificacionCorreo) {
        setCorreoEstadoLocal(serverData.notificacionCorreo);
      }

      setOrdenPosterior({expedienteId:serverData.expedienteId,inicial:serverData.tesoreria});
      dispatch({type:'UPDATE_DOCUMENTOS',payload:{numeroFolios:serverData.totalFolios}});
      void queryClient.invalidateQueries({ queryKey: ['expedientes'] });
      if (esPublico) completePublicSubmission(serverData.cut);
      try {
        window.sessionStorage.removeItem(TRAMITE_WIZARD_STORAGE_KEY);
      } catch {
        // El cargo sigue siendo válido aunque el navegador restrinja el almacenamiento.
      }
      dispatch({ type: 'SET_CARGO', payload: cargoEmitido });

      if (onSuccess) {
        onSuccess(cargoEmitido, serverData.cut);
      }
    } catch (err: unknown) {
      const status = err instanceof ApiHttpError
        ? err.status
        : (err as { status?: number; response?: { status?: number } })?.status ??
          (err as { response?: { status?: number } })?.response?.status;

      const detail = err instanceof ApiHttpError
        ? (err.problemDetails?.detail || err.message || '')
        : (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ??
          (err as { message?: string })?.message ??
          '';

      const detailNorm = detail.toLowerCase();
      const invalidParams = err instanceof ApiHttpError
        ? err.problemDetails.invalidParams ?? []
        : [];
      const validationReasons = invalidParams.map((param) => param.reason.toUpperCase());

      const errorCode = err instanceof ApiHttpError
        ? (err.problemDetails?.code || '').toUpperCase()
        : String((err as { response?: { data?: { code?: string } } })?.response?.data?.code ?? '').toUpperCase();

      console.error(
        `[StepConfirmacion] No se pudo confirmar la radicación (HTTP ${status ?? 'sin_respuesta'}): ${detail || errorCode || 'Error inesperado'}`,
      );

      const esConflictoIdentidad =
        errorCode === 'VERIFICACION_IDENTIDAD_REQUERIDA' ||
        validationReasons.some((r) => r.includes('IDENTIDAD_NO_COINCIDENTE'));

      if (esConflictoIdentidad) {
        setRequiereVerificacionIdentidad(true);
        try {
          if (!contieneDatosDemoResiduales(identificacion)) {
            const usuarioId = useAuthStore.getState().usuario?.id ?? null;
            const ownerId = isAuthenticated && usuarioId ? usuarioId : publicDraftOwner();
            const draftPayload = { identificacion, documentos, declaracionJurada, currentStep: 4 };
            window.sessionStorage.setItem(TRAMITE_WIZARD_STORAGE_KEY, JSON.stringify({
              version: 1,
              ownerId,
              procedureId: documentos.tipoTramiteId || null,
              ...draftPayload,
              state: draftPayload,
            }));
          }
        } catch {
          // Si el navegador bloquea storage, el estado permanece en memoria.
        }
        dispatch({
          type: 'SET_ERROR',
          payload: 'Necesitamos verificar tus datos antes de registrar la solicitud.',
        });
        return;
      }

      setRequiereVerificacionIdentidad(false);

      let mensajeError: string;
      if (esPublico && [403, 410, 413, 415, 422, 429, 503].includes(status ?? 0)) {
        mensajeError = detail || 'No pudimos completar el envío de tu solicitud. Revisa los datos ingresados e inténtalo nuevamente.';
      } else if (status === 401) {
        if (detailNorm.includes('expirado') || detailNorm.includes('vigente') || detailNorm.includes('caducada')) {
          mensajeError = 'Tu sesión expiró. Inicia sesión nuevamente para continuar con tu solicitud sin perder tus datos.';
        } else {
          mensajeError = 'Inicia sesión con tu cuenta institucional para presentar esta solicitud.';
        }
      } else if (status === 403) {
        if (detailNorm.includes('no coinciden con la identidad')) {
          mensajeError = 'Los datos de identificación no coinciden con tu cuenta iniciada. Vuelve al Paso 1 para verificarlos.';
        } else if (detailNorm.includes('no está habilitada') || detailNorm.includes('no tiene una identidad')) {
          mensajeError = 'Tu cuenta aún requiere validación de identidad institucional. Comunícate con Mesa de Partes para habilitarla.';
        } else if (detailNorm.includes('mesa_partes')) {
          mensajeError = 'Para registrar trámites presenciales de terceros utiliza el módulo de Ventanilla Presencial.';
        } else {
          mensajeError = detail || 'Tu cuenta no cuenta con autorización para esta operación.';
        }
      } else if (status === 503) {
        mensajeError = 'El servicio no está disponible temporalmente. Conservamos tus datos en pantalla; verifica antes de reintentar para evitar duplicados.';
      } else if (status === 409) {
        mensajeError =
          detail ||
          'Tu solicitud ya fue registrada o existe un conflicto con un registro previo. Verifica tu correo o consulta el seguimiento antes de reintentar.';
      } else if (status === 400 || status === 422) {
        if (validationReasons.some((reason) => reason.includes('DOCUMENTOS_FALTANTES'))) {
          mensajeError = 'Faltan documentos obligatorios para este procedimiento. Vuelve al Paso 2 y adjunta los anexos indicados.';
        } else if (validationReasons.some((reason) => reason.includes('ARCHIVO_NO_VALIDO') || reason.includes('PUBLIC_FORMAT_UNSUPPORTED'))) {
          mensajeError = 'El archivo seleccionado no tiene un formato permitido. Vuelve al Paso 2 y adjunta un archivo válido.';
        } else if (validationReasons.some((reason) => reason.includes('TIPO_TRAMITE_INACTIVO') || reason.includes('TIPO_TRAMITE_DESCONOCIDO'))) {
          mensajeError = 'El procedimiento seleccionado ya no está vigente. Vuelve al Paso 2 y elige otro procedimiento.';
        } else {
          mensajeError = 'Algunos datos requieren revisión antes de continuar. Revisa los pasos anteriores; toda tu información se conserva.';
        }
      } else if (typeof status !== 'number') {
        mensajeError = 'No recibimos respuesta del servidor. Conservamos tus datos en pantalla; verifica si tu solicitud ya fue registrada antes de reintentar.';
      } else {
        mensajeError = 'Ocurrió un inconveniente temporal al registrar tu solicitud. Conservamos tus datos en pantalla; intenta nuevamente o verifica con Mesa de Partes.';
      }

      dispatch({
        type: 'SET_ERROR',
        payload: mensajeError,
      });
    } finally {
      envioEnCurso.current = false;
    }
  };

  useEffect(() => {
    if (error || requiereVerificacionIdentidad) {
      alertaEnvioRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    }
  }, [error, requiereVerificacionIdentidad]);

  const handleIniciarNuevoTramite = () => {
    dispatch({ type: 'RESET' });
  };

  // ===========================================================================
  // ESCENARIO 2: CONSTANCIA DE PRESENTACIÓN — PANTALLA FINAL INSTITUCIONAL
  // ===========================================================================
  if (cargoEmitido && ocultarConstancia) {
    return (
      <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-6 text-center text-sm text-emerald-900">
        Solicitud registrada con CUT <strong className="font-mono">{cargoEmitido.cut}</strong>. Visualiza tu constancia y acciones de descarga en el comprobante emergente.
      </div>
    );
  }
  if (cargoEmitido) {
    const esExternoFinal = cargoEmitido.esUsuarioExterno ?? esPublico;
    const categoriaFinal = cargoEmitido.categoriaProcedimiento ?? 'TRAMITE';
    const areaDestinatariaFinal = cargoEmitido.areaDestinatariaNombre || 'Mesa de Partes / Secretaría Académica';
    const areaActualFinal = cargoEmitido.areaActualNombre || areaDestinatariaFinal;
    const etapaActualFinal = cargoEmitido.etapaActual || 'En espera de recepción formal';
    const estadoExpFinal = cargoEmitido.estadoExpediente || 'REGISTRADO';
    const proximaAccionFinal =
      cargoEmitido.proximaAccion ||
      (esExternoFinal
        ? 'Un funcionario recepcionará formalmente tu solicitud y te enviará el Cargo de Recepción por correo electrónico.'
        : 'Cuando tu solicitud sea recepcionada formalmente, recibirás el Cargo de Recepción en tu casilla institucional.');
    const fechaPeru = formatearFechaPeru(cargoEmitido.fechaRecepcionOficial);
    const horaPeru = formatearHoraPeru(cargoEmitido.fechaRecepcionOficial);
    const estadoCorreo = correoEstadoLocal ?? cargoEmitido.notificacionCorreo;
    const correoDestino = estadoCorreo?.destinatario ?? cargoEmitido.correoSolicitante ?? identificacion.correo;
    const ordenPagoActual = cargoEmitido.tesoreria ?? ordenPosterior?.inicial;
    const tieneOrdenConImporte = Boolean(
      ordenPagoActual &&
        ordenPagoActual.estado !== 'GRATUITO' &&
        ordenPagoActual.estado !== 'PENDIENTE_DISPONIBILIDAD' &&
        ordenPagoActual.importe &&
        Number(ordenPagoActual.importe) > 0,
    );
    const rawCodigoOrden = ordenPagoActual?.codigo?.trim() ?? '';
    const codigoOrdenLegible =
      rawCodigoOrden && !/^(?:OP|PAG)-[0-9a-f]{8}-[0-9a-f]{4}-/i.test(rawCodigoOrden)
        ? rawCodigoOrden
        : `PAG-${cargoEmitido.cut.replace(/^EXP-/i, '')}`;

    const handleDescargarOrdenInline = async () => {
      if (descargandoOrden) return;
      setErrorFut(null);
      setDescargandoOrden(true);
      try {
        const target = ordenPagoActual?.ordenId || cargoEmitido.expedienteId || cargoEmitido.cut;
        const baseUrl = `/api/v1/tramites/publico/expedientes/${encodeURIComponent(target)}/orden-pago/pdf`;
        const res = await descargarDocumentoSeguro(baseUrl, `Orden_Pago_${cargoEmitido.cut}.pdf`, {
          tokenSeguimiento: cargoEmitido.tokenSeguimiento,
          abrirEnPestaña: true,
        });
        if (!res.ok) setErrorFut(res.detalle || res.mensaje);
      } finally {
        setDescargandoOrden(false);
      }
    };

    const urlSeguimientoSeguro =
      cargoEmitido.qrValidationUrl ||
      `/tramites/consulta-publica/${encodeURIComponent(cargoEmitido.cut)}${cargoEmitido.tokenSeguimiento ? `#constancia=${cargoEmitido.tokenSeguimiento}` : ''}`;

    return (
      <div className="space-y-5">
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          {/* SECCIÓN A — CONFIRMACIÓN */}
          <header className="bg-gradient-to-r from-[#002855] to-[#003B8B] px-6 py-5 text-white">
            <div className="flex items-center gap-4">
              <img
                src="/images/insignia-suiza.png"
                alt="Insignia oficial del IESTP Público Suiza"
                className="h-12 w-12 rounded-xl bg-white p-1.5 object-contain shadow-sm shrink-0"
              />
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 border border-emerald-300/40 px-2.5 py-0.5 text-[11px] font-bold text-emerald-100">
                  ✓ Constancia de Presentación
                </span>
                <h2 className="mt-1 text-xl sm:text-2xl font-extrabold tracking-tight text-white">
                  Solicitud registrada correctamente
                </h2>
                <p className="text-xs sm:text-sm text-blue-100 mt-0.5">
                  {esExternoFinal
                    ? 'Tu solicitud ha sido presentada al IESTP Público «Suiza».'
                    : 'Tu solicitud se encuentra disponible en Mis Expedientes.'}
                </p>
              </div>
            </div>
          </header>

          <div className="p-5 sm:p-6 space-y-5 text-sm text-slate-800">
            {/* SECCIÓN B — IDENTIFICACIÓN */}
            <section aria-label="Identificación del trámite" className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                    Código Único de Trámite (CUT)
                  </span>
                  <div className="mt-1 flex items-center gap-2">
                    <span className="text-2xl sm:text-3xl font-black tracking-tight text-[#003B8B] font-mono">
                      {cargoEmitido.cut}
                    </span>
                    <button
                      type="button"
                      onClick={handleCopiarCut}
                      aria-label="Copiar CUT"
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:border-[#006EC7] hover:text-[#003B8B] transition cursor-pointer"
                    >
                      <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                      </svg>
                      <span>{copiado ? 'Copiado' : 'Copiar'}</span>
                    </button>
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-1.5 self-start sm:self-center">
                  <QrCodeView
                    value={urlSeguimientoSeguro}
                    size={76}
                    ariaLabel={`Código QR de seguimiento para ${cargoEmitido.cut}`}
                  />
                </div>
              </div>

              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
                <div>
                  <dt className="text-slate-500 font-medium">N.° de Expediente</dt>
                  <dd className="font-bold text-slate-900 font-mono">{cargoEmitido.numeroExpediente || cargoEmitido.cut}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 font-medium">Solicitante</dt>
                  <dd className="font-bold text-slate-900">{cargoEmitido.remitente}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-slate-500 font-medium">Procedimiento</dt>
                  <dd className="font-semibold text-slate-900">{cargoEmitido.procedimientoNombre || cargoEmitido.asunto}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 font-medium">Fecha</dt>
                  <dd className="font-semibold text-slate-900">{fechaPeru}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 font-medium">Hora (Perú)</dt>
                  <dd className="font-semibold text-slate-900">{horaPeru}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 font-medium">Canal</dt>
                  <dd className="font-semibold text-slate-900">Mesa de Partes Virtual</dd>
                </div>
                <div>
                  <dt className="text-slate-500 font-medium">Folios definitivos</dt>
                  <dd className="font-semibold text-slate-900">
                    {cargoEmitido.totalFolios ?? 1} {(cargoEmitido.totalFolios ?? 1) === 1 ? 'folio' : 'folios'}
                  </dd>
                </div>
              </dl>
            </section>

            {/* SECCIÓN C — DESTINO Y ESTADO */}
            <section aria-label="Destino y estado" className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#003B8B]">
                  Destino y estado
                </h3>
                <span className="inline-flex items-center rounded-full bg-blue-50 border border-blue-200 px-2.5 py-0.5 text-[11px] font-bold text-[#003B8B]">
                  {estadoExpFinal === 'PENDIENTE_DISPONIBILIDAD' ? 'Pendiente de disponibilidad' : estadoExpFinal}
                </span>
              </div>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
                <div>
                  <dt className="text-slate-500 font-medium">Área destinataria</dt>
                  <dd className="font-bold text-slate-900">{areaDestinatariaFinal}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 font-medium">Área actual</dt>
                  <dd className="font-semibold text-slate-900">{areaActualFinal}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 font-medium">Etapa actual</dt>
                  <dd className="font-semibold text-slate-900">{etapaActualFinal}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 font-medium">Recepción formal</dt>
                  <dd className="font-semibold text-slate-900">Pendiente de recepción formal por funcionario</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-slate-500 font-medium">Próxima acción</dt>
                  <dd className="text-slate-700 leading-relaxed mt-0.5">{proximaAccionFinal}</dd>
                </div>
              </dl>
            </section>

            {/* SECCIÓN D — PAGO O DISPONIBILIDAD (ADAPTADA A LAS 3 CATEGORÍAS TUPA) */}
            {categoriaFinal === 'VENTA' ? (
              <section className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-extrabold uppercase tracking-wider text-[#003B8B]">
                    Verificación de stock y disponibilidad
                  </h3>
                  <span className="rounded-full bg-white border border-blue-200 px-2.5 py-0.5 text-[11px] font-bold text-[#003B8B]">
                    Pago todavía no habilitado
                  </span>
                </div>
                <p className="text-slate-700 leading-relaxed">
                  <strong>Área responsable:</strong> {areaDestinatariaFinal}. No se genera orden de pago hasta confirmar disponibilidad de stock (total o parcial). Si no hay stock disponible, se te informará sin generar deuda.
                </p>
              </section>
            ) : categoriaFinal === 'ALQUILER' ? (
              <section className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-extrabold uppercase tracking-wider text-[#003B8B]">
                    Disponibilidad y autorización de alquiler
                  </h3>
                  <span className="rounded-full bg-white border border-blue-200 px-2.5 py-0.5 text-[11px] font-bold text-[#003B8B]">
                    Pago todavía no habilitado
                  </span>
                </div>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <dt className="text-slate-500">Recurso solicitado</dt>
                    <dd className="font-bold text-slate-900">{cargoEmitido.recursoSolicitado || cargoEmitido.procedimientoNombre}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Área responsable</dt>
                    <dd className="font-semibold text-slate-900">{areaDestinatariaFinal}</dd>
                  </div>
                  {cargoEmitido.fechaSolicitada && (
                    <div>
                      <dt className="text-slate-500">Fecha solicitada</dt>
                      <dd className="font-semibold text-slate-900">{cargoEmitido.fechaSolicitada}</dd>
                    </div>
                  )}
                  {cargoEmitido.horarioSolicitado && (
                    <div>
                      <dt className="text-slate-500">Horario solicitado</dt>
                      <dd className="font-semibold text-slate-900">{cargoEmitido.horarioSolicitado}</dd>
                    </div>
                  )}
                </dl>
                <p className="text-slate-700 leading-relaxed">
                  El área responsable verificará disponibilidad y autorización antes de habilitar el pago.
                </p>
              </section>
            ) : tieneOrdenConImporte ? (
              <section className="rounded-xl border border-blue-200 bg-white p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                  <div>
                    <h3 className="font-extrabold uppercase tracking-wider text-[#003B8B]">Orden de pago TUPA</h3>
                    <p className="text-slate-500 mt-0.5">{ordenPagoActual?.concepto || 'Derecho de tramitación institucional'}</p>
                  </div>
                  <span className="font-mono text-xs font-bold bg-slate-100 text-slate-900 px-2.5 py-1 rounded-lg border border-slate-200">
                    {codigoOrdenLegible}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="text-slate-500 block">Importe</span>
                    <span className="text-lg font-black text-[#003B8B]">S/ {Number(ordenPagoActual?.importe).toFixed(2)}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Estado</span>
                    <span className="inline-flex items-center mt-0.5 rounded-full bg-slate-100 text-slate-800 px-2.5 py-0.5 text-[11px] font-bold">
                      Pendiente de pago en Tesorería
                    </span>
                  </div>
                </div>
                <p className="text-slate-600 leading-relaxed">
                  Realiza el pago en la Caja de Tesorería indicando tu CUT (<strong className="font-mono">{cargoEmitido.cut}</strong>). Tesorería registrará automáticamente tu comprobante en el expediente.
                </p>
              </section>
            ) : ordenPosterior && !ordenPagoActual ? (
              <OrdenPosteriorRadicacion expedienteId={ordenPosterior.expedienteId} cut={cargoEmitido.cut} publico={esExternoFinal} inicial={ordenPosterior.inicial} />
            ) : null}

            {/* SECCIÓN E — DOCUMENTACIÓN DISPONIBLE */}
            <section aria-label="Documentación disponible" className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#003B8B]">
                Documentación disponible
              </h3>
              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={handleVerFut}
                  disabled={descargandoFut}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#003B8B] bg-white px-4 py-2 text-xs font-bold text-[#003B8B] hover:bg-blue-50 transition cursor-pointer disabled:opacity-60"
                >
                  {descargandoFut ? 'Abriendo FUT…' : 'Ver FUT'}
                </button>
                <button
                  type="button"
                  onClick={handleDescargarFut}
                  disabled={descargandoFut}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#003B8B] px-4 py-2 text-xs font-bold text-white hover:bg-[#002855] transition cursor-pointer disabled:opacity-60"
                >
                  {descargandoFut ? 'Descargando FUT…' : 'Descargar FUT'}
                </button>
                {tieneOrdenConImporte && (
                  <button
                    type="button"
                    onClick={handleDescargarOrdenInline}
                    disabled={descargandoOrden}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 transition cursor-pointer disabled:opacity-60"
                  >
                    {descargandoOrden ? 'Descargando orden…' : 'Descargar Orden de Pago (PDF)'}
                  </button>
                )}
              </div>
              {cargoEmitido.fut && (
                <p className="text-[11px] text-slate-500">
                  {cargoEmitido.fut.nombreArchivo} · {cargoEmitido.fut.paginas} {cargoEmitido.fut.paginas === 1 ? 'página' : 'páginas'}
                </p>
              )}
              {errorFut && (
                <p role="alert" className="text-xs font-medium text-red-700">
                  ⚠️ {errorFut}
                </p>
              )}
            </section>

            {/* SECCIÓN F — COMUNICACIONES Y SEGUIMIENTO */}
            <section aria-label="Comunicaciones y seguimiento" className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3 text-xs">
              <h3 className="font-extrabold uppercase tracking-wider text-[#003B8B]">
                Comunicaciones y seguimiento
              </h3>

              {esExternoFinal ? (
                <div className="space-y-2 text-slate-700 leading-relaxed">
                  <p>
                    <strong className="text-slate-900">Confirmación por correo electrónico:</strong> Recibirás el FUT de tu solicitud, tu CUT y los datos de seguimiento en <span className="font-semibold text-slate-900">{correoDestino}</span>.
                  </p>
                  <p>
                    <strong className="text-slate-900">Cargo de Recepción formal:</strong> Cuando un funcionario recepcione formalmente tu solicitud, recibirás el Cargo de Recepción en tu correo electrónico, con los datos del responsable que te atendió.
                  </p>
                  <p>
                    <strong className="text-slate-900">Seguimiento sin cuenta:</strong> Podrás consultar el estado de tu expediente sin necesidad de crear una cuenta.
                  </p>
                </div>
              ) : (
                <div className="space-y-2 text-slate-700 leading-relaxed">
                  <p>
                    <strong className="text-slate-900">Mis Expedientes:</strong> Tu solicitud y su FUT ya se encuentran disponibles en tu cuenta.
                  </p>
                  <p>
                    <strong className="text-slate-900">Cargo de Recepción formal:</strong> Cuando tu solicitud sea recepcionada formalmente, recibirás el Cargo de Recepción en tu casilla institucional.
                  </p>
                </div>
              )}

              {estadoCorreo && (
                <div
                  role="status"
                  className={`rounded-lg border p-3 text-xs space-y-1.5 ${
                    estadoCorreo.estado === 'ACEPTADO_GMAIL' || estadoCorreo.enviado
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                      : estadoCorreo.estado === 'PENDIENTE' || estadoCorreo.estado === 'ENVIANDO'
                        ? 'border-blue-200 bg-blue-50 text-blue-950'
                        : 'border-slate-300 bg-white text-slate-800'
                  }`}
                >
                  <p className="font-bold">
                    {estadoCorreo.estado === 'ACEPTADO_GMAIL' || estadoCorreo.enviado
                      ? '✓ Correo aceptado para envío'
                      : estadoCorreo.estado === 'PENDIENTE' || estadoCorreo.estado === 'ENVIANDO'
                        ? 'Confirmación pendiente de envío'
                        : 'No se pudo enviar la confirmación por correo'}
                  </p>
                  <p className="text-[11px] leading-snug">
                    {estadoCorreo.estado === 'ACEPTADO_GMAIL' || estadoCorreo.enviado
                      ? `Aceptado por el servidor de correo para ${correoDestino} con el FUT PDF adjunto.`
                      : 'Tu solicitud quedó registrada correctamente. Puedes descargar tu FUT y consultar el seguimiento desde aquí sin volver a presentar el formulario.'}
                  </p>
                  {!estadoCorreo.enviado && estadoCorreo.puedeReintentar && (
                    <button
                      type="button"
                      onClick={handleReintentarCorreoFut}
                      disabled={reenviandoCorreo}
                      className="mt-1 inline-flex items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-3 py-1 text-[11px] font-bold text-slate-800 hover:bg-slate-100 cursor-pointer disabled:opacity-60"
                    >
                      {reenviandoCorreo ? 'Reintentando…' : 'Reintentar envío de correo'}
                    </button>
                  )}
                </div>
              )}
            </section>

            {/* ACCIONES FINALES — SIN DUPLICADOS */}
            <footer className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
              {esExternoFinal ? (
                <>
                  <a
                    href={urlSeguimientoSeguro}
                    className="inline-flex items-center justify-center rounded-lg border border-[#003B8B] bg-white px-4 py-2 text-xs font-bold text-[#003B8B] hover:bg-blue-50 transition"
                  >
                    Consultar mi solicitud
                  </a>
                  <button
                    type="button"
                    onClick={handleIniciarNuevoTramite}
                    className="inline-flex items-center justify-center rounded-lg bg-[#003B8B] px-5 py-2 text-xs font-bold text-white hover:bg-[#002855] transition cursor-pointer"
                  >
                    Finalizar y volver al inicio
                  </button>
                </>
              ) : (
                <>
                  <a
                    href={esCiudadano ? `/tramites/consulta-publica/${encodeURIComponent(cargoEmitido.cut)}` : `/expedientes/${encodeURIComponent(cargoEmitido.expedienteId || cargoEmitido.cut)}`}
                    className="inline-flex items-center justify-center rounded-lg border border-[#003B8B] bg-white px-4 py-2 text-xs font-bold text-[#003B8B] hover:bg-blue-50 transition"
                  >
                    Ver mi expediente
                  </a>
                  <a
                    href="/mis-expedientes"
                    className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
                  >
                    Ir a Mis Expedientes
                  </a>
                  <button
                    type="button"
                    onClick={handleIniciarNuevoTramite}
                    className="inline-flex items-center justify-center rounded-lg bg-[#003B8B] px-5 py-2 text-xs font-bold text-white hover:bg-[#002855] transition cursor-pointer"
                  >
                    Volver al inicio
                  </button>
                </>
              )}
            </footer>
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

      {avisoDemo && (
        <div role="status" className="rounded-xl border border-blue-200 bg-blue-50/80 p-3.5 text-xs sm:text-sm text-blue-900 flex items-start gap-2.5">
          <svg className="w-4 h-4 text-[#006EC7] shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <div className="flex-1 leading-relaxed">
            <span className="font-semibold text-[#005bb5]">Información de pago:</span>{' '}
            {avisoDemo}
          </div>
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
            {tipoSeleccionado
              ? `${tipoSeleccionado.codigo} — ${tipoSeleccionado.denominacion}`
              : 'Selección formal pendiente de revalidación'}
          </p>
          {estadoCatalogo === 'cargando' && <p role="status" className="text-xs text-slate-500">Verificando el catálogo formal vigente…</p>}
          {estadoCatalogo === 'disponible' && tipoSeleccionado && <p role="status" className="text-xs text-slate-500">Procedimiento vigente confirmado en el catálogo TUPA institucional.</p>}
          {estadoCatalogo === 'disponible' && !tipoSeleccionado && <p role="alert" className="text-xs text-red-700">El procedimiento guardado no está en el catálogo vigente. Vuelva al paso 2 para revisar la selección.</p>}
          {estadoCatalogo === 'error' && <p role="alert" className="text-xs text-red-700">No fue posible verificar el catálogo formal. No se puede radicar hasta reintentar la verificación.</p>}
          {estadoCatalogo === 'error' && <button type="button" className="text-xs font-bold underline" onClick={() => setIntentoCatalogo(valor => valor + 1)} disabled={isSubmitting}>Reintentar verificación</button>}
          {tipoSeleccionado && tipoSeleccionado.descripcion && (
            <div className="space-y-1 text-xs text-slate-600">
              <p>{tipoSeleccionado.descripcion}</p>
            </div>
          )}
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

      {/* Tarjeta de Radicación + Alerta visible junto al botón */}
      <div ref={alertaEnvioRef} className="space-y-4">
        {requiereVerificacionIdentidad ? (
          <VerificacionIdentidadCard
            identificacion={identificacion}
            onRevisarDatos={() => {
              setRequiereVerificacionIdentidad(false);
              dispatch({ type: 'SET_ERROR', payload: null });
              navigateToStep(1);
            }}
            onPreservarBorrador={() => {
              if (contieneDatosDemoResiduales(identificacion)) return;
              try {
                const usuarioId = useAuthStore.getState().usuario?.id ?? null;
                const ownerId = isAuthenticated && usuarioId ? usuarioId : publicDraftOwner();
                const draftPayload = { identificacion, documentos, declaracionJurada, currentStep: 4 };
                window.sessionStorage.setItem(TRAMITE_WIZARD_STORAGE_KEY, JSON.stringify({
                  version: 1,
                  ownerId,
                  procedureId: documentos.tipoTramiteId || null,
                  ...draftPayload,
                  state: draftPayload,
                }));
              } catch {
                // Ignorar si sessionStorage no está disponible
              }
            }}
          />
        ) : error && (
          <div
            role="alert"
            aria-live="polite"
            className="rounded-xl border border-red-300 bg-red-50 p-4 text-xs sm:text-sm font-medium text-red-900 shadow-xs"
          >
            <div className="space-y-2">
              <span className="block font-semibold">⚠️ {error}</span>
              {(error.toLocaleLowerCase('es-PE').includes('inicie sesion') || error.toLocaleLowerCase('es-PE').includes('inicie sesión')) && (
                <span className="block"><EnlaceInicioSesionParaRetomar /></span>
              )}
              {error.toLocaleLowerCase('es-PE').includes('paso 1') && onGoToStep && (
                <span className="block">
                  <button
                    type="button"
                    onClick={() => onGoToStep(1)}
                    className="font-bold underline text-red-900 hover:text-red-700 cursor-pointer"
                  >
                    Volver al Paso 1 para corregir la identidad
                  </button>
                </span>
              )}
              {error.toLocaleLowerCase('es-PE').includes('ventanilla presencial') && (
                <span className="block">
                  <a
                    href="/tramite/ventanilla-presencial"
                    className="font-bold underline text-red-900 hover:text-red-700"
                  >
                    Ir al módulo de Ventanilla Presencial
                  </a>
                </span>
              )}
            </div>
          </div>
        )}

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
