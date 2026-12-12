import { useEffect, useRef, useState } from 'react';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { useAuthStore } from '../../stores/authStore';

export interface BandejaRecibidoItemUI {
  entregaId: string;
  comunicacionId: string;
  documentoId: string;
  versionDocumento: number;
  tipoCodigo: string;
  tipoNombre: string;
  numeroOficial: string | null;
  asunto: string;
  cutReferencia: string | null;
  areaEmisoraCodigo: string;
  areaEmisoraNombre: string;
  enviadoPorNombre: string;
  enviadoPorCargo: string;
  enviadoEn: string;
  areaDestinoCodigo: string;
  areaDestinoNombre: string;
  usuarioDestinoNombre: string | null;
  esEnvioNominado: boolean;
  rolDestinatario: 'PRINCIPAL' | 'COPIA';
  finalidad: string;
  finalidadEtiqueta: string;
  estadoDestinatario: string;
  estadoDestinatarioEtiqueta: string;
  estadoComunicacion: string;
  estadoComunicacionEtiqueta: string;
  pendienteLectura: boolean;
  leido: boolean;
  pendienteConfirmacionRecepcion: boolean;
  recepcionConfirmada: boolean;
  pendienteAtencion: boolean;
  fechaLimite: string | null;
  leidoEn: string | null;
  leidoPorNombre: string | null;
  recibidoEn: string | null;
  recibidoPorNombre: string | null;
  recibidoPorCargo: string | null;
  versionConcurrencia: number;
  cantidadAdjuntos: number;
  cantidadItems: number;
  tienePdfDisponible: boolean;
  esDemostracionAcademica: boolean;
  emisionOficial: boolean;
  tipoRespaldoEmision: string;
  observacionEnvio: string | null;
  accionesPermitidas: {
    verDetalle: boolean;
    marcarLeido: boolean;
    confirmarRecepcion: boolean;
    descargarPdf: boolean;
    verAdjuntos: boolean;
    iniciarAtencion?: boolean;
    responder?: boolean;
    solicitarInfoComplementaria?: boolean;
    derivar?: boolean;
    atender?: boolean;
  };
}

export interface EntregaSeguimientoUI {
  entregaId: string;
  areaDestinoCodigo: string;
  areaDestinoNombre: string;
  usuarioDestinoNombre: string | null;
  esEnvioNominado: boolean;
  rolDestinatario: 'PRINCIPAL' | 'COPIA';
  finalidad: string;
  finalidadEtiqueta: string;
  estadoDestinatario: string;
  estadoDestinatarioEtiqueta: string;
  fechaLimite: string | null;
  leidoEn: string | null;
  recibidoEn: string | null;
  recibidoPorNombre: string | null;
  recibidoPorCargo: string | null;
  pendienteLectura: boolean;
  pendienteConfirmacion: boolean;
  recepcionConfirmada: boolean;
  pendienteAtencion: boolean;
  versionConcurrencia?: number;
}

export interface BandejaEnviadoItemUI {
  comunicacionId: string;
  documentoId: string;
  versionDocumento: number;
  tipoCodigo: string;
  tipoNombre: string;
  numeroOficial: string | null;
  areaEmisoraCodigo: string;
  areaEmisoraNombre: string;
  enviadoPorNombre: string;
  enviadoPorCargo: string;
  enviadoEn: string;
  asunto: string;
  cutReferencia: string | null;
  estadoComunicacion: string;
  estadoComunicacionEtiqueta: string;
  esDemostracionAcademica: boolean;
  emisionOficial: boolean;
  tipoRespaldoEmision: string;
  cantidadAdjuntos: number;
  cantidadItems: number;
  tienePdfDisponible: boolean;
  entregas: EntregaSeguimientoUI[];
  resumenSeguimiento: {
    totalDestinatarios: number;
    pendientesLectura: number;
    leidosPendienteConfirmar: number;
    recepcionesConfirmadas: number;
    pendientesAtencion: number;
    finalizadosOCerrados: number;
  };
}

interface DetalleComunicacionUI {
  comunicacionId: string;
  documentoId: string;
  versionDocumento: number;
  tipoNombre: string;
  numeroOficial: string | null;
  fechaDocumento: string;
  asunto: string;
  referencia: string | null;
  cutReferencia: string | null;
  cuerpoHtml: string;
  conclusionesHtml: string | null;
  areaEmisoraCodigo: string;
  areaEmisoraNombre: string;
  enviadoPorNombre: string;
  enviadoPorCargo: string;
  enviadoEn: string;
  estadoComunicacionEtiqueta: string;
  tipoRespaldoEmision: string;
  esDemostracionAcademica: boolean;
  emisionOficial: boolean;
  observacionEnvio: string | null;
  tienePdfDisponible: boolean;
  esRemitente: boolean;
  entregaPropia: EntregaSeguimientoUI | null;
  entregas: EntregaSeguimientoUI[];
  items: Array<{
    itemId?: string;
    numeroItem: number;
    codigoBien: string | null;
    descripcion: string;
    unidadMedida: string;
    cantidadSolicitada: number;
    justificacion: string;
    cantidadAtendidaAcumulada?: number;
    cantidadPendiente?: number;
    resultadoItem?: string;
    conformidadSolicitante?: string;
    entregas?: Array<{
      itemAtencionId: string;
      actuacionId: string;
      cantidadAtendida: number;
      cantidadPendienteSnapshot: number;
      fechaEntrega: string;
      responsableEntregaNombre: string;
      resultadoItem: string;
      conformidadSolicitante: string;
      observaciones: string | null;
    }>;
  }>;
  adjuntos: Array<{
    adjuntoId: string;
    nombreOriginal: string;
    mimeTypeValidado: string;
    tamanoBytes: number;
    sha256: string;
  }>;
  actuaciones: Array<{
    actuacionId: string;
    tipoActuacion: string;
    estadoAnterior: string | null;
    estadoNuevo: string;
    actorNombre: string;
    actorCargo: string;
    detalle: string;
    creadoEn: string;
  }>;
  relacionesDocumentales?: Array<{
    relacionId: string;
    tipoRelacion: string;
    tipoRelacionEtiqueta: string;
    observacion: string | null;
    direccion: 'ANTECEDENTE' | 'CONTINUIDAD';
    documentoRelacionado: {
      documentoId: string;
      tipoCodigo: string;
      tipoNombre: string;
      numeroOficial: string | null;
      asunto: string;
      estado: string;
      areaEmisoraCodigo: string;
      emisorNombre: string;
      emisorCargo: string | null;
      fechaDocumento: string;
      comunicacionId: string | null;
      estadoComunicacionEtiqueta: string | null;
      puedeDescargarPdf: boolean;
    };
    creadoEn: string;
  }>;
  solicitudesInfoComplementaria?: Array<{
    actuacionId: string;
    entregaId: string | null;
    estado: 'PENDIENTE' | 'RESPONDIDA';
    actorNombre: string;
    actorCargo: string;
    detalle: string;
    creadoEn: string;
    respuestaDetalle: string | null;
    respuestaActorNombre: string | null;
    respuestaFecha: string | null;
  }>;
  derivaciones?: Array<{
    actuacionId: string;
    entregaId: string | null;
    actorNombre: string;
    actorCargo: string;
    areaOrigenNombre: string;
    areaDestinoCodigo: string | null;
    areaDestinoNombre: string | null;
    usuarioDestinoNombre: string | null;
    motivo: string;
    documentoProveidoId: string | null;
    comunicacionDerivadaId: string | null;
    puedeDescargarProveido: boolean;
    creadoEn: string;
  }>;
  accionesPermitidas?: {
    iniciarAtencion: boolean;
    responder: boolean;
    solicitarInfoComplementaria: boolean;
    responderInfoComplementaria: boolean;
    derivar: boolean;
    atender?: boolean;
    darConformidad?: boolean;
    finalizar?: boolean;
    cerrarConocimiento?: boolean;
  };
}

interface DependenciaDerivarUI {
  areaId: string;
  codigo: string;
  nombre: string;
  esVacante: boolean;
  personalActivoCount: number;
}

interface PersonalDerivarUI {
  usuarioId: string;
  nombre: string;
  cargoNombre: string;
  areaId: string;
}

interface Props {
  modo: 'RECIBIDOS' | 'ENVIADOS';
  plantillas?: Array<{ codigo: string; nombre: string }>;
  onActualizacion?: () => void;
  onAbrirContinuidadEditor?: (ruta: string) => void;
}

function formatearFechaHora(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('es-PE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function crearIdempotencyKeyRecepcion(entregaId: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `rec-${entregaId.slice(0, 8)}-${crypto.randomUUID()}`;
  }
  return `rec-${entregaId.slice(0, 8)}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function RouterNavBridge({ onReady }: { onReady: (nav: (path: string) => void) => void }) {
  const navigate = useNavigate();
  useEffect(() => {
    onReady((path) => navigate(path));
  }, [navigate, onReady]);
  return null;
}

export function BandejaComunicacionesPanel({
  modo,
  plantillas = [],
  onActualizacion,
  onAbrirContinuidadEditor,
}: Props) {
  const token = useAuthStore((s) => s.accessToken);
  const enRouter = useInRouterContext();
  const navRef = useRef<((path: string) => void) | null>(null);
  const [busqueda, setBusqueda] = useState('');
  const [tipoCodigo, setTipoCodigo] = useState('');
  const [estadoFiltro, setEstadoFiltro] = useState('');
  const [finalidadFiltro, setFinalidadFiltro] = useState('');
  const [areaFiltro, setAreaFiltro] = useState('');
  const [fechaDesde, setFechaDesde] = useState('');
  const [fechaHasta, setFechaHasta] = useState('');
  const [orden, setOrden] = useState('enviado_desc');
  const [pagina, setPagina] = useState(1);

  const [recibidos, setRecibidos] = useState<BandejaRecibidoItemUI[]>([]);
  const [contadoresRecibidos, setContadoresRecibidos] = useState({
    total: 0,
    pendienteLectura: 0,
    leidosPendienteConfirmar: 0,
    pendienteConfirmacion: 0,
    recepcionConfirmada: 0,
    pendienteAtencion: 0,
    pendienteRespuesta: 0,
    asignadosAMi: 0,
    observados: 0,
    subsanados: 0,
    atendidos: 0,
    archivados: 0,
    enCopiaInformativa: 0,
  });

  const [enviados, setEnviados] = useState<BandejaEnviadoItemUI[]>([]);
  const [contadoresEnviados, setContadoresEnviados] = useState({
    total: 0,
    pendientesRecepcion: 0,
    enCurso: 0,
    finalizadas: 0,
  });

  const [total, setTotal] = useState(0);
  const [totalPaginas, setTotalPaginas] = useState(0);
  const [cargando, setCargando] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');

  const [detalle, setDetalle] = useState<DetalleComunicacionUI | null>(null);
  const [cargandoDetalle, setCargandoDetalle] = useState(false);
  const [modalConfirmar, setModalConfirmar] = useState<BandejaRecibidoItemUI | null>(null);
  const [obsRecepcion, setObsRecepcion] = useState('');
  const [visorPdf, setVisorPdf] = useState<{ url: string; nombreArchivo: string; sha256: string } | null>(null);
  const claveConfirmacionRef = useRef<string | null>(null);

  const [modalSolicitarInfo, setModalSolicitarInfo] = useState<{
    entregaId: string;
    comunicacionId: string;
    asunto: string;
    versionConcurrencia?: number;
  } | null>(null);
  const [detalleInfoSolicitada, setDetalleInfoSolicitada] = useState('');
  const claveInfoRef = useRef<string | null>(null);

  const [modalResponderInfo, setModalResponderInfo] = useState<{
    entregaId: string;
    comunicacionId: string;
    asunto: string;
  } | null>(null);
  const [detalleInfoRespuesta, setDetalleInfoRespuesta] = useState('');
  const claveSubsanacionRef = useRef<string | null>(null);

  const [modalDerivar, setModalDerivar] = useState<{
    entregaId: string;
    comunicacionId: string;
    asunto: string;
    versionConcurrencia?: number;
  } | null>(null);
  const [depsDerivar, setDepsDerivar] = useState<DependenciaDerivarUI[]>([]);
  const [persDerivar, setPersDerivar] = useState<PersonalDerivarUI[]>([]);
  const [areaDerivarId, setAreaDerivarId] = useState('');
  const [usuarioDerivarId, setUsuarioDerivarId] = useState('');
  const [finalidadDerivar, setFinalidadDerivar] = useState('PARA_ATENCION');
  const [motivoDerivar, setMotivoDerivar] = useState('');
  const claveDerivarRef = useRef<string | null>(null);

  // 5F: Modal de atención de solicitudes
  const [modalAtencion, setModalAtencion] = useState<{
    entregaId: string;
    comunicacionId: string;
    asunto: string;
    versionConcurrencia?: number;
    items: Array<{
      itemId: string;
      numeroItem: number;
      descripcion: string;
      unidadMedida: string;
      cantidadSolicitada: number;
      cantidadAtendidaAcumulada: number;
      cantidadPendiente: number;
      cantidadAEntregar: number;
      esExcedenteJustificado: boolean;
      justificacionExcedente: string;
      observaciones: string;
    }>;
  } | null>(null);
  const [detalleAtencion, setDetalleAtencion] = useState('');
  const [esImposibilidad, setEsImposibilidad] = useState(false);
  const [motivoImposibilidad, setMotivoImposibilidad] = useState('');
  const claveAtencionRef = useRef<string | null>(null);

  // 5F: Modal de conformidad del solicitante
  const [modalConformidad, setModalConformidad] = useState<{
    entregaId: string;
    comunicacionId: string;
    asunto: string;
    versionConcurrencia?: number;
  } | null>(null);
  const [tipoConformidad, setTipoConformidad] = useState<'CONFORME' | 'NO_CONFORME'>('CONFORME');
  const [observacionesConformidad, setObservacionesConformidad] = useState('');
  const claveConformidadRef = useRef<string | null>(null);

  // 5F: Modal de finalización / cierre formal
  const [modalFinalizar, setModalFinalizar] = useState<{
    comunicacionId: string;
    asunto: string;
  } | null>(null);
  const [motivoFinalizar, setMotivoFinalizar] = useState('');
  const claveFinalizarRef = useRef<string | null>(null);

  const hayFiltros = Boolean(
    busqueda.trim() || tipoCodigo || estadoFiltro || finalidadFiltro || areaFiltro.trim() || fechaDesde || fechaHasta,
  );

  const cargarDatos = async (paginaObj = pagina) => {
    setCargando(true);
    setError('');
    try {
      if (modo === 'RECIBIDOS') {
        const res = await apiClient.get<{
          recibidos: BandejaRecibidoItemUI[];
          contadores: typeof contadoresRecibidos;
          paginacion: { total: number; totalPaginas: number };
        }>('/api/v1/docucore/comunicaciones/recibidos', {
          params: {
            ...(busqueda.trim() ? { busqueda: busqueda.trim() } : {}),
            ...(tipoCodigo ? { tipoCodigo } : {}),
            ...(estadoFiltro ? { estadoDestinatario: estadoFiltro } : {}),
            ...(finalidadFiltro ? { finalidad: finalidadFiltro } : {}),
            ...(areaFiltro.trim() ? { areaEmisoraCodigo: areaFiltro.trim().toUpperCase() } : {}),
            ...(fechaDesde ? { fechaDesde } : {}),
            ...(fechaHasta ? { fechaHasta } : {}),
            orden,
            pagina: paginaObj,
            limite: 10,
          },
        });
        setRecibidos(res.data.recibidos ?? []);
        if (res.data.contadores) setContadoresRecibidos(res.data.contadores);
        setTotal(res.data.paginacion?.total ?? 0);
        setTotalPaginas(res.data.paginacion?.totalPaginas ?? 0);
      } else {
        const res = await apiClient.get<{
          enviados: BandejaEnviadoItemUI[];
          contadores: typeof contadoresEnviados;
          paginacion: { total: number; totalPaginas: number };
        }>('/api/v1/docucore/comunicaciones/enviados', {
          params: {
            ...(busqueda.trim() ? { busqueda: busqueda.trim() } : {}),
            ...(tipoCodigo ? { tipoCodigo } : {}),
            ...(estadoFiltro ? { estadoComunicacion: estadoFiltro } : {}),
            ...(areaFiltro.trim() ? { areaDestinoCodigo: areaFiltro.trim().toUpperCase() } : {}),
            ...(fechaDesde ? { fechaDesde } : {}),
            ...(fechaHasta ? { fechaHasta } : {}),
            orden: orden === 'limite_asc' ? 'enviado_desc' : orden,
            pagina: paginaObj,
            limite: 10,
          },
        });
        setEnviados(res.data.enviados ?? []);
        if (res.data.contadores) setContadoresEnviados(res.data.contadores);
        setTotal(res.data.paginacion?.total ?? 0);
        setTotalPaginas(res.data.paginacion?.totalPaginas ?? 0);
      }
    } catch (e: unknown) {
      const errResp = (e as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
      setError(errResp?.detail || errResp?.message || (e instanceof Error ? e.message : 'Error al consultar comunicaciones.'));
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    setEstadoFiltro('');
    setFinalidadFiltro('');
    setAreaFiltro('');
    setPagina(1);
    void cargarDatos(1);
  }, [modo]);

  useEffect(() => {
    void cargarDatos(pagina);
  }, [tipoCodigo, estadoFiltro, finalidadFiltro, orden, pagina]);

  const abrirDetalle = async (comunicacionId: string, entregaPendienteLecturaId?: string) => {
    setCargandoDetalle(true);
    setError('');
    try {
      if (modo === 'RECIBIDOS' && entregaPendienteLecturaId) {
        await apiClient
          .post(`/api/v1/docucore/comunicaciones/entregas/${entregaPendienteLecturaId}/leer`, {})
          .catch(() => undefined);
      }
      const res = await apiClient.get<DetalleComunicacionUI>(
        `/api/v1/docucore/comunicaciones/${comunicacionId}/detalle`,
      );
      setDetalle(res.data);
      if (modo === 'RECIBIDOS' && entregaPendienteLecturaId) {
        await cargarDatos(pagina);
        onActualizacion?.();
      }
    } catch (e: unknown) {
      const errResp = (e as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
      setError(errResp?.detail || errResp?.message || 'No se pudo cargar el detalle de la comunicación.');
    } finally {
      setCargandoDetalle(false);
    }
  };

  const marcarLeidoManual = async (entregaId: string) => {
    setOcupado(true);
    setError('');
    setAviso('');
    try {
      await apiClient.post(`/api/v1/docucore/comunicaciones/entregas/${entregaId}/leer`, {});
      setAviso('Comunicación marcada como leída. Pendiente de confirmar recepción.');
      await cargarDatos(pagina);
      onActualizacion?.();
    } catch (e: unknown) {
      const errResp = (e as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
      setError(errResp?.detail || errResp?.message || 'No se pudo registrar la lectura.');
    } finally {
      setOcupado(false);
    }
  };



  const ejecutarConfirmacionRecepcion = async (
    item: BandejaRecibidoItemUI,
    observacion?: string,
  ) => {
    if (ocupado) return;
    setOcupado(true);
    setError('');
    setAviso('');
    const idempotencyKey = claveConfirmacionRef.current ?? crearIdempotencyKeyRecepcion(item.entregaId);
    claveConfirmacionRef.current = idempotencyKey;
    try {
      const res = await apiClient.post<{
        recibidoPorNombre: string;
        recibidoPorCargo: string;
        areaDestinoNombre: string;
        recibidoEn: string;
        reutilizadoPorIdempotencia: boolean;
      }>(`/api/v1/docucore/comunicaciones/entregas/${item.entregaId}/confirmar-recepcion`, {
        idempotencyKey,
        versionConcurrencia: item.versionConcurrencia,
        ...(observacion?.trim() ? { observacion: observacion.trim() } : {}),
      });
      setModalConfirmar(null);
      setObsRecepcion('');
      claveConfirmacionRef.current = null;
      setAviso(
        `Recepción confirmada en ${res.data.areaDestinoNombre} por ${res.data.recibidoPorNombre} (${res.data.recibidoPorCargo}) el ${formatearFechaHora(res.data.recibidoEn)}.`,
      );
      await cargarDatos(pagina);
      if (detalle?.comunicacionId === item.comunicacionId) {
        const detRes = await apiClient.get<DetalleComunicacionUI>(
          `/api/v1/docucore/comunicaciones/${item.comunicacionId}/detalle`,
        );
        setDetalle(detRes.data);
      }
      onActualizacion?.();
    } catch (e: unknown) {
      const errResp = (e as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
      setError(errResp?.detail || errResp?.message || 'No se pudo confirmar la recepción.');
    } finally {
      setOcupado(false);
    }
  };



  const abrirODescargarPdf = async (documentoId: string, descargar: boolean) => {
    setOcupado(true);
    setError('');
    try {
      const resp = await fetch(`/api/v1/docucore/documentos/${documentoId}/pdf${descargar ? '?descargar=1' : ''}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) {
        const body = await resp.json().catch(() => null);
        throw new Error(body?.detail || body?.message || `HTTP ${resp.status}`);
      }
      const buf = await resp.arrayBuffer();
      const blob = new Blob([buf], { type: 'application/pdf' });
      const blobUrl = URL.createObjectURL(blob);
      const sha256 = resp.headers.get('x-content-sha256') ?? '';
      const disp = resp.headers.get('content-disposition') ?? '';
      const mName = /filename="([^"]+)"/i.exec(disp);
      const nombreArchivo = mName?.[1] ?? `documento_${documentoId.slice(0, 8)}.pdf`;

      if (descargar) {
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = nombreArchivo;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 3000);
        setAviso(`PDF descargado (${nombreArchivo}).`);
      } else {
        if (visorPdf?.url) URL.revokeObjectURL(visorPdf.url);
        setVisorPdf({ url: blobUrl, nombreArchivo, sha256 });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo descargar el PDF del documento.');
    } finally {
      setOcupado(false);
    }
  };



  const descargarAdjunto = async (documentoId: string, adjuntoId: string, nombreOriginal: string) => {
    setOcupado(true);
    setError('');
    try {
      const resp = await fetch(`/api/v1/docucore/documentos/${documentoId}/adjuntos/${adjuntoId}/descargar`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) {
        const body = await resp.json().catch(() => null);
        throw new Error(body?.detail || body?.message || `HTTP ${resp.status}`);
      }
      const buf = await resp.arrayBuffer();
      const blobUrl = URL.createObjectURL(new Blob([buf]));
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = nombreOriginal;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 3000);
      setAviso(`Adjunto descargado (${nombreOriginal}).`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo descargar el archivo adjunto.');
    } finally {
      setOcupado(false);
    }
  };



  const abrirEditorContinuidad = (
    comunicacionId: string,
    entregaId: string | null | undefined,
    tipoRelacion: 'RESPUESTA' | 'SOLICITUD_INFO_COMPLEMENTARIA' | 'SUBSANACION' | 'DERIVACION_SUSTENTADA',
  ) => {
    const qs = new URLSearchParams({
      origenComunicacionId: comunicacionId,
      tipoRelacion,
      returnTo: '/documentos',
    });
    if (entregaId) qs.set('entregaOrigenId', entregaId);
    const ruta = `/documentos/editor?${qs.toString()}`;
    if (onAbrirContinuidadEditor) {
      onAbrirContinuidadEditor(ruta);
    } else if (navRef.current) {
      navRef.current(ruta);
    }
  };

  const ejecutarIniciarAtencion = async (
    entregaId: string,
    comunicacionId: string,
    versionConcurrencia?: number,
  ) => {
    if (ocupado) return;
    setOcupado(true);
    setError('');
    setAviso('');
    try {
      await apiClient.post(`/api/v1/docucore/comunicaciones/entregas/${entregaId}/iniciar-atencion`, {
        idempotencyKey: crearIdempotencyKeyRecepcion(entregaId),
        ...(versionConcurrencia ? { versionConcurrencia } : {}),
      });
      setAviso('Atención iniciada y registrada en la bitácora de actuaciones.');
      await cargarDatos(pagina);
      if (detalle?.comunicacionId === comunicacionId) {
        const detRes = await apiClient.get<DetalleComunicacionUI>(`/api/v1/docucore/comunicaciones/${comunicacionId}/detalle`);
        setDetalle(detRes.data);
      }
      onActualizacion?.();
    } catch (e: unknown) {
      const errResp = (e as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
      setError(errResp?.detail || errResp?.message || 'No se pudo iniciar la atención.');
    } finally {
      setOcupado(false);
    }
  };



  const abrirModalDerivar = async (
    entregaId: string,
    comunicacionId: string,
    asunto: string,
    versionConcurrencia?: number,
  ) => {
    claveDerivarRef.current = crearIdempotencyKeyRecepcion(entregaId);
    setAreaDerivarId('');
    setUsuarioDerivarId('');
    setFinalidadDerivar('PARA_ATENCION');
    setMotivoDerivar('');
    setModalDerivar({ entregaId, comunicacionId, asunto, versionConcurrencia });
    if (depsDerivar.length === 0) {
      try {
        const res = await apiClient.get<{
          dependencias: DependenciaDerivarUI[];
          personalOperativo: PersonalDerivarUI[];
        }>('/api/v1/docucore/destinatarios-disponibles');
        setDepsDerivar(res.data.dependencias ?? []);
        setPersDerivar(res.data.personalOperativo ?? []);
      } catch {
        setError('No se pudo cargar el directorio de dependencias autorizadas para derivación.');
      }
    }
  };

  const ejecutarSolicitarInfo = async () => {
    if (!modalSolicitarInfo || ocupado) return;
    if (detalleInfoSolicitada.trim().length < 10) {
      setError('Debe detallar la información complementaria requerida (mínimo 10 caracteres).');
      return;
    }
    setOcupado(true);
    setError('');
    setAviso('');
    const key = claveInfoRef.current ?? crearIdempotencyKeyRecepcion(modalSolicitarInfo.entregaId);
    claveInfoRef.current = key;
    try {
      await apiClient.post(
        `/api/v1/docucore/comunicaciones/entregas/${modalSolicitarInfo.entregaId}/solicitar-info-complementaria`,
        {
          idempotencyKey: key,
          ...(modalSolicitarInfo.versionConcurrencia ? { versionConcurrencia: modalSolicitarInfo.versionConcurrencia } : {}),
          detalleSolicitud: detalleInfoSolicitada.trim(),
        },
      );
      const comId = modalSolicitarInfo.comunicacionId;
      setModalSolicitarInfo(null);
      setDetalleInfoSolicitada('');
      claveInfoRef.current = null;
      setAviso('Solicitud de información complementaria registrada. La comunicación permanece abierta.');
      await cargarDatos(pagina);
      if (detalle?.comunicacionId === comId) {
        const detRes = await apiClient.get<DetalleComunicacionUI>(`/api/v1/docucore/comunicaciones/${comId}/detalle`);
        setDetalle(detRes.data);
      }
      onActualizacion?.();
    } catch (e: unknown) {
      const errResp = (e as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
      setError(errResp?.detail || errResp?.message || 'No se pudo registrar la solicitud de información complementaria.');
    } finally {
      setOcupado(false);
    }
  };



  const ejecutarResponderInfo = async () => {
    if (!modalResponderInfo || ocupado) return;
    if (detalleInfoRespuesta.trim().length < 10) {
      setError('Debe detallar la información complementaria enviada (mínimo 10 caracteres).');
      return;
    }
    setOcupado(true);
    setError('');
    setAviso('');
    const key = claveSubsanacionRef.current ?? crearIdempotencyKeyRecepcion(modalResponderInfo.entregaId);
    claveSubsanacionRef.current = key;
    try {
      await apiClient.post(
        `/api/v1/docucore/comunicaciones/entregas/${modalResponderInfo.entregaId}/responder-info-complementaria`,
        {
          idempotencyKey: key,
          detalleRespuesta: detalleInfoRespuesta.trim(),
        },
      );
      const comId = modalResponderInfo.comunicacionId;
      setModalResponderInfo(null);
      setDetalleInfoRespuesta('');
      claveSubsanacionRef.current = null;
      setAviso('Información complementaria remitida y registrada en el historial de actuaciones.');
      await cargarDatos(pagina);
      if (detalle?.comunicacionId === comId) {
        const detRes = await apiClient.get<DetalleComunicacionUI>(`/api/v1/docucore/comunicaciones/${comId}/detalle`);
        setDetalle(detRes.data);
      }
      onActualizacion?.();
    } catch (e: unknown) {
      const errResp = (e as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
      setError(errResp?.detail || errResp?.message || 'No se pudo registrar la respuesta de información complementaria.');
    } finally {
      setOcupado(false);
    }
  };



  const ejecutarDerivar = async () => {
    if (!modalDerivar || ocupado) return;
    if (!areaDerivarId) {
      setError('Seleccione una dependencia destino vigente para derivar.');
      return;
    }
    if (motivoDerivar.trim().length < 10) {
      setError('El motivo sustentado de derivación debe tener al menos 10 caracteres.');
      return;
    }
    setOcupado(true);
    setError('');
    setAviso('');
    const key = claveDerivarRef.current ?? crearIdempotencyKeyRecepcion(modalDerivar.entregaId);
    claveDerivarRef.current = key;
    try {
      const res = await apiClient.post<{
        areaDestinoNombre: string;
        areaDestinoCodigo: string;
      }>(`/api/v1/docucore/comunicaciones/entregas/${modalDerivar.entregaId}/derivar`, {
        idempotencyKey: key,
        ...(modalDerivar.versionConcurrencia ? { versionConcurrencia: modalDerivar.versionConcurrencia } : {}),
        areaDestinoId: areaDerivarId,
        usuarioDestinoId: usuarioDerivarId || null,
        finalidad: finalidadDerivar,
        motivo: motivoDerivar.trim(),
      });
      const comId = modalDerivar.comunicacionId;
      setModalDerivar(null);
      setMotivoDerivar('');
      claveDerivarRef.current = null;
      setAviso(`Comunicación derivada formalmente a ${res.data.areaDestinoNombre} (${res.data.areaDestinoCodigo}) mediante Proveído de Derivación.`);
      await cargarDatos(pagina);
      if (detalle?.comunicacionId === comId) {
        const detRes = await apiClient.get<DetalleComunicacionUI>(`/api/v1/docucore/comunicaciones/${comId}/detalle`);
        setDetalle(detRes.data);
      }
      onActualizacion?.();
    } catch (e: unknown) {
      const errResp = (e as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
      setError(errResp?.detail || errResp?.message || 'No se pudo derivar la comunicación.');
    } finally {
      setOcupado(false);
    }
  };

  const abrirModalAtencion = (
    entregaId: string,
    comunicacionId: string,
    asunto: string,
    itemsBase: DetalleComunicacionUI['items'] = [],
    versionConcurrencia?: number,
  ) => {
    claveAtencionRef.current = crearIdempotencyKeyRecepcion(entregaId);
    setDetalleAtencion('Atención de requerimiento institucional con verificación material.');
    setEsImposibilidad(false);
    setMotivoImposibilidad('');
    setModalAtencion({
      entregaId,
      comunicacionId,
      asunto,
      versionConcurrencia,
      items: itemsBase.map((it) => {
        const solicitada = it.cantidadSolicitada;
        const atendidaAcum = it.cantidadAtendidaAcumulada ?? 0;
        const pendiente = it.cantidadPendiente ?? Math.max(0, solicitada - atendidaAcum);
        return {
          itemId: it.itemId ?? '',
          numeroItem: it.numeroItem,
          descripcion: it.descripcion,
          unidadMedida: it.unidadMedida,
          cantidadSolicitada: solicitada,
          cantidadAtendidaAcumulada: atendidaAcum,
          cantidadPendiente: pendiente,
          cantidadAEntregar: pendiente,
          esExcedenteJustificado: false,
          justificacionExcedente: '',
          observaciones: '',
        };
      }),
    });
  };

  const ejecutarAtencion = async () => {
    if (!modalAtencion || ocupado) return;
    if (detalleAtencion.trim().length < 5) {
      setError('El detalle o nota de atención debe tener al menos 5 caracteres.');
      return;
    }
    if (esImposibilidad && motivoImposibilidad.trim().length < 10) {
      setError('La justificación de imposibilidad de atención debe tener al menos 10 caracteres.');
      return;
    }
    for (const it of modalAtencion.items) {
      if (it.cantidadAEntregar < 0) {
        setError(`La cantidad a entregar no puede ser negativa en el ítem N.° ${it.numeroItem}.`);
        return;
      }
      if (it.cantidadAEntregar > it.cantidadPendiente && !it.esExcedenteJustificado) {
        setError(`El ítem N.° ${it.numeroItem} excede la cantidad pendiente. Marque entrega extraordinaria e ingrese justificación de al menos 10 caracteres.`);
        return;
      }
      if (it.esExcedenteJustificado && it.justificacionExcedente.trim().length < 10) {
        setError(`La justificación de excedente en el ítem N.° ${it.numeroItem} debe tener al menos 10 caracteres.`);
        return;
      }
    }
    setOcupado(true);
    setError('');
    setAviso('');
    const key = claveAtencionRef.current ?? crearIdempotencyKeyRecepcion(modalAtencion.entregaId);
    claveAtencionRef.current = key;
    try {
      await apiClient.post(`/api/v1/docucore/comunicaciones/entregas/${modalAtencion.entregaId}/atender`, {
        idempotencyKey: key,
        ...(modalAtencion.versionConcurrencia ? { versionConcurrencia: modalAtencion.versionConcurrencia } : {}),
        detalle: detalleAtencion.trim(),
        esImposibilidadAtencion: esImposibilidad,
        motivoImposibilidad: esImposibilidad ? motivoImposibilidad.trim() : null,
        items: modalAtencion.items.map((it) => ({
          itemId: it.itemId,
          cantidadAtendida: Number(it.cantidadAEntregar) || 0,
          esActuacionAdicionalJustificada: it.esExcedenteJustificado,
          justificacionExcedente: it.justificacionExcedente.trim() || null,
          observaciones: it.observaciones.trim() || null,
        })),
      });
      const comId = modalAtencion.comunicacionId;
      setModalAtencion(null);
      claveAtencionRef.current = null;
      setAviso('Atención registrada formalmente con trazabilidad inmutable WORM.');
      await cargarDatos(pagina);
      if (detalle?.comunicacionId === comId) {
        const detRes = await apiClient.get<DetalleComunicacionUI>(`/api/v1/docucore/comunicaciones/${comId}/detalle`);
        setDetalle(detRes.data);
      }
      onActualizacion?.();
    } catch (e: unknown) {
      const errResp = (e as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
      setError(errResp?.detail || errResp?.message || 'No se pudo registrar la atención.');
    } finally {
      setOcupado(false);
    }
  };

  const ejecutarConformidad = async () => {
    if (!modalConformidad || ocupado) return;
    if (tipoConformidad === 'NO_CONFORME' && observacionesConformidad.trim().length < 10) {
      setError('Al registrar no conformidad debe detallar las observaciones o discrepancias (mínimo 10 caracteres).');
      return;
    }
    setOcupado(true);
    setError('');
    setAviso('');
    const key = claveConformidadRef.current ?? crearIdempotencyKeyRecepcion(modalConformidad.entregaId);
    claveConformidadRef.current = key;
    try {
      await apiClient.post(`/api/v1/docucore/comunicaciones/entregas/${modalConformidad.entregaId}/conformidad`, {
        idempotencyKey: key,
        ...(modalConformidad.versionConcurrencia ? { versionConcurrencia: modalConformidad.versionConcurrencia } : {}),
        tipoConformidad,
        observaciones: observacionesConformidad.trim() || null,
      });
      const comId = modalConformidad.comunicacionId;
      setModalConformidad(null);
      claveConformidadRef.current = null;
      setAviso(
        tipoConformidad === 'CONFORME'
          ? 'Conformidad confirmada satisfactoriamente por la dependencia solicitante.'
          : 'No conformidad registrada. La solicitud ha sido devuelta para atención de observaciones.',
      );
      await cargarDatos(pagina);
      if (detalle?.comunicacionId === comId) {
        const detRes = await apiClient.get<DetalleComunicacionUI>(`/api/v1/docucore/comunicaciones/${comId}/detalle`);
        setDetalle(detRes.data);
      }
      onActualizacion?.();
    } catch (e: unknown) {
      const errResp = (e as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
      setError(errResp?.detail || errResp?.message || 'No se pudo registrar la conformidad.');
    } finally {
      setOcupado(false);
    }
  };

  const ejecutarFinalizar = async () => {
    if (!modalFinalizar || ocupado) return;
    setOcupado(true);
    setError('');
    setAviso('');
    const key = claveFinalizarRef.current ?? `fin-${modalFinalizar.comunicacionId}-${Date.now()}`;
    claveFinalizarRef.current = key;
    try {
      await apiClient.post(`/api/v1/docucore/comunicaciones/${modalFinalizar.comunicacionId}/finalizar`, {
        idempotencyKey: key,
        motivo: motivoFinalizar.trim() || null,
      });
      const comId = modalFinalizar.comunicacionId;
      setModalFinalizar(null);
      claveFinalizarRef.current = null;
      setAviso('Comunicación institucional finalizada formalmente con actuaciones completas.');
      await cargarDatos(pagina);
      if (detalle?.comunicacionId === comId) {
        const detRes = await apiClient.get<DetalleComunicacionUI>(`/api/v1/docucore/comunicaciones/${comId}/detalle`);
        setDetalle(detRes.data);
      }
      onActualizacion?.();
    } catch (e: unknown) {
      const errResp = (e as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
      setError(errResp?.detail || errResp?.message || 'No se pudo finalizar la comunicación.');
    } finally {
      setOcupado(false);
    }
  };

  const ejecutarCerrarConocimiento = async (entregaId?: string | null) => {
    if (!entregaId || ocupado) return;
    setOcupado(true);
    setError('');
    setAviso('');
    try {
      await apiClient.post(`/api/v1/docucore/comunicaciones/entregas/${entregaId}/cerrar-conocimiento`, {
        idempotencyKey: crearIdempotencyKeyRecepcion(entregaId),
      });
      setAviso('Toma de conocimiento institucional confirmada.');
      await cargarDatos(pagina);
      if (detalle?.comunicacionId) {
        const detRes = await apiClient.get<DetalleComunicacionUI>(`/api/v1/docucore/comunicaciones/${detalle.comunicacionId}/detalle`);
        setDetalle(detRes.data);
      }
      onActualizacion?.();
    } catch (e: unknown) {
      const errResp = (e as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
      setError(errResp?.detail || errResp?.message || 'No se pudo confirmar el conocimiento.');
    } finally {
      setOcupado(false);
    }
  };



  return (
    <div className="space-y-3" aria-label={modo === 'RECIBIDOS' ? 'Bandeja de recibidos' : 'Bandeja de enviados'}>
      {enRouter && (
        <RouterNavBridge
          onReady={(nav) => {
            navRef.current = nav;
          }}
        />
      )}
      {modo === 'RECIBIDOS' ? (
        <div className="flex flex-wrap gap-2">
          {[
            { label: 'Todos los recibidos', valor: '', count: contadoresRecibidos.total },
            { label: 'Pendiente de lectura', valor: 'ENTREGADO', count: contadoresRecibidos.pendienteLectura },
            { label: 'Leídos (sin confirmar)', valor: 'LEIDO', count: contadoresRecibidos.leidosPendienteConfirmar },
            { label: 'Pendiente de confirmación', valor: 'PENDIENTE_CONFIRMACION', count: contadoresRecibidos.pendienteConfirmacion },
            { label: 'Recepción confirmada', valor: 'RECEPCION_CONFIRMADA', count: contadoresRecibidos.recepcionConfirmada },
            { label: 'Pendiente de atención', valor: 'PENDIENTE_ATENCION', count: contadoresRecibidos.pendienteAtencion },
            { label: 'Pendiente de respuesta', valor: 'PENDIENTE_RESPUESTA', count: contadoresRecibidos.pendienteRespuesta ?? 0 },
            { label: 'Asignados a mí', valor: 'ASIGNADOS', count: contadoresRecibidos.asignadosAMi ?? 0 },
            { label: 'Observados', valor: 'OBSERVADOS', count: contadoresRecibidos.observados ?? 0 },
            { label: 'Subsanados', valor: 'SUBSANADOS', count: contadoresRecibidos.subsanados ?? 0 },
            { label: 'Atendidos', valor: 'ATENDIDOS', count: contadoresRecibidos.atendidos ?? 0 },
            { label: 'Archivados', valor: 'ARCHIVADOS', count: contadoresRecibidos.archivados ?? 0 },
          ].map((p) => {
            const activo = estadoFiltro === p.valor;
            return (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setEstadoFiltro(p.valor);
                  setPagina(1);
                }}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                  activo
                    ? 'border-[#006EC7] bg-[#006EC7] text-white'
                    : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {p.label}: <strong>{p.count}</strong>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {[
            { label: 'Total enviados', valor: '', count: contadoresEnviados.total },
            { label: 'En curso / pendientes de atención', valor: 'EN_CURSO', count: contadoresEnviados.enCurso },
            { label: 'Finalizadas / atendidas', valor: 'FINALIZADA', count: contadoresEnviados.finalizadas },
          ].map((p) => {
            const activo = estadoFiltro === p.valor;
            return (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setEstadoFiltro(p.valor);
                  setPagina(1);
                }}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                  activo
                    ? 'border-[#006EC7] bg-[#006EC7] text-white'
                    : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {p.label}: <strong>{p.count}</strong>
              </button>
            );
          })}
          <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900">
            Con entregas pendientes de confirmar: <strong>{contadoresEnviados.pendientesRecepcion}</strong>
          </span>
        </div>
      )}

      <div className="grid min-w-0 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2 lg:grid-cols-6">
        <input
          type="text"
          aria-label="Buscar comunicación"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          placeholder="Buscar asunto, remitente, número o CUT..."
          className="min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs lg:col-span-2"
        />
        <select
          aria-label="Filtrar comunicación por tipo documental"
          value={tipoCodigo}
          onChange={(e) => {
            setTipoCodigo(e.target.value);
            setPagina(1);
          }}
          className="min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
        >
          <option value="">Todos los tipos</option>
          {plantillas.map((p) => (
            <option key={p.codigo} value={p.codigo}>{p.nombre}</option>
          ))}
        </select>

        {modo === 'RECIBIDOS' ? (
          <select
            aria-label="Filtrar por finalidad"
            value={finalidadFiltro}
            onChange={(e) => {
              setFinalidadFiltro(e.target.value);
              setPagina(1);
            }}
            className="min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="">Todas las finalidades</option>
            <option value="PARA_ATENCION">Para atención</option>
            <option value="PARA_RESPUESTA">Para respuesta formal</option>
            <option value="PARA_APROBACION">Para aprobación</option>
            <option value="PARA_COORDINACION">Para coordinación</option>
            <option value="PARA_CUMPLIMIENTO">Para cumplimiento</option>
            <option value="PARA_CONOCIMIENTO">Para conocimiento</option>
          </select>
        ) : (
          <select
            aria-label="Filtrar por estado de envío"
            value={estadoFiltro}
            onChange={(e) => {
              setEstadoFiltro(e.target.value);
              setPagina(1);
            }}
            className="min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="">Todos los estados</option>
            <option value="ENVIADA">Enviada</option>
            <option value="EN_CURSO">En curso</option>
            <option value="ATENDIDA_PARCIALMENTE">Atendida parcialmente</option>
            <option value="ATENDIDA">Atendida</option>
            <option value="FINALIZADA">Finalizada</option>
            <option value="ARCHIVADA">Archivada</option>
          </select>
        )}

        <input
          type="text"
          aria-label={modo === 'RECIBIDOS' ? 'Área remitente' : 'Área destinataria'}
          value={areaFiltro}
          onChange={(e) => setAreaFiltro(e.target.value)}
          placeholder={modo === 'RECIBIDOS' ? 'Área remitente (ej. COORD_DSI)' : 'Área destino (ej. ABAST)'}
          className="min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
        />

        <select
          aria-label="Ordenar comunicaciones"
          value={orden}
          onChange={(e) => {
            setOrden(e.target.value);
            setPagina(1);
          }}
          className="min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
        >
          <option value="enviado_desc">Más recientes primero</option>
          <option value="enviado_asc">Más antiguos primero</option>
          {modo === 'RECIBIDOS' && <option value="limite_asc">Plazo más próximo</option>}
          <option value="asunto_asc">Asunto A–Z</option>
        </select>

        <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-6">
          <input
            type="date"
            aria-label="Enviados desde"
            value={fechaDesde}
            onChange={(e) => setFechaDesde(e.target.value)}
            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
          />
          <input
            type="date"
            aria-label="Enviados hasta"
            value={fechaHasta}
            onChange={(e) => setFechaHasta(e.target.value)}
            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
          />
          <button
            type="button"
            onClick={() => {
              setPagina(1);
              void cargarDatos(1);
            }}
            className="rounded bg-[#006EC7] px-3 py-1 text-xs font-semibold text-white hover:bg-[#005294] cursor-pointer"
          >
            Aplicar filtros
          </button>
          {hayFiltros && (
            <button
              type="button"
              onClick={() => {
                setBusqueda('');
                setTipoCodigo('');
                setEstadoFiltro('');
                setFinalidadFiltro('');
                setAreaFiltro('');
                setFechaDesde('');
                setFechaHasta('');
                setPagina(1);
                window.setTimeout(() => void cargarDatos(1), 0);
              }}
              className="text-xs font-semibold text-slate-600 underline cursor-pointer"
            >
              Limpiar filtros
            </button>
          )}
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-800">
          {error}
        </p>
      )}
      {aviso && (
        <p role="status" className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs font-medium text-blue-900">
          {aviso}
        </p>
      )}

      {cargando ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-600">
          Cargando comunicaciones institucionales...
        </div>
      ) : modo === 'RECIBIDOS' ? (
        recibidos.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-600">
            {hayFiltros
              ? 'No se encontraron comunicaciones recibidas con los filtros aplicados.'
              : 'No tiene comunicaciones recibidas registradas para su dependencia o perfil.'}
          </div>
        ) : (
          <div className="space-y-3">
            {recibidos.map((r) => (
              <article
                key={r.entregaId}
                className="rounded-lg border border-slate-200 bg-white p-3.5 text-xs shadow-2xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-bold text-slate-900">{r.tipoNombre}</span>
                    {r.numeroOficial && <span className="text-slate-600">· {r.numeroOficial}</span>}
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                        r.rolDestinatario === 'PRINCIPAL'
                          ? 'border-blue-200 bg-blue-50 text-blue-900'
                          : 'border-slate-200 bg-slate-100 text-slate-700'
                      }`}
                    >
                      {r.rolDestinatario === 'PRINCIPAL' ? 'Destinatario principal' : 'En copia'}
                    </span>
                    <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-900">
                      {r.finalidadEtiqueta}
                    </span>
                    {r.esEnvioNominado && (
                      <span className="rounded-full border border-purple-200 bg-purple-50 px-2 py-0.5 text-[10px] font-semibold text-purple-900">
                        Dirigido a: {r.usuarioDestinoNombre ?? 'Destinatario nominado'}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {r.pendienteLectura && (
                      <span className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 font-semibold text-amber-900">
                        Pendiente de lectura
                      </span>
                    )}
                    {r.estadoDestinatario === 'LEIDO' && (
                      <>
                        <span className="rounded border border-sky-300 bg-sky-50 px-2 py-0.5 font-semibold text-sky-900">
                          Leído
                        </span>
                        <span className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 font-semibold text-amber-900">
                          Pendiente de confirmación de recepción
                        </span>
                      </>
                    )}
                    {r.pendienteLectura && (
                      <span className="rounded border border-amber-200 bg-amber-50/70 px-2 py-0.5 font-semibold text-amber-800">
                        Pendiente de confirmación de recepción
                      </span>
                    )}
                    {r.recepcionConfirmada && (
                      <span className="rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-900">
                        Recepción confirmada
                      </span>
                    )}
                    {r.pendienteAtencion && (
                      <span className="rounded border border-orange-300 bg-orange-50 px-2 py-0.5 font-semibold text-orange-900">
                        Pendiente de atención
                      </span>
                    )}
                  </div>
                </div>

                <p className="mt-1.5 text-sm font-semibold text-slate-900">{r.asunto}</p>
                <p className="mt-0.5 text-[11px] text-slate-600">
                  <strong>Remitente:</strong> {r.areaEmisoraNombre} ({r.areaEmisoraCodigo}) — {r.enviadoPorNombre} ({r.enviadoPorCargo}) ·{' '}
                  <strong>Para:</strong> {r.areaDestinoNombre} ·{' '}
                  <strong>Fecha envío:</strong> {formatearFechaHora(r.enviadoEn)}
                  {r.fechaLimite ? ` · Plazo: ${formatearFechaHora(r.fechaLimite)}` : ''}
                  {r.cutReferencia ? ` · CUT: ${r.cutReferencia}` : ''}
                </p>

                {r.recepcionConfirmada && r.recibidoPorNombre && (
                  <p className="mt-1 text-[11px] text-emerald-800">
                    Recibido por <strong>{r.recibidoPorNombre}</strong> ({r.recibidoPorCargo}) el {formatearFechaHora(r.recibidoEn)}.
                  </p>
                )}

                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={ocupado || cargandoDetalle}
                    onClick={() => void abrirDetalle(r.comunicacionId, r.pendienteLectura ? r.entregaId : undefined)}
                    className="rounded border border-slate-300 bg-slate-50 px-2.5 py-1 font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                  >
                    Ver detalle {r.cantidadAdjuntos > 0 ? `(Adjuntos: ${r.cantidadAdjuntos})` : ''}
                  </button>
                  {r.accionesPermitidas.marcarLeido && (
                    <button
                      type="button"
                      disabled={ocupado}
                      onClick={() => void marcarLeidoManual(r.entregaId)}
                      className="rounded border border-sky-300 bg-sky-50 px-2.5 py-1 font-semibold text-sky-900 hover:bg-sky-100 cursor-pointer"
                    >
                      Marcar leído
                    </button>
                  )}
                  {r.accionesPermitidas.confirmarRecepcion && (
                    <button
                      type="button"
                      disabled={ocupado}
                      onClick={() => {
                        claveConfirmacionRef.current = crearIdempotencyKeyRecepcion(r.entregaId);
                        setObsRecepcion('');
                        setModalConfirmar(r);
                      }}
                      className="rounded bg-[#006EC7] px-2.5 py-1 font-semibold text-white hover:bg-[#005294] disabled:opacity-50 cursor-pointer"
                    >
                      Confirmar recepción
                    </button>
                  )}
                  {r.accionesPermitidas.iniciarAtencion && (
                    <button
                      type="button"
                      disabled={ocupado}
                      onClick={() => void ejecutarIniciarAtencion(r.entregaId, r.comunicacionId, r.versionConcurrencia)}
                      className="rounded border border-indigo-300 bg-indigo-50 px-2.5 py-1 font-semibold text-indigo-900 hover:bg-indigo-100 cursor-pointer"
                    >
                      Iniciar atención
                    </button>
                  )}
                  {r.accionesPermitidas.responder && (
                    <button
                      type="button"
                      disabled={ocupado}
                      onClick={() => abrirEditorContinuidad(r.comunicacionId, r.entregaId, 'RESPUESTA')}
                      className="rounded bg-indigo-700 px-2.5 py-1 font-semibold text-white hover:bg-indigo-800 cursor-pointer"
                    >
                      Responder
                    </button>
                  )}
                  {r.accionesPermitidas.solicitarInfoComplementaria && (
                    <button
                      type="button"
                      disabled={ocupado}
                      onClick={() => {
                        claveInfoRef.current = crearIdempotencyKeyRecepcion(r.entregaId);
                        setDetalleInfoSolicitada('');
                        setModalSolicitarInfo({
                          entregaId: r.entregaId,
                          comunicacionId: r.comunicacionId,
                          asunto: r.asunto,
                          versionConcurrencia: r.versionConcurrencia,
                        });
                      }}
                      className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1 font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                    >
                      Solicitar info complementaria
                    </button>
                  )}
                  {r.accionesPermitidas.derivar && (
                    <button
                      type="button"
                      disabled={ocupado}
                      onClick={() => void abrirModalDerivar(r.entregaId, r.comunicacionId, r.asunto, r.versionConcurrencia)}
                      className="rounded border border-violet-300 bg-violet-50 px-2.5 py-1 font-semibold text-violet-900 hover:bg-violet-100 cursor-pointer"
                    >
                      Derivar
                    </button>
                  )}
                  {r.accionesPermitidas.descargarPdf && (
                    <>
                      <button
                        type="button"
                        disabled={ocupado}
                        onClick={() => void abrirODescargarPdf(r.documentoId, false)}
                        className="rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-900 hover:bg-emerald-100 cursor-pointer"
                      >
                        Ver PDF
                      </button>
                      <button
                        type="button"
                        disabled={ocupado}
                        onClick={() => void abrirODescargarPdf(r.documentoId, true)}
                        className="rounded border border-emerald-300 bg-white px-2.5 py-1 font-semibold text-emerald-800 hover:bg-emerald-50 cursor-pointer"
                      >
                        Descargar PDF
                      </button>
                    </>
                  )}
                </div>
              </article>
            ))}
          </div>
        )
      ) : enviados.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-600">
          {hayFiltros
            ? 'No se encontraron comunicaciones enviadas con los filtros aplicados.'
            : 'Todavía no se han enviado comunicaciones institucionales desde su dependencia.'}
        </div>
      ) : (
        <div className="space-y-3">
          {enviados.map((env) => (
            <article
              key={env.comunicacionId}
              className="space-y-2 rounded-lg border border-slate-200 bg-white p-3.5 text-xs shadow-2xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-bold text-slate-900">{env.tipoNombre}</span>
                  {env.numeroOficial && <span className="text-slate-600">· {env.numeroOficial}</span>}
                  <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-800">
                    {env.estadoComunicacionEtiqueta}
                  </span>
                  {!env.emisionOficial && (
                    <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                      Demostración académica
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-600">
                  Confirmados: <strong>{env.resumenSeguimiento.recepcionesConfirmadas}</strong>/{env.resumenSeguimiento.totalDestinatarios}
                </div>
              </div>

              <p className="text-sm font-semibold text-slate-900">{env.asunto}</p>
              <p className="text-[11px] text-slate-600">
                <strong>Remitente:</strong> {env.areaEmisoraNombre} ({env.areaEmisoraCodigo}) — {env.enviadoPorNombre} ({env.enviadoPorCargo}) ·{' '}
                <strong>Enviado:</strong> {formatearFechaHora(env.enviadoEn)}
                {env.cutReferencia ? ` · CUT: ${env.cutReferencia}` : ''}
                {env.cantidadAdjuntos > 0 ? ` · Adjuntos: ${env.cantidadAdjuntos}` : ''}
              </p>

              <div className="overflow-x-auto rounded border border-slate-200 bg-slate-50/70">
                <table className="w-full text-left text-[11px]">
                  <thead className="border-b border-slate-200 bg-slate-100 text-slate-700">
                    <tr>
                      <th className="px-2.5 py-1.5 font-semibold">Destinatario</th>
                      <th className="px-2.5 py-1.5 font-semibold">Rol / Finalidad</th>
                      <th className="px-2.5 py-1.5 font-semibold">Plazo</th>
                      <th className="px-2.5 py-1.5 font-semibold">Estado individual</th>
                      <th className="px-2.5 py-1.5 font-semibold">Constancia de recepción</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {env.entregas.map((ent) => (
                      <tr key={ent.entregaId}>
                        <td className="px-2.5 py-1.5 font-medium text-slate-900">
                          {ent.areaDestinoNombre} ({ent.areaDestinoCodigo})
                          {ent.esEnvioNominado && ent.usuarioDestinoNombre ? ` — ${ent.usuarioDestinoNombre}` : ''}
                        </td>
                        <td className="px-2.5 py-1.5 text-slate-700">
                          {ent.rolDestinatario === 'PRINCIPAL' ? 'Principal' : 'Copia'} · {ent.finalidadEtiqueta}
                        </td>
                        <td className="px-2.5 py-1.5 text-slate-600">
                          {ent.fechaLimite ? formatearFechaHora(ent.fechaLimite) : 'Sin plazo'}
                        </td>
                        <td className="px-2.5 py-1.5">
                          <span
                            className={`inline-block rounded px-1.5 py-0.5 font-semibold ${
                              ent.recepcionConfirmada
                                ? 'bg-emerald-50 text-emerald-900'
                                : ent.pendienteLectura
                                  ? 'bg-amber-50 text-amber-900'
                                  : 'bg-sky-50 text-sky-900'
                            }`}
                          >
                            {ent.estadoDestinatarioEtiqueta}
                          </span>
                        </td>
                        <td className="px-2.5 py-1.5 text-slate-700">
                          {ent.recepcionConfirmada && ent.recibidoPorNombre
                            ? `${ent.recibidoPorNombre} (${ent.recibidoPorCargo ?? 'Personal'}) · ${formatearFechaHora(ent.recibidoEn)}`
                            : ent.leidoEn
                              ? `Leído el ${formatearFechaHora(ent.leidoEn)}`
                              : 'Pendiente de confirmación'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={ocupado || cargandoDetalle}
                  onClick={() => void abrirDetalle(env.comunicacionId)}
                  className="rounded border border-slate-300 bg-slate-50 px-2.5 py-1 font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                >
                  Ver seguimiento y actuaciones
                </button>
                {env.tienePdfDisponible && (
                  <>
                    <button
                      type="button"
                      disabled={ocupado}
                      onClick={() => void abrirODescargarPdf(env.documentoId, false)}
                      className="rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-900 hover:bg-emerald-100 cursor-pointer"
                    >
                      Ver PDF
                    </button>
                    <button
                      type="button"
                      disabled={ocupado}
                      onClick={() => void abrirODescargarPdf(env.documentoId, true)}
                      className="rounded border border-emerald-300 bg-white px-2.5 py-1 font-semibold text-emerald-800 hover:bg-emerald-50 cursor-pointer"
                    >
                      Descargar PDF
                    </button>
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 text-xs text-slate-600">
          <span>
            Total: <strong>{total}</strong> registro(s) · Página <strong>{pagina}</strong> de <strong>{Math.max(1, totalPaginas)}</strong>
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={pagina <= 1}
              onClick={() => setPagina((p) => Math.max(1, p - 1))}
              className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold disabled:opacity-40 cursor-pointer"
            >
              Anterior
            </button>
            <button
              type="button"
              disabled={pagina >= totalPaginas}
              onClick={() => setPagina((p) => p + 1)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold disabled:opacity-40 cursor-pointer"
            >
              Siguiente
            </button>
          </div>
        </div>
      )}

      {visorPdf && (
        <div className="space-y-2 rounded-lg border border-emerald-300 bg-emerald-50/50 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-emerald-950">
              Documento PDF ({visorPdf.nombreArchivo}
              {visorPdf.sha256 ? ` · SHA-256: ${visorPdf.sha256.slice(0, 16)}...` : ''})
            </strong>
            <button
              type="button"
              onClick={() => {
                URL.revokeObjectURL(visorPdf.url);
                setVisorPdf(null);
              }}
              className="text-slate-600 underline cursor-pointer"
            >
              Cerrar visor
            </button>
          </div>
          <iframe
            title="Visor PDF de comunicación institucional"
            src={visorPdf.url}
            className="h-[460px] w-full rounded border border-emerald-300 bg-white"
          />
        </div>
      )}

      {modalConfirmar && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar recepción de comunicación"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-lg space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-xs shadow-xl">
            <h3 className="text-base font-bold text-slate-900">Confirmar recepción institucional</h3>
            <p className="text-slate-700">
              <strong>{modalConfirmar.tipoNombre}</strong> · {modalConfirmar.asunto}
            </p>
            <p className="text-[11px] text-slate-600">
              Remitente: {modalConfirmar.areaEmisoraNombre} ({modalConfirmar.enviadoPorNombre}) · Finalidad:{' '}
              {modalConfirmar.finalidadEtiqueta}
            </p>
            <label className="block font-semibold text-slate-800">
              Observación de recepción (opcional)
              <textarea
                rows={2}
                value={obsRecepcion}
                onChange={(e) => setObsRecepcion(e.target.value)}
                placeholder="Ej. Recibido conforme para atención operativa en almacén."
                className="mt-1 w-full rounded border border-slate-300 p-2 text-xs font-normal"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={ocupado}
                onClick={() => {
                  setModalConfirmar(null);
                  claveConfirmacionRef.current = null;
                }}
                className="rounded border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={ocupado}
                onClick={() => void ejecutarConfirmacionRecepcion(modalConfirmar, obsRecepcion)}
                className="rounded bg-[#006EC7] px-3.5 py-1.5 font-semibold text-white hover:bg-[#005294] disabled:opacity-50 cursor-pointer"
              >
                {ocupado ? 'Registrando...' : 'Registrar confirmación de recepción'}
              </button>
            </div>
          </div>
        </div>
      )}

      {detalle && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Detalle de comunicación institucional"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="max-h-[88vh] w-full max-w-3xl space-y-3 overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 text-xs shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {detalle.tipoNombre} {detalle.numeroOficial ? `· ${detalle.numeroOficial}` : ''}
                </h3>
                <p className="mt-0.5 text-sm font-semibold text-slate-800">{detalle.asunto}</p>
                <p className="mt-0.5 text-[11px] text-slate-600">
                  De: {detalle.areaEmisoraNombre} ({detalle.enviadoPorNombre} — {detalle.enviadoPorCargo}) ·{' '}
                  Enviado: {formatearFechaHora(detalle.enviadoEn)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetalle(null)}
                className="rounded border border-slate-300 bg-slate-50 px-2.5 py-1 font-semibold text-slate-700 cursor-pointer"
              >
                Cerrar
              </button>
            </div>

            {detalle.observacionEnvio && (
              <p className="rounded border border-blue-200 bg-blue-50 p-2.5 text-blue-950">
                <strong>Nota de envío:</strong> {detalle.observacionEnvio}
              </p>
            )}

            {detalle.items.length > 0 && (
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <strong className="text-slate-900">Bienes o materiales solicitados ({detalle.items.length})</strong>
                </div>
                <table className="w-full border border-slate-200 text-left text-[11px]">
                  <thead className="bg-slate-100">
                    <tr>
                      <th className="px-2 py-1">N.°</th>
                      <th className="px-2 py-1">Descripción</th>
                      <th className="px-2 py-1">Unidad</th>
                      <th className="px-2 py-1">Solicitado</th>
                      <th className="px-2 py-1">Atendido</th>
                      <th className="px-2 py-1">Pendiente</th>
                      <th className="px-2 py-1">Estado ítem</th>
                      <th className="px-2 py-1">Justificación</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {detalle.items.map((it) => {
                      const atendido = it.cantidadAtendidaAcumulada ?? 0;
                      const pendiente = it.cantidadPendiente ?? Math.max(0, it.cantidadSolicitada - atendido);
                      const esCompleto = pendiente === 0 && atendido > 0;
                      return (
                        <tr key={it.numeroItem}>
                          <td className="px-2 py-1">{it.numeroItem}</td>
                          <td className="px-2 py-1 font-medium">{it.descripcion}</td>
                          <td className="px-2 py-1">{it.unidadMedida}</td>
                          <td className="px-2 py-1 font-semibold">{it.cantidadSolicitada}</td>
                          <td className="px-2 py-1 font-semibold text-emerald-800">{atendido}</td>
                          <td className={`px-2 py-1 font-semibold ${pendiente > 0 ? 'text-amber-800' : 'text-slate-500'}`}>
                            {pendiente}
                          </td>
                          <td className="px-2 py-1">
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                esCompleto
                                  ? 'bg-emerald-100 text-emerald-900'
                                  : atendido > 0
                                    ? 'bg-amber-100 text-amber-900'
                                    : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {esCompleto ? 'Atendido total' : atendido > 0 ? 'Atendido parcial' : 'Pendiente'}
                            </span>
                          </td>
                          <td className="px-2 py-1">{it.justificacion}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {detalle.adjuntos.length > 0 && (
              <div className="space-y-1.5">
                <strong className="text-slate-900">Archivos adjuntos ({detalle.adjuntos.length})</strong>
                <ul className="space-y-1">
                  {detalle.adjuntos.map((adj) => (
                    <li
                      key={adj.adjuntoId}
                      className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-1.5"
                    >
                      <span>
                        <strong>{adj.nombreOriginal}</strong> ({Math.max(1, Math.round(adj.tamanoBytes / 1024))} KB)
                      </span>
                      <button
                        type="button"
                        disabled={ocupado}
                        onClick={() => void descargarAdjunto(detalle.documentoId, adj.adjuntoId, adj.nombreOriginal)}
                        className="rounded border border-blue-300 bg-white px-2.5 py-0.5 font-semibold text-[#006EC7] hover:bg-blue-50 cursor-pointer"
                      >
                        Descargar adjunto
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {detalle.solicitudesInfoComplementaria && detalle.solicitudesInfoComplementaria.length > 0 && (
              <div className="space-y-1.5">
                <strong className="text-slate-900">
                  Solicitudes de información complementaria ({detalle.solicitudesInfoComplementaria.length})
                </strong>
                <ul className="space-y-1.5">
                  {detalle.solicitudesInfoComplementaria.map((sol) => (
                    <li
                      key={sol.actuacionId}
                      className="rounded border border-amber-200 bg-amber-50/70 px-3 py-2 space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-amber-950">
                          {sol.actorNombre} ({sol.actorCargo})
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            sol.estado === 'RESPONDIDA'
                              ? 'bg-emerald-100 text-emerald-900'
                              : 'bg-amber-200 text-amber-950'
                          }`}
                        >
                          {sol.estado === 'RESPONDIDA' ? 'Respondida' : 'Pendiente del remitente'} · {formatearFechaHora(sol.creadoEn)}
                        </span>
                      </div>
                      <p className="text-slate-800">{sol.detalle}</p>
                      {sol.respuestaDetalle && (
                        <p className="rounded border border-emerald-200 bg-white px-2.5 py-1.5 text-emerald-950">
                          <strong>Respuesta ({sol.respuestaActorNombre} · {formatearFechaHora(sol.respuestaFecha)}):</strong>{' '}
                          {sol.respuestaDetalle}
                        </p>
                      )}
                      {sol.estado === 'PENDIENTE' && detalle.accionesPermitidas?.responderInfoComplementaria && sol.entregaId && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              claveSubsanacionRef.current = crearIdempotencyKeyRecepcion(sol.entregaId!);
                              setDetalleInfoRespuesta('');
                              setModalResponderInfo({
                                entregaId: sol.entregaId!,
                                comunicacionId: detalle.comunicacionId,
                                asunto: detalle.asunto,
                              });
                            }}
                            className="rounded bg-amber-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-800 cursor-pointer"
                          >
                            Responder información complementaria
                          </button>
                          <button
                            type="button"
                            onClick={() => abrirEditorContinuidad(detalle.comunicacionId, sol.entregaId, 'SUBSANACION')}
                            className="rounded border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-50 cursor-pointer"
                          >
                            Redactar documento de subsanación
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {detalle.derivaciones && detalle.derivaciones.length > 0 && (
              <div className="space-y-1.5">
                <strong className="text-slate-900">Derivaciones institucionales ({detalle.derivaciones.length})</strong>
                <ul className="space-y-1.5">
                  {detalle.derivaciones.map((drv) => (
                    <li key={drv.actuacionId} className="rounded border border-violet-200 bg-violet-50/60 px-3 py-2 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-violet-950">
                          {drv.areaOrigenNombre} → {drv.areaDestinoNombre ?? drv.areaDestinoCodigo ?? 'Dependencia'}
                          {drv.usuarioDestinoNombre ? ` (${drv.usuarioDestinoNombre})` : ''}
                        </span>
                        <span className="text-[11px] text-slate-500">{formatearFechaHora(drv.creadoEn)}</span>
                      </div>
                      <p className="text-slate-800">
                        <strong>Motivo:</strong> {drv.motivo}
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                        <span>Derivado por: {drv.actorNombre} ({drv.actorCargo})</span>
                        {drv.documentoProveidoId && drv.puedeDescargarProveido && (
                          <button
                            type="button"
                            disabled={ocupado}
                            onClick={() => void abrirODescargarPdf(drv.documentoProveidoId!, true)}
                            className="rounded border border-violet-300 bg-white px-2 py-0.5 font-semibold text-violet-900 hover:bg-violet-50 cursor-pointer"
                          >
                            Descargar proveído
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {detalle.relacionesDocumentales && detalle.relacionesDocumentales.length > 0 && (
              <div className="space-y-1.5">
                <strong className="text-slate-900">
                  Documentos relacionados y continuidad ({detalle.relacionesDocumentales.length})
                </strong>
                <ul className="space-y-1.5">
                  {detalle.relacionesDocumentales.map((rel) => (
                    <li
                      key={rel.relacionId}
                      className="rounded border border-slate-200 bg-indigo-50/40 px-3 py-2 space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-indigo-950">
                            {rel.direccion === 'ANTECEDENTE' ? 'Documento origen' : rel.tipoRelacionEtiqueta}
                          </span>
                          <span className="font-bold text-slate-900">
                            {rel.documentoRelacionado.tipoNombre}
                            {rel.documentoRelacionado.numeroOficial ? ` · ${rel.documentoRelacionado.numeroOficial}` : ''}
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-500">
                          {rel.documentoRelacionado.fechaDocumento}
                        </span>
                      </div>
                      <p className="text-slate-800">{rel.documentoRelacionado.asunto}</p>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                        <span>
                          Emisor: {rel.documentoRelacionado.emisorNombre} ({rel.documentoRelacionado.areaEmisoraCodigo})
                          {rel.documentoRelacionado.estadoComunicacionEtiqueta
                            ? ` · ${rel.documentoRelacionado.estadoComunicacionEtiqueta}`
                            : ''}
                        </span>
                        {rel.documentoRelacionado.puedeDescargarPdf ? (
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              disabled={ocupado}
                              onClick={() => void abrirODescargarPdf(rel.documentoRelacionado.documentoId, false)}
                              className="rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-900 cursor-pointer"
                            >
                              Ver PDF
                            </button>
                            <button
                              type="button"
                              disabled={ocupado}
                              onClick={() => void abrirODescargarPdf(rel.documentoRelacionado.documentoId, true)}
                              className="rounded border border-emerald-300 bg-white px-2 py-0.5 font-semibold text-emerald-800 cursor-pointer"
                            >
                              Descargar PDF
                            </button>
                          </div>
                        ) : (
                          <span className="rounded border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                            Acceso al documento restringido a sus participantes
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="space-y-1.5">
              <strong className="text-slate-900">Historial inmutable de actuaciones ({detalle.actuaciones.length})</strong>
              <ol className="max-h-56 space-y-1.5 overflow-y-auto">
                {detalle.actuaciones.map((act) => (
                  <li key={act.actuacionId} className="rounded border border-slate-200 bg-slate-50 px-3 py-2">
                    <div className="flex flex-wrap justify-between gap-2">
                      <span className="font-bold text-slate-900">{act.tipoActuacion}</span>
                      <span className="text-[11px] text-slate-500">{formatearFechaHora(act.creadoEn)}</span>
                    </div>
                    <p className="mt-0.5 text-slate-700">{act.detalle}</p>
                    <p className="text-[11px] text-slate-500">
                      Actor: {act.actorNombre} ({act.actorCargo})
                    </p>
                  </li>
                ))}
              </ol>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
              <div className="flex flex-wrap gap-2">
                {detalle.accionesPermitidas?.atender && detalle.entregaPropia && (
                  <button
                    type="button"
                    disabled={ocupado}
                    onClick={() =>
                      abrirModalAtencion(
                        detalle.entregaPropia!.entregaId,
                        detalle.comunicacionId,
                        detalle.asunto,
                        detalle.items,
                        detalle.entregaPropia?.versionConcurrencia,
                      )
                    }
                    className="rounded bg-emerald-700 px-3 py-1 font-semibold text-white hover:bg-emerald-800 cursor-pointer"
                  >
                    Atender solicitud
                  </button>
                )}
                {detalle.accionesPermitidas?.darConformidad && (
                  <button
                    type="button"
                    disabled={ocupado}
                    onClick={() => {
                      const entPrincipal =
                        detalle.entregas.find((e) => e.rolDestinatario === 'PRINCIPAL') ?? detalle.entregaPropia;
                      if (entPrincipal) {
                        claveConformidadRef.current = crearIdempotencyKeyRecepcion(entPrincipal.entregaId);
                        setTipoConformidad('CONFORME');
                        setObservacionesConformidad('');
                        setModalConformidad({
                          entregaId: entPrincipal.entregaId,
                          comunicacionId: detalle.comunicacionId,
                          asunto: detalle.asunto,
                          versionConcurrencia: entPrincipal.versionConcurrencia,
                        });
                      }
                    }}
                    className="rounded bg-indigo-800 px-3 py-1 font-semibold text-white hover:bg-indigo-900 cursor-pointer"
                  >
                    Confirmar conformidad
                  </button>
                )}
                {detalle.accionesPermitidas?.finalizar && (
                  <button
                    type="button"
                    disabled={ocupado}
                    onClick={() => {
                      setMotivoFinalizar('Cierre formal tras atención y conformidad satisfactorias.');
                      setModalFinalizar({
                        comunicacionId: detalle.comunicacionId,
                        asunto: detalle.asunto,
                      });
                    }}
                    className="rounded bg-slate-900 px-3 py-1 font-semibold text-white hover:bg-black cursor-pointer"
                  >
                    Finalizar comunicación
                  </button>
                )}
                {detalle.accionesPermitidas?.cerrarConocimiento && detalle.entregaPropia && (
                  <button
                    type="button"
                    disabled={ocupado}
                    onClick={() => void ejecutarCerrarConocimiento(detalle.entregaPropia?.entregaId)}
                    className="rounded border border-slate-400 bg-white px-3 py-1 font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                  >
                    Confirmar conocimiento
                  </button>
                )}
                {detalle.accionesPermitidas?.responder && detalle.entregaPropia && (
                  <button
                    type="button"
                    disabled={ocupado}
                    onClick={() =>
                      abrirEditorContinuidad(detalle.comunicacionId, detalle.entregaPropia?.entregaId, 'RESPUESTA')
                    }
                    className="rounded bg-indigo-700 px-3 py-1 font-semibold text-white hover:bg-indigo-800 cursor-pointer"
                  >
                    Responder con documento
                  </button>
                )}
                {detalle.accionesPermitidas?.solicitarInfoComplementaria && detalle.entregaPropia && (
                  <button
                    type="button"
                    disabled={ocupado}
                    onClick={() => {
                      const entId = detalle.entregaPropia!.entregaId;
                      claveInfoRef.current = crearIdempotencyKeyRecepcion(entId);
                      setDetalleInfoSolicitada('');
                      setModalSolicitarInfo({
                        entregaId: entId,
                        comunicacionId: detalle.comunicacionId,
                        asunto: detalle.asunto,
                      });
                    }}
                    className="rounded border border-amber-300 bg-amber-50 px-3 py-1 font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                  >
                    Solicitar info complementaria
                  </button>
                )}
                {detalle.accionesPermitidas?.derivar && detalle.entregaPropia && (
                  <button
                    type="button"
                    disabled={ocupado}
                    onClick={() =>
                      void abrirModalDerivar(
                        detalle.entregaPropia!.entregaId,
                        detalle.comunicacionId,
                        detalle.asunto,
                      )
                    }
                    className="rounded border border-violet-300 bg-violet-50 px-3 py-1 font-semibold text-violet-900 hover:bg-violet-100 cursor-pointer"
                  >
                    Derivar
                  </button>
                )}
                {detalle.tienePdfDisponible && (
                  <>
                    <button
                      type="button"
                      disabled={ocupado}
                      onClick={() => void abrirODescargarPdf(detalle.documentoId, false)}
                      className="rounded border border-emerald-300 bg-emerald-50 px-3 py-1 font-semibold text-emerald-900 cursor-pointer"
                    >
                      Ver PDF del documento
                    </button>
                    <button
                      type="button"
                      disabled={ocupado}
                      onClick={() => void abrirODescargarPdf(detalle.documentoId, true)}
                      className="rounded border border-emerald-300 bg-white px-3 py-1 font-semibold text-emerald-800 cursor-pointer"
                    >
                      Descargar PDF
                    </button>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDetalle(null)}
                className="rounded border border-slate-300 bg-slate-100 px-3 py-1 font-semibold text-slate-700 cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {modalSolicitarInfo && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Solicitar información complementaria"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-lg space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-xs shadow-xl">
            <h3 className="text-base font-bold text-slate-900">Solicitar información complementaria</h3>
            <p className="text-slate-700">{modalSolicitarInfo.asunto}</p>
            <label className="block font-semibold text-slate-800">
              Detalle de la información o sustento faltante *
              <textarea
                rows={3}
                value={detalleInfoSolicitada}
                onChange={(e) => setDetalleInfoSolicitada(e.target.value)}
                placeholder="Indique qué especificaciones, anexos o aclaraciones debe remitir el área solicitante."
                className="mt-1 w-full rounded border border-slate-300 p-2 text-xs font-normal"
              />
            </label>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  const info = modalSolicitarInfo;
                  setModalSolicitarInfo(null);
                  abrirEditorContinuidad(info.comunicacionId, info.entregaId, 'SOLICITUD_INFO_COMPLEMENTARIA');
                }}
                className="text-[11px] font-semibold text-amber-900 underline cursor-pointer"
              >
                Redactar oficio/nota formal en Editor
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={ocupado}
                  onClick={() => setModalSolicitarInfo(null)}
                  className="rounded border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={ocupado}
                  onClick={() => void ejecutarSolicitarInfo()}
                  className="rounded bg-amber-700 px-3.5 py-1.5 font-semibold text-white hover:bg-amber-800 disabled:opacity-50 cursor-pointer"
                >
                  {ocupado ? 'Registrando...' : 'Registrar solicitud'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {modalResponderInfo && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Responder información complementaria"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-lg space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-xs shadow-xl">
            <h3 className="text-base font-bold text-slate-900">Remitir información complementaria</h3>
            <p className="text-slate-700">{modalResponderInfo.asunto}</p>
            <label className="block font-semibold text-slate-800">
              Respuesta o aclaración complementaria *
              <textarea
                rows={3}
                value={detalleInfoRespuesta}
                onChange={(e) => setDetalleInfoRespuesta(e.target.value)}
                placeholder="Detalle la información complementaria solicitada para continuar la atención."
                className="mt-1 w-full rounded border border-slate-300 p-2 text-xs font-normal"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={ocupado}
                onClick={() => setModalResponderInfo(null)}
                className="rounded border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={ocupado}
                onClick={() => void ejecutarResponderInfo()}
                className="rounded bg-emerald-700 px-3.5 py-1.5 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
              >
                {ocupado ? 'Enviando...' : 'Enviar información complementaria'}
              </button>
            </div>
          </div>
        </div>
      )}

      {modalDerivar && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Derivar comunicación institucional"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-lg space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-xs shadow-xl">
            <h3 className="text-base font-bold text-slate-900">Derivar comunicación institucional</h3>
            <p className="text-slate-700">{modalDerivar.asunto}</p>
            <label className="block font-semibold text-slate-800">
              Dependencia destino competente *
              <select
                value={areaDerivarId}
                onChange={(e) => {
                  setAreaDerivarId(e.target.value);
                  setUsuarioDerivarId('');
                }}
                className="mt-1 w-full rounded border border-slate-300 bg-white p-2 text-xs font-normal"
              >
                <option value="">Seleccione dependencia autorizada...</option>
                {depsDerivar.map((d) => (
                  <option key={d.areaId} value={d.areaId} disabled={d.esVacante}>
                    {d.nombre} ({d.codigo}){d.esVacante ? ' — Sin personal autorizado' : ''}
                  </option>
                ))}
              </select>
            </label>
            {areaDerivarId && (
              <label className="block font-semibold text-slate-800">
                Destinatario específico en la dependencia (opcional)
                <select
                  value={usuarioDerivarId}
                  onChange={(e) => setUsuarioDerivarId(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 bg-white p-2 text-xs font-normal"
                >
                  <option value="">Cualquier personal autorizado de la dependencia</option>
                  {persDerivar
                    .filter((p) => p.areaId === areaDerivarId)
                    .map((p) => (
                      <option key={p.usuarioId} value={p.usuarioId}>
                        {p.nombre} ({p.cargoNombre})
                      </option>
                    ))}
                </select>
              </label>
            )}
            <label className="block font-semibold text-slate-800">
              Finalidad de la derivación
              <select
                value={finalidadDerivar}
                onChange={(e) => setFinalidadDerivar(e.target.value)}
                className="mt-1 w-full rounded border border-slate-300 bg-white p-2 text-xs font-normal"
              >
                <option value="PARA_ATENCION">Para atención</option>
                <option value="PARA_RESPUESTA">Para respuesta formal</option>
                <option value="PARA_COORDINACION">Para coordinación</option>
                <option value="PARA_CUMPLIMIENTO">Para cumplimiento</option>
              </select>
            </label>
            <label className="block font-semibold text-slate-800">
              Motivo sustentado de la derivación *
              <textarea
                rows={3}
                value={motivoDerivar}
                onChange={(e) => setMotivoDerivar(e.target.value)}
                placeholder="Explique la competencia funcional que justifica derivar a la dependencia seleccionada."
                className="mt-1 w-full rounded border border-slate-300 p-2 text-xs font-normal"
              />
            </label>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  const drv = modalDerivar;
                  setModalDerivar(null);
                  abrirEditorContinuidad(drv.comunicacionId, drv.entregaId, 'DERIVACION_SUSTENTADA');
                }}
                className="text-[11px] font-semibold text-violet-900 underline cursor-pointer"
              >
                Redactar documento de derivación en Editor
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={ocupado}
                  onClick={() => setModalDerivar(null)}
                  className="rounded border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={ocupado}
                  onClick={() => void ejecutarDerivar()}
                  className="rounded bg-violet-700 px-3.5 py-1.5 font-semibold text-white hover:bg-violet-800 disabled:opacity-50 cursor-pointer"
                >
                  {ocupado ? 'Derivando...' : 'Derivar comunicación'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 5F: Modal de atención de solicitudes */}
      {modalAtencion && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto space-y-3 rounded-lg bg-white p-5 shadow-xl text-xs">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-2">
              <h3 className="text-sm font-bold text-slate-900">
                Atención de solicitud / Requerimiento institucional
              </h3>
              <button
                type="button"
                onClick={() => setModalAtencion(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                ✕
              </button>
            </div>
            <p className="text-slate-600">
              <strong>Asunto:</strong> {modalAtencion.asunto}
            </p>

            {modalAtencion.items.length > 0 && (
              <div className="space-y-2 rounded border border-slate-200 bg-slate-50 p-3">
                <strong className="text-slate-900">Cantidades a atender por ítem:</strong>
                <div className="space-y-3">
                  {modalAtencion.items.map((it, idx) => (
                    <div key={it.itemId || idx} className="rounded border border-slate-200 bg-white p-2.5 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-slate-900">
                          Ítem N.° {it.numeroItem}: {it.descripcion} ({it.unidadMedida})
                        </span>
                        <div className="flex gap-2 text-[11px] text-slate-600">
                          <span>Solicitado: <strong>{it.cantidadSolicitada}</strong></span>
                          <span>Atendido previo: <strong>{it.cantidadAtendidaAcumulada}</strong></span>
                          <span>Pendiente: <strong className={it.cantidadPendiente > 0 ? 'text-amber-800' : 'text-slate-500'}>{it.cantidadPendiente}</strong></span>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <label className="block text-slate-700">
                          Cantidad a entregar en esta atención:
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={it.cantidadAEntregar}
                            onChange={(e) => {
                              const val = Number(e.target.value) || 0;
                              setModalAtencion({
                                ...modalAtencion,
                                items: modalAtencion.items.map((item, i) =>
                                  i === idx ? { ...item, cantidadAEntregar: val } : item,
                                ),
                              });
                            }}
                            className="mt-0.5 w-full rounded border border-slate-300 p-1.5 text-xs font-semibold"
                          />
                        </label>
                        <label className="block text-slate-700">
                          Observación del ítem (opcional):
                          <input
                            type="text"
                            value={it.observaciones}
                            placeholder="N.° de lote, estado físico, etc."
                            onChange={(e) => {
                              const val = e.target.value;
                              setModalAtencion({
                                ...modalAtencion,
                                items: modalAtencion.items.map((item, i) =>
                                  i === idx ? { ...item, observaciones: val } : item,
                                ),
                              });
                            }}
                            className="mt-0.5 w-full rounded border border-slate-300 p-1.5 text-xs font-normal"
                          />
                        </label>
                      </div>
                      {it.cantidadAEntregar > it.cantidadPendiente && (
                        <div className="rounded border border-amber-300 bg-amber-50 p-2 space-y-1">
                          <label className="flex items-center gap-1.5 font-bold text-amber-950">
                            <input
                              type="checkbox"
                              checked={it.esExcedenteJustificado}
                              onChange={(e) => {
                                const chk = e.target.checked;
                                setModalAtencion({
                                  ...modalAtencion,
                                  items: modalAtencion.items.map((item, i) =>
                                    i === idx ? { ...item, esExcedenteJustificado: chk } : item,
                                  ),
                                });
                              }}
                            />
                            Entrega extraordinaria justificada (supera cantidad pendiente)
                          </label>
                          <input
                            type="text"
                            value={it.justificacionExcedente}
                            placeholder="Justificación formal del excedente entregado (mínimo 10 caracteres)"
                            onChange={(e) => {
                              const val = e.target.value;
                              setModalAtencion({
                                ...modalAtencion,
                                items: modalAtencion.items.map((item, i) =>
                                  i === idx ? { ...item, justificacionExcedente: val } : item,
                                ),
                              });
                            }}
                            className="w-full rounded border border-amber-400 p-1.5 text-xs font-normal"
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <label className="block font-semibold text-slate-800">
              Detalle o nota de atención *
              <textarea
                rows={2}
                value={detalleAtencion}
                onChange={(e) => setDetalleAtencion(e.target.value)}
                placeholder="Indique las condiciones de entrega, constancia material o actuación realizada."
                className="mt-1 w-full rounded border border-slate-300 p-2 text-xs font-normal"
              />
            </label>

            <div className="rounded border border-slate-200 bg-slate-50 p-2.5 space-y-1.5">
              <label className="flex items-center gap-1.5 font-bold text-slate-800">
                <input
                  type="checkbox"
                  checked={esImposibilidad}
                  onChange={(e) => setEsImposibilidad(e.target.checked)}
                />
                Imposibilidad material justificada de atención (sin disponibilidad o no atendible)
              </label>
              {esImposibilidad && (
                <textarea
                  rows={2}
                  value={motivoImposibilidad}
                  onChange={(e) => setMotivoImposibilidad(e.target.value)}
                  placeholder="Justifique detalladamente el motivo de imposibilidad o falta de disponibilidad presupuestal/física (mínimo 10 caracteres)."
                  className="w-full rounded border border-red-300 p-2 text-xs font-normal"
                />
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={ocupado}
                onClick={() => setModalAtencion(null)}
                className="rounded border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={ocupado}
                onClick={() => void ejecutarAtencion()}
                className="rounded bg-emerald-700 px-3.5 py-1.5 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
              >
                {ocupado ? 'Registrando...' : 'Registrar atención'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 5F: Modal de conformidad del solicitante */}
      {modalConformidad && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-lg space-y-3 rounded-lg bg-white p-5 shadow-xl text-xs">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-2">
              <h3 className="text-sm font-bold text-slate-900">
                Pronunciamiento de conformidad (Dependencia solicitante)
              </h3>
              <button
                type="button"
                onClick={() => setModalConformidad(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                ✕
              </button>
            </div>
            <p className="text-slate-600">
              <strong>Asunto:</strong> {modalConformidad.asunto}
            </p>
            <div className="space-y-2 rounded border border-slate-200 bg-slate-50 p-3">
              <span className="font-bold text-slate-900">Resultado de la verificación de recepción:</span>
              <div className="space-y-1.5">
                <label className="flex items-center gap-2 cursor-pointer font-medium text-slate-800">
                  <input
                    type="radio"
                    name="tipoConformidad"
                    value="CONFORME"
                    checked={tipoConformidad === 'CONFORME'}
                    onChange={() => setTipoConformidad('CONFORME')}
                  />
                  <span>
                    <strong>Conforme</strong> — Los bienes, materiales o actuaciones recibidas coinciden con lo solicitado.
                  </span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer font-medium text-slate-800">
                  <input
                    type="radio"
                    name="tipoConformidad"
                    value="NO_CONFORME"
                    checked={tipoConformidad === 'NO_CONFORME'}
                    onChange={() => setTipoConformidad('NO_CONFORME')}
                  />
                  <span>
                    <strong>No conforme</strong> — Existen faltantes, daños o discrepancias. Requiere subsanación por el área receptora.
                  </span>
                </label>
              </div>
            </div>
            <label className="block font-semibold text-slate-800">
              {tipoConformidad === 'NO_CONFORME'
                ? 'Observaciones de no conformidad (obligatorias, mínimo 10 caracteres) *'
                : 'Observaciones o nota de conformidad (opcional)'}
              <textarea
                rows={3}
                value={observacionesConformidad}
                onChange={(e) => setObservacionesConformidad(e.target.value)}
                placeholder={
                  tipoConformidad === 'NO_CONFORME'
                    ? 'Detalle con precisión las discrepancias encontradas para que el área receptora pueda subsanarlas.'
                    : 'Indique constancia de recepción conforme.'
                }
                className="mt-1 w-full rounded border border-slate-300 p-2 text-xs font-normal"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={ocupado}
                onClick={() => setModalConformidad(null)}
                className="rounded border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={ocupado}
                onClick={() => void ejecutarConformidad()}
                className={`rounded px-3.5 py-1.5 font-semibold text-white disabled:opacity-50 cursor-pointer ${
                  tipoConformidad === 'CONFORME' ? 'bg-indigo-800 hover:bg-indigo-900' : 'bg-red-700 hover:bg-red-800'
                }`}
              >
                {ocupado ? 'Registrando...' : 'Confirmar pronunciamiento'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 5F: Modal de finalización / cierre formal */}
      {modalFinalizar && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-md space-y-3 rounded-lg bg-white p-5 shadow-xl text-xs">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-2">
              <h3 className="text-sm font-bold text-slate-900">
                Finalizar comunicación institucional
              </h3>
              <button
                type="button"
                onClick={() => setModalFinalizar(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                ✕
              </button>
            </div>
            <p className="text-slate-600">
              <strong>Asunto:</strong> {modalFinalizar.asunto}
            </p>
            <p className="rounded border border-slate-200 bg-slate-50 p-2 text-slate-700">
              El cierre formal concluye el ciclo de la comunicación institucional tras completarse las atenciones y conformidades correspondientes. No modifica expedientes ni documentos históricos.
            </p>
            <label className="block font-semibold text-slate-800">
              Motivo o nota de finalización (opcional)
              <textarea
                rows={2}
                value={motivoFinalizar}
                onChange={(e) => setMotivoFinalizar(e.target.value)}
                placeholder="Cierre formal de comunicación institucional."
                className="mt-1 w-full rounded border border-slate-300 p-2 text-xs font-normal"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={ocupado}
                onClick={() => setModalFinalizar(null)}
                className="rounded border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={ocupado}
                onClick={() => void ejecutarFinalizar()}
                className="rounded bg-slate-900 px-3.5 py-1.5 font-semibold text-white hover:bg-black disabled:opacity-50 cursor-pointer"
              >
                {ocupado ? 'Finalizando...' : 'Finalizar comunicación'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
