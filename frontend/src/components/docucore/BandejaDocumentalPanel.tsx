import { useEffect, useState } from 'react';
import { apiClient } from '../../api/client';
import { useAuthStore } from '../../stores/authStore';
import { BandejaComunicacionesPanel } from './BandejaComunicacionesPanel';
import { ModalEnvioComunicacion } from './ModalEnvioComunicacion';

export interface AccionesDocumento {
  ver: boolean;
  editar: boolean;
  enviarRevision: boolean;
  observar: boolean;
  aprobar: boolean;
  prepararFirma: boolean;
  firmarConDnie?: boolean;
  anularDocumento?: boolean;
  verPdfFirmado?: boolean;
  descargarPdf: boolean;
  verHistorial: boolean;
  descartarBorrador: boolean;
}

export interface DocumentoBandejaItem {
  documentoId: string;
  fuente: 'sigd_doc.documento_institucional' | 'sigd_doc.resolucion';
  soloLecturaEditor: boolean;
  tipoCodigo: string;
  tipoNombre: string;
  estado: string;
  oficial: boolean;
  esBorrador: boolean;
  areaEmisoraCodigo: string;
  autoridadEmisoraId?: string | null;
  revisorId?: string | null;
  aprobadorId?: string | null;
  firmanteId?: string | null;
  emisorNombre: string;
  emisorCargo: string | null;
  tipoDestinatario?: 'INTERNO' | 'EXTERNO' | 'MULTIPLE';
  destinatarioAreaCodigo?: string | null;
  destinatario: string;
  cargoDestinatario: string | null;
  destinatariosMultiples: string[];
  asunto: string;
  referencia: string | null;
  cutReferencia: string | null;
  expedienteId: string | null;
  cuerpo: string;
  antecedentes: string | null;
  conclusiones: string | null;
  camposEspecificos?: Record<string, string>;
  anexos?: string[];
  margenesMm?: { superior: number; inferior: number; izquierdo: number; derecho: number } | null;
  numeroOficial: string | null;
  fechaDocumento: string;
  version: number;
  actualizadoEn: string;
  creadorNombre: string | null;
  categoriaDocumental?: 'COMUNICACION_INTERNA' | 'VINCULADO_TRAMITE' | 'COMUNICACION_EXTERNA';
  plantillaVersion: number;
  sha256Pdf: string | null;
  s3Key: string | null;
  firmasRequeridas?: number;
  firmantesPendientes: number;
  firmasCompletadas?: number;
  estadoFirmaResumen?: 'SIN_PLAN' | 'PENDIENTE_FIRMA' | 'FIRMA_PARCIAL' | 'FIRMADO';
  firmaTecnicaCompletada?: boolean;
  emisionOficialBloqueada?: boolean;
  siguienteFirmanteCargo?: string | null;
  siguienteFirmanteNombre?: string | null;
  pendienteDeMiFirma?: boolean;
  yaFirmeDocumento?: boolean;
  tienePdfFirmado?: boolean;
  accionesPermitidas: AccionesDocumento;
}

interface ContadoresBandeja {
  activos?: number;
  todos: number;
  recibidos?: number;
  enviados?: number;
  misBorradores: number;
  pendientesRevision: number;
  observados: number;
  aprobados: number;
  pendientesFirma: number;
  enFirmaOtros?: number;
  firmasIncidencias?: number;
  emitidos: number;
  anuladosDescartados: number;
}

interface FirmantePlan {
  orden: number;
  rolEsperado: string;
  usuarioId: string;
  nombre: string;
  cargo: string;
  areaCodigo: string;
  obligatorio: boolean;
  estadoFirma: 'PENDIENTE' | 'FIRMADO';
}

interface HistorialRespuesta {
  documentoId: string;
  tipoCodigo: string;
  estado: string;
  versionActual: number;
  numeroOficial: string | null;
  sha256Pdf: string | null;
  s3Key: string | null;
  observaciones: Array<{
    eventoId: string;
    fecha: string;
    autorNombre: string;
    autorCargo: string;
    motivo: string;
    versionObservada: number;
  }>;
  aprobacionVigente: {
    versionAprobada: number;
    sha256Contenido: string;
    aprobadorNombre: string;
    aprobadorCargo: string;
    aprobadoEn: string;
    comentario: string | null;
  } | null;
  preparacionFirma: {
    numeroOficial: string;
    sha256Pdf: string;
    s3Key: string;
    esPruebaSintetica: boolean;
    emisionInstitucionalValida: boolean;
    firmantes: FirmantePlan[];
    firmasPendientes: number;
  } | null;
  eventos: Array<{
    eventoId: string;
    tipoEvento: string;
    estadoAnterior: string | null;
    estadoNuevo: string | null;
    detalle: string;
    actorNombre: string;
    creadoEn: string;
  }>;
}

interface BandejaDocumentalPanelProps {
  plantillas: Array<{ codigo: string; nombre: string }>;
  onEditarDocumento: (doc: DocumentoBandejaItem) => void;
  onCambiosExternos?: () => void;
  categoriaInicial?: string;
  modoSoloFirma?: boolean;
}

const CATEGORIAS = [
  { clave: 'ACTIVOS', etiqueta: 'Activos', campo: 'activos' },
  { clave: 'RECIBIDOS', etiqueta: 'Recibidos', campo: 'recibidos' },
  { clave: 'ENVIADOS', etiqueta: 'Enviados', campo: 'enviados' },
  { clave: 'MIS_BORRADORES', etiqueta: 'Mis borradores', campo: 'misBorradores' },
  { clave: 'PENDIENTES_REVISION', etiqueta: 'Pendientes revisión', campo: 'pendientesRevision' },
  { clave: 'OBSERVADOS', etiqueta: 'Observados', campo: 'observados' },
  { clave: 'APROBADOS', etiqueta: 'Aprobados', campo: 'aprobados' },
  { clave: 'PENDIENTES_FIRMA', etiqueta: 'Pendientes de mi firma', campo: 'pendientesFirma' },
  { clave: 'EN_FIRMA_OTROS', etiqueta: 'En firma de otros', campo: 'enFirmaOtros' },
  { clave: 'EMITIDOS', etiqueta: 'Firmados / Emitidos', campo: 'emitidos' },
  { clave: 'ANULADOS_DESCARTADOS', etiqueta: 'Anulados', campo: 'anuladosDescartados' },
] as const;

const CATEGORIAS_SOLO_FIRMA = [
  { clave: 'PENDIENTES_FIRMA', etiqueta: 'Pendientes de mi firma', campo: 'pendientesFirma' },
  { clave: 'EN_FIRMA_OTROS', etiqueta: 'En firma de otros', campo: 'enFirmaOtros' },
  { clave: 'EMITIDOS', etiqueta: 'Firmados / Emitidos', campo: 'emitidos' },
  { clave: 'FIRMAS_INCIDENCIAS', etiqueta: 'Firmas con incidencias', campo: 'firmasIncidencias' },
] as const;

function formatearFechaHoraHistorial(iso: string): string {
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return iso;
  return fecha.toLocaleString('es-PE', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function resumirDetalleHistorial(detalle: string): string {
  const texto = (detalle ?? '').trim();
  if (!texto) return '';
  if (texto.startsWith('{') && texto.endsWith('}')) {
    try {
      const obj = JSON.parse(texto) as Record<string, unknown>;
      const partes: string[] = [];
      if (typeof obj.titularCertificado === 'string' && obj.titularCertificado.trim()) {
        partes.push(`Titular certificado: ${obj.titularCertificado.trim()}`);
      }
      if (
        typeof obj.cuentaFirmanteNombre === 'string' &&
        obj.cuentaFirmanteNombre.trim() &&
        obj.cuentaFirmanteNombre.trim().toUpperCase() !==
          String(obj.titularCertificado ?? '').trim().toUpperCase()
      ) {
        partes.push(`Cuenta firmante: ${obj.cuentaFirmanteNombre.trim()}`);
      }
      if (typeof obj.detalleDiscrepanciaIdentidad === 'string' && obj.detalleDiscrepanciaIdentidad.trim()) {
        partes.push(`Identidad: ${obj.detalleDiscrepanciaIdentidad.trim()}`);
      }
      if (typeof obj.motivo === 'string' && obj.motivo.trim()) partes.push(`Motivo: ${obj.motivo.trim()}`);
      if (typeof obj.comentario === 'string' && obj.comentario.trim()) partes.push(`Comentario: ${obj.comentario.trim()}`);
      if (typeof obj.numeroOficial === 'string' && obj.numeroOficial.trim()) partes.push(`Correlativo: ${obj.numeroOficial.trim()}`);
      if (typeof obj.version === 'number') partes.push(`Versión v${obj.version}`);
      if (typeof obj.versionAprobada === 'number') partes.push(`Versión aprobada v${obj.versionAprobada}`);
      if (typeof obj.versionObservada === 'number') partes.push(`Versión observada v${obj.versionObservada}`);
      if (typeof obj.detalle === 'string' && obj.detalle.trim()) partes.push(obj.detalle.trim());
      if (typeof obj.error === 'string' && obj.error.trim()) partes.push(`Incidencia: ${obj.error.trim()}`);
      if (partes.length > 0) return partes.join(' · ');
    } catch {
      // continuar con texto plano
    }
  }
  return texto;
}

const ETIQUETA_CATEGORIA_DOC: Record<
  'COMUNICACION_INTERNA' | 'VINCULADO_TRAMITE' | 'COMUNICACION_EXTERNA',
  { texto: string; estilo: string }
> = {
  COMUNICACION_INTERNA: { texto: 'Comunicación interna', estilo: 'bg-sky-50 text-sky-800 border-sky-200' },
  VINCULADO_TRAMITE: { texto: 'Vinculado a trámite', estilo: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
  COMUNICACION_EXTERNA: { texto: 'Comunicación externa', estilo: 'bg-teal-50 text-teal-800 border-teal-200' },
};

export default function BandejaDocumentalPanel({
  plantillas,
  onEditarDocumento,
  onCambiosExternos,
  categoriaInicial,
  modoSoloFirma = false,
}: BandejaDocumentalPanelProps) {
  const token = useAuthStore((s) => s.accessToken);
  const categoriasVisibles = modoSoloFirma ? CATEGORIAS_SOLO_FIRMA : CATEGORIAS;
  const [categoria, setCategoria] = useState<string>(
    categoriaInicial ?? (modoSoloFirma ? 'PENDIENTES_FIRMA' : 'ACTIVOS'),
  );
  const [categoriaDocumental, setCategoriaDocumental] = useState<string>('');
  const [busqueda, setBusqueda] = useState('');
  const [tipoCodigo, setTipoCodigo] = useState('');
  const [areaCodigo, setAreaCodigo] = useState('');
  const [expediente, setExpediente] = useState('');
  const [fechaDesde, setFechaDesde] = useState('');
  const [fechaHasta, setFechaHasta] = useState('');
  const [orden, setOrden] = useState('actualizado_desc');
  const [pagina, setPagina] = useState(1);

  const [documentos, setDocumentos] = useState<DocumentoBandejaItem[]>([]);
  const [contadores, setContadores] = useState<ContadoresBandeja>({
    activos: 0,
    todos: 0,
    recibidos: 0,
    enviados: 0,
    misBorradores: 0,
    pendientesRevision: 0,
    observados: 0,
    aprobados: 0,
    pendientesFirma: 0,
    enFirmaOtros: 0,
    firmasIncidencias: 0,
    emitidos: 0,
    anuladosDescartados: 0,
  });
  const [total, setTotal] = useState(0);
  const [totalPaginas, setTotalPaginas] = useState(0);
  const [cargando, setCargando] = useState(true);
  const [accesoDenegado, setAccesoDenegado] = useState(false);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState(false);

  // Modales inline / overlay (observar, anular, historial del documento, preparación firma y sesión SIGD Signer)
  const [docObservandoId, setDocObservandoId] = useState<string | null>(null);
  const [motivoObservacion, setMotivoObservacion] = useState('');
  const [docAnulando, setDocAnulando] = useState<DocumentoBandejaItem | null>(null);
  const [docEnviando, setDocEnviando] = useState<DocumentoBandejaItem | null>(null);
  const [motivoAnulacion, setMotivoAnulacion] = useState('');
  const [errorAnulacion, setErrorAnulacion] = useState('');
  const [historial, setHistorial] = useState<HistorialRespuesta | null>(null);
  const [historialAbierto, setHistorialAbierto] = useState(false);
  const [cargandoHistorial, setCargandoHistorial] = useState(false);
  const [errorHistorial, setErrorHistorial] = useState('');
  const [historialAccesoDenegado, setHistorialAccesoDenegado] = useState(false);
  const [historialDocResumen, setHistorialDocResumen] = useState<{ asunto?: string; tipoNombre?: string } | null>(null);
  const [pdfPrefirmaUrl, setPdfPrefirmaUrl] = useState<string | null>(null);
  const [pdfFirmadoVisor, setPdfFirmadoVisor] = useState<{
    url: string;
    nombreArchivo: string;
    sha256: string;
  } | null>(null);
  const [sesionFirma, setSesionFirma] = useState<{
    documentoId: string;
    sesionId: string;
    token: string;
    uriSigdSigner: string;
    urlDocumento: string;
    hashDocumento: string;
    numeroOficial: string;
    versionAprobada: number;
    expiraEn: string;
    firmanteNombre: string;
    estado: 'ACTIVA' | 'CANCELADA' | 'EXPIRADA' | 'PDF_FIRMADO_RECIBIDO' | 'RECHAZADA_SERVIDOR';
    sha256PdfFirmado?: string;
    detalleResultado?: string;
  } | null>(null);
  const [segundosSesion, setSegundosSesion] = useState<number>(0);

  const dispararProtocoloSigdSigner = (uri: string) => {
    if (!uri.startsWith('sigd-signer://sign?')) return;
    const iframe = document.createElement('iframe');
    iframe.style.display = 'none';
    iframe.setAttribute('aria-hidden', 'true');
    iframe.src = uri;
    document.body.appendChild(iframe);
    window.setTimeout(() => {
      iframe.remove();
    }, 2000);
  };

  useEffect(() => {
    if (!sesionFirma || sesionFirma.estado !== 'ACTIVA') return;
    const tick = () => {
      const rest = Math.max(0, Math.ceil((Date.parse(sesionFirma.expiraEn) - Date.now()) / 1000));
      setSegundosSesion(rest);
      if (rest === 0) {
        setSesionFirma((prev) => (prev && prev.estado === 'ACTIVA' ? { ...prev, estado: 'EXPIRADA' } : prev));
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);

    // Sondeo ligero cada 3s para reflejar automáticamente el resultado devuelto por SIGD Signer al servidor
    const pollId = window.setInterval(() => {
      void apiClient
        .get<{
          resultadoSesionC24?: {
            estadoSesion: 'PENDIENTE' | 'PDF_FIRMADO_RECIBIDO' | 'CANCELADA_POR_TITULAR' | 'RECHAZADA_SERVIDOR';
            sha256PdfFirmado?: string;
            detalle?: string;
          } | null;
        }>(`/api/v1/firma/docucore/${sesionFirma.documentoId}/estado`, {
          params: { sesionId: sesionFirma.sesionId },
        })
        .then((resp) => {
          const r = resp.data.resultadoSesionC24;
          if (!r || r.estadoSesion === 'PENDIENTE') return;
          if (r.estadoSesion === 'PDF_FIRMADO_RECIBIDO') {
            setSesionFirma((prev) =>
              prev
                ? {
                    ...prev,
                    estado: 'PDF_FIRMADO_RECIBIDO',
                    sha256PdfFirmado: r.sha256PdfFirmado,
                    detalleResultado: r.detalle,
                  }
                : null,
            );
            setAviso(
              `PDF firmado con DNIe recibido y verificado criptográficamente en servidor (SHA-256: ${r.sha256PdfFirmado?.slice(0, 16) ?? 'ok'}...). Emisión oficial aún bloqueada hasta validación definitiva OCSP/CRL/TSA.`,
            );
            void cargarBandeja(pagina);
            onCambiosExternos?.();
            void abrirHistorial(sesionFirma.documentoId);
          } else if (r.estadoSesion === 'CANCELADA_POR_TITULAR') {
            setSesionFirma((prev) =>
              prev ? { ...prev, estado: 'CANCELADA', detalleResultado: r.detalle } : null,
            );
            setAviso(`Sesión ${sesionFirma.sesionId} cancelada por el titular en SIGD Signer sin consumir correlativo.`);
          } else if (r.estadoSesion === 'RECHAZADA_SERVIDOR') {
            setSesionFirma((prev) =>
              prev ? { ...prev, estado: 'RECHAZADA_SERVIDOR', detalleResultado: r.detalle } : null,
            );
            setError(r.detalle || 'El PDF firmado fue rechazado por la verificación del servidor.');
          }
        })
        .catch(() => {
          // ignorar fallos transitorios de red durante el sondeo
        });
    }, 3000);

    return () => {
      window.clearInterval(id);
      window.clearInterval(pollId);
    };
  }, [sesionFirma?.sesionId, sesionFirma?.estado]);

  const iniciarSesionFirmaRefirma = async (doc: DocumentoBandejaItem) => {
    setOcupado(true);
    setError('');
    setAviso('');
    try {
      const res = await apiClient.post<{
        sesionId: string;
        token: string;
        uriSigdSigner: string;
        urlDocumento: string;
        hashDocumento: string;
        numeroOficial: string;
        versionAprobada: number;
        expiraEn: string;
        firmante: { id: string; nombre: string };
      }>(`/api/v1/firma/docucore/${doc.documentoId}/iniciar`, {});
      setSesionFirma({
        documentoId: doc.documentoId,
        sesionId: res.data.sesionId,
        token: res.data.token,
        uriSigdSigner: res.data.uriSigdSigner,
        urlDocumento: res.data.urlDocumento,
        hashDocumento: res.data.hashDocumento,
        numeroOficial: res.data.numeroOficial,
        versionAprobada: res.data.versionAprobada,
        expiraEn: res.data.expiraEn,
        firmanteNombre: res.data.firmante.nombre,
        estado: 'ACTIVA',
      });
      // C2.4: Activación bajo demanda del componente propio mediante protocolo sigd-signer:// (sin refirma://)
      if (res.data.uriSigdSigner) {
        dispararProtocoloSigdSigner(res.data.uriSigdSigner);
      }
      setAviso('');
      await abrirHistorial(doc.documentoId);
    } catch (e: unknown) {
      const errResp = (e as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
      setError(
        errResp?.detail ||
          errResp?.message ||
          (e instanceof Error ? e.message : 'No se pudo iniciar la sesión de firma con SIGD Signer.'),
      );
    } finally {
      setOcupado(false);
    }
  };

  const cancelarSesionFirmaRefirma = async () => {
    if (!sesionFirma) return;
    setOcupado(true);
    setError('');
    try {
      await apiClient.post(`/api/v1/firma/docucore/${sesionFirma.documentoId}/cancelar-sesion`, {
        token: sesionFirma.token,
      });
      setSesionFirma({ ...sesionFirma, estado: 'CANCELADA' });
      setAviso(
        `Sesión ${sesionFirma.sesionId} cancelada e invalidada. El correlativo ${sesionFirma.numeroOficial} se conserva intacto sin consumir otro número.`,
      );
    } catch (e: unknown) {
      const errResp = (e as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
      setError(errResp?.detail || errResp?.message || 'No se pudo cancelar la sesión de firma.');
    } finally {
      setOcupado(false);
    }
  };

  const hayFiltrosActivos = Boolean(
    categoriaDocumental || busqueda.trim() || tipoCodigo || areaCodigo.trim() || expediente.trim() || fechaDesde || fechaHasta,
  );

  const cargarBandeja = async (paginaObjetivo = pagina) => {
    setCargando(true);
    setError('');
    setAccesoDenegado(false);
    try {
      const res = await apiClient.get<{
        documentos: DocumentoBandejaItem[];
        contadores: ContadoresBandeja;
        paginacion: { pagina: number; limite: number; total: number; totalPaginas: number };
      }>('/api/v1/docucore/bandeja', {
        params: {
          categoria,
          ...(categoriaDocumental ? { categoriaDocumental } : {}),
          ...(busqueda.trim() ? { busqueda: busqueda.trim() } : {}),
          ...(tipoCodigo ? { tipoCodigo } : {}),
          ...(areaCodigo.trim() ? { areaCodigo: areaCodigo.trim().toUpperCase() } : {}),
          ...(expediente.trim() ? { expediente: expediente.trim() } : {}),
          ...(fechaDesde ? { fechaDesde } : {}),
          ...(fechaHasta ? { fechaHasta } : {}),
          orden,
          pagina: paginaObjetivo,
          limite: 10,
        },
      });
      setDocumentos(res.data.documentos);
      setContadores(res.data.contadores);
      setTotal(res.data.paginacion.total);
      setTotalPaginas(res.data.paginacion.totalPaginas);
    } catch (e: unknown) {
      const status = (e as { response?: { status?: number } })?.response?.status;
      if (status === 403) {
        setAccesoDenegado(true);
      } else {
        setError(e instanceof Error ? e.message : 'Error de conexión al consultar la bandeja documental.');
      }
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    void cargarBandeja(pagina);
  }, [categoria, categoriaDocumental, tipoCodigo, orden, pagina]);

  const ejecutarAccion = async (fn: () => Promise<void>, mensajeExito: string) => {
    setOcupado(true);
    setError('');
    setAviso('');
    try {
      await fn();
      setAviso(mensajeExito);
      await cargarBandeja(pagina);
      onCambiosExternos?.();
    } catch (e: unknown) {
      const errResp = (e as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
      setError(errResp?.detail || errResp?.message || (e instanceof Error ? e.message : 'Operación rechazada.'));
    } finally {
      setOcupado(false);
    }
  };

  const abrirHistorial = async (docId: string, resumen?: { asunto?: string; tipoNombre?: string }) => {
    setHistorialAbierto(true);
    setCargandoHistorial(true);
    setErrorHistorial('');
    setHistorialAccesoDenegado(false);
    setHistorial(null);
    setHistorialDocResumen(resumen ?? null);
    try {
      const res = await apiClient.get<HistorialRespuesta>(`/api/v1/docucore/documentos/${docId}/historial`);
      setHistorial(res.data);
    } catch (e: unknown) {
      const errObj = e as { response?: { status?: number; data?: { detail?: string; message?: string } } };
      const status = errObj?.response?.status;
      if (status === 403) {
        setHistorialAccesoDenegado(true);
      } else {
        const msg =
          errObj?.response?.data?.detail ||
          errObj?.response?.data?.message ||
          (e instanceof Error ? e.message : 'No se pudo cargar el historial del documento.');
        setErrorHistorial(msg);
      }
    } finally {
      setCargandoHistorial(false);
    }
  };

  const abrirPdfFirmado = async (docId: string, numeroOficial?: string | null, descargar = false) => {
    setOcupado(true);
    setError('');
    try {
      const urlApi = `/api/v1/firma/docucore/${docId}/pdf-firmado${descargar ? '?descargar=1' : ''}`;
      const resp = await fetch(urlApi, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) {
        const body = await resp.json().catch(() => null);
        throw new Error(body?.detail || body?.message || `HTTP ${resp.status}`);
      }
      const buf = await resp.arrayBuffer();
      const blob = new Blob([buf], { type: 'application/pdf' });
      const blobUrl = URL.createObjectURL(blob);
      const sha = resp.headers.get('x-content-sha256') ?? '';
      const nombreArchivo = `${(numeroOficial || docId).replace(/[^A-Za-z0-9._-]/g, '_')}_firmado.pdf`;
      if (descargar) {
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = nombreArchivo;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 3000);
        setAviso(`PDF firmado descargado (${nombreArchivo}${sha ? ` · SHA-256: ${sha.slice(0, 16)}...` : ''}).`);
      } else {
        if (pdfFirmadoVisor?.url) URL.revokeObjectURL(pdfFirmadoVisor.url);
        setPdfFirmadoVisor({ url: blobUrl, nombreArchivo, sha256: sha });
        setAviso(`PDF firmado cargado (${nombreArchivo}${sha ? ` · SHA-256: ${sha.slice(0, 16)}...` : ''}).`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo obtener el PDF firmado.');
    } finally {
      setOcupado(false);
    }
  };

  const descargarPdfPrefirma = async (docId: string) => {
    setOcupado(true);
    setError('');
    try {
      const resp = await fetch(`/api/v1/docucore/documentos/${docId}/pdf-preparado-firma`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) {
        const body = await resp.json().catch(() => null);
        throw new Error(body?.detail || body?.message || `HTTP ${resp.status}`);
      }
      const buf = await resp.arrayBuffer();
      const blob = new Blob([buf], { type: 'application/pdf' });
      if (pdfPrefirmaUrl) URL.revokeObjectURL(pdfPrefirmaUrl);
      setPdfPrefirmaUrl(URL.createObjectURL(blob));
      setAviso(`PDF pre-firma cargado (SHA-256: ${resp.headers.get('x-content-sha256')?.slice(0, 16) ?? 'ok'}...).`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo descargar el PDF preparado para firma.');
    } finally {
      setOcupado(false);
    }
  };

  return (
    <section className="min-w-0 space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            {modoSoloFirma
              ? 'Documentos DocuCore para Firma Digital'
              : 'Bandeja Documental y Flujo de Revisión / Firma'}
          </h2>
          <p className="text-xs text-slate-600">
            {modoSoloFirma
              ? 'Pendientes de mi firma, documentos en firma de otros, firmados/emitidos y firmas con incidencias según su alcance institucional autorizado.'
              : 'Documentos activos por defecto, con filtros, paginación y archivo histórico de anulados según su alcance institucional autorizado.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void cargarBandeja(pagina)}
          className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
        >
          Actualizar bandeja
        </button>
      </div>

      {/* Categorías con contadores autorizados */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Categorías de bandeja documental">
        {categoriasVisibles.map((cat) => {
          const count = contadores[cat.campo] ?? 0;
          const activa = categoria === cat.clave;
          return (
            <button
              key={cat.clave}
              type="button"
              role="tab"
              aria-selected={activa}
              onClick={() => {
                setCategoria(cat.clave);
                setPagina(1);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                activa
                  ? 'bg-[#004D9E] text-white'
                  : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span>{cat.etiqueta}</span>
              <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${activa ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700'}`}>
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {(categoria === 'RECIBIDOS' || categoria === 'ENVIADOS') ? (
        <BandejaComunicacionesPanel
          modo={categoria}
          plantillas={plantillas}
          onActualizacion={() => {
            void cargarBandeja(1);
            onCambiosExternos?.();
          }}
        />
      ) : (
      <>
      {/* Barra de búsqueda y filtros backend */}
      <div className="grid min-w-0 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2 lg:grid-cols-6">
        <input
          type="text"
          aria-label="Buscar por asunto o correlativo"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          placeholder="Buscar asunto o correlativo..."
          className="min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs lg:col-span-2"
        />
        <select
          aria-label="Filtrar por tipo documental"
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
        <input
          type="text"
          aria-label="Filtrar por dependencia"
          value={areaCodigo}
          onChange={(e) => setAreaCodigo(e.target.value)}
          placeholder="Área (ej. SEC, DG)"
          className="min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
        />
        <input
          type="text"
          aria-label="Filtrar por expediente CUT"
          value={expediente}
          onChange={(e) => setExpediente(e.target.value)}
          placeholder="CUT expediente"
          className="min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
        />
        <select
          aria-label="Ordenar documentos"
          value={orden}
          onChange={(e) => {
            setOrden(e.target.value);
            setPagina(1);
          }}
          className="min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
        >
          <option value="actualizado_desc">Recientes primero</option>
          <option value="actualizado_asc">Antiguos primero</option>
          <option value="fecha_desc">Fecha doc. desc</option>
          <option value="asunto_asc">Asunto A–Z</option>
        </select>
        <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-6">
          <select
            aria-label="Filtrar por categoría documental"
            value={categoriaDocumental}
            onChange={(e) => {
              setCategoriaDocumental(e.target.value);
              setPagina(1);
            }}
            className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
          >
            <option value="">Todas las categorías documentales</option>
            <option value="COMUNICACION_INTERNA">Comunicación interna</option>
            <option value="VINCULADO_TRAMITE">Vinculados a trámites</option>
            <option value="COMUNICACION_EXTERNA">Comunicación externa</option>
          </select>
          <input
            type="date"
            aria-label="Fecha desde"
            value={fechaDesde}
            onChange={(e) => setFechaDesde(e.target.value)}
            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
          />
          <input
            type="date"
            aria-label="Fecha hasta"
            value={fechaHasta}
            onChange={(e) => setFechaHasta(e.target.value)}
            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
          />
          <button
            type="button"
            onClick={() => {
              setPagina(1);
              void cargarBandeja(1);
            }}
            className="rounded bg-[#006EC7] px-3 py-1 text-xs font-semibold text-white hover:bg-[#005294] cursor-pointer"
          >
            Aplicar filtros
          </button>
          {hayFiltrosActivos && (
            <button
              type="button"
              onClick={() => {
                setCategoriaDocumental('');
                setBusqueda('');
                setTipoCodigo('');
                setAreaCodigo('');
                setExpediente('');
                setFechaDesde('');
                setFechaHasta('');
                setPagina(1);
                window.setTimeout(() => void cargarBandeja(1), 0);
              }}
              className="text-xs font-semibold text-slate-600 underline cursor-pointer"
            >
              Limpiar filtros
            </button>
          )}
        </div>
      </div>

      {(categoria === 'RECIBIDOS' || categoria === 'ENVIADOS') && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
          Solo se muestran documentos <strong>formalmente entregados/emitidos</strong> (<code>EMITIDO</code> / <code>ENTREGADO</code>). Los borradores y documentos en revisión o pre-firma nunca se consideran enviados ni recibidos.
        </div>
      )}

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

      {/* Estados diferenciados: acceso denegado, cargando, vacía vs sin resultados */}
      {accesoDenegado ? (
        <div className="rounded-lg border border-rose-300 bg-rose-50 p-6 text-center text-sm text-rose-900">
          <strong>Acceso denegado (403):</strong> Su perfil no cuenta con facultades para consultar la bandeja documental.
        </div>
      ) : cargando ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-600">
          Cargando documentos desde el servidor...
        </div>
      ) : documentos.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-600">
          {hayFiltrosActivos
            ? 'La búsqueda y los filtros aplicados no devolvieron resultados.'
            : categoria === 'PENDIENTES_FIRMA'
              ? 'No tiene documentos pendientes de su firma en este momento.'
              : categoria === 'EN_FIRMA_OTROS'
                ? 'No hay documentos en proceso de firma esperando a otros funcionarios.'
                : 'Esta bandeja se encuentra vacía para su alcance autorizado.'}
        </div>
      ) : (
        <div className="space-y-3">
          {documentos.map((d) => (
            <article
              key={d.documentoId}
              className="min-w-0 rounded-lg border border-slate-200 bg-white p-3.5 text-xs shadow-2xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex flex-wrap items-center gap-1.5">
                  <span className="font-bold text-slate-900">{d.tipoNombre}</span>
                  <span className="text-slate-500">· {d.numeroOficial ?? 'SIN NUMERACIÓN OFICIAL'}</span>
                  <span className="text-slate-500">· Plantilla v{d.plantillaVersion}</span>
                  {(() => {
                    const cat =
                      d.categoriaDocumental ??
                      (d.expedienteId ? 'VINCULADO_TRAMITE' : d.tipoDestinatario === 'EXTERNO' ? 'COMUNICACION_EXTERNA' : 'COMUNICACION_INTERNA');
                    const cfg = ETIQUETA_CATEGORIA_DOC[cat];
                    return (
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${cfg.estilo}`}>
                        {cfg.texto}
                      </span>
                    );
                  })()}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(() => {
                    const firmasReq =
                      d.firmasRequeridas ??
                      ((d.firmasCompletadas ?? 0) + (d.firmantesPendientes ?? 0));
                    const firmasComp = d.firmasCompletadas ?? 0;
                    const esInactivo = ['ANULADO', 'SUSTITUIDO'].includes(d.estado);
                    const esFirmadoCompleto =
                      !esInactivo &&
                      (d.estado === 'FIRMADO' ||
                        d.estadoFirmaResumen === 'FIRMADO' ||
                        Boolean(d.firmaTecnicaCompletada));
                    const esFirmaParcial =
                      !esInactivo &&
                      !esFirmadoCompleto &&
                      (d.estadoFirmaResumen === 'FIRMA_PARCIAL' ||
                        (firmasComp > 0 && d.firmantesPendientes > 0));
                    const esPendienteFirma =
                      !esInactivo &&
                      !esFirmadoCompleto &&
                      !esFirmaParcial &&
                      (d.estado === 'RESERVADO_PARA_FIRMA' || d.firmantesPendientes > 0);
                    const etiquetaEstadoDoc =
                      d.estado === 'ANULADO'
                        ? 'Anulado'
                        : d.estado === 'SUSTITUIDO'
                          ? 'Sustituido'
                          : d.estado === 'EMITIDO'
                            ? 'Emitido'
                            : d.estado === 'ENTREGADO'
                              ? 'Enviado'
                              : d.estado === 'ARCHIVADO'
                                ? 'Archivado'
                                : esFirmadoCompleto
                                  ? 'Firmado'
                                  : esFirmaParcial
                                    ? 'Firma parcial'
                                    : esPendienteFirma
                                      ? 'Pendiente de firma'
                                      : d.estado === 'BORRADOR'
                                        ? 'Borrador'
                                        : d.estado === 'EN_REVISION'
                                          ? 'En revisión'
                                          : d.estado === 'OBSERVADO'
                                            ? 'Observado'
                                            : d.estado === 'APROBADO'
                                              ? 'Aprobado'
                                              : d.estado;
                    const turnoEtiqueta = d.siguienteFirmanteCargo || d.siguienteFirmanteNombre;
                    const bloqueaOficial =
                      d.emisionOficialBloqueada !== undefined
                        ? d.emisionOficialBloqueada
                        : d.estado !== 'EMITIDO';

                    return (
                      <>
                        <span className="rounded border border-slate-300 bg-slate-50 px-2 py-0.5 font-semibold text-slate-800">
                          {etiquetaEstadoDoc} · v{d.version}
                        </span>
                        {esFirmadoCompleto ? (
                          <>
                            <span className="rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-900">
                              Firmado: {firmasComp}/{Math.max(firmasReq, firmasComp, 1)}
                            </span>
                            {bloqueaOficial && d.estado !== 'EMITIDO' && (
                              <span className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                                Sin emisión oficial (uso académico)
                              </span>
                            )}
                          </>
                        ) : esFirmaParcial ? (
                          <>
                            <span className="rounded border border-indigo-300 bg-indigo-50 px-2 py-0.5 font-semibold text-indigo-900">
                              Firma parcial: {firmasComp}/{firmasReq}
                            </span>
                            {d.yaFirmeDocumento && (
                              <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-900">
                                Tu firma registrada
                              </span>
                            )}
                            {turnoEtiqueta && (
                              <span
                                className={`rounded border px-2 py-0.5 font-semibold ${
                                  d.accionesPermitidas.firmarConDnie || d.pendienteDeMiFirma
                                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                                    : 'border-slate-300 bg-slate-100 text-slate-700'
                                }`}
                              >
                                {d.accionesPermitidas.firmarConDnie || d.pendienteDeMiFirma
                                  ? `Tu turno: ${turnoEtiqueta}`
                                  : `Esperando a: ${turnoEtiqueta}`}
                              </span>
                            )}
                          </>
                        ) : (
                          d.firmantesPendientes > 0 &&
                          !esInactivo && (
                            <span
                              className={`rounded border px-2 py-0.5 font-semibold ${
                                d.accionesPermitidas.firmarConDnie || d.pendienteDeMiFirma
                                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                                  : 'border-slate-300 bg-slate-100 text-slate-700'
                              }`}
                            >
                              {d.accionesPermitidas.firmarConDnie || d.pendienteDeMiFirma
                                ? `Pendiente de mi firma${firmasReq > 0 ? `: 0/${firmasReq}` : ''}`
                                : `En espera de firma${firmasReq > 0 ? `: 0/${firmasReq}` : ''}`}
                              {turnoEtiqueta ? ` · Turno: ${turnoEtiqueta}` : ''}
                            </span>
                          )
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>

              <p className="mt-1 font-medium text-slate-800">{d.asunto}</p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Área: {d.areaEmisoraCodigo} · Redactor: {d.creadorNombre ?? d.emisorNombre} · Destinatario: {d.destinatario} · Fecha: {d.fechaDocumento}
                {d.cutReferencia ? ` · CUT: ${d.cutReferencia}` : ''}
              </p>

              {/* Acciones filtradas estrictamente por accionesPermitidas del servidor */}
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                {d.accionesPermitidas.editar && (
                  <button
                    type="button"
                    disabled={ocupado}
                    onClick={() => onEditarDocumento(d)}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                  >
                    {d.estado === 'OBSERVADO' ? 'Corregir observado' : 'Editar'}
                  </button>
                )}
                {d.accionesPermitidas.enviarRevision && (
                  <button
                    type="button"
                    disabled={ocupado}
                    onClick={() =>
                      void ejecutarAccion(async () => {
                        await apiClient.post(`/api/v1/docucore/documentos/${d.documentoId}/enviar-revision`, {});
                      }, 'Documento enviado a revisión institucional (EN_REVISION).')
                    }
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                  >
                    Enviar a revisión
                  </button>
                )}
                {d.accionesPermitidas.observar && (
                  <button
                    type="button"
                    disabled={ocupado}
                    onClick={() => {
                      setDocObservandoId(d.documentoId);
                      setMotivoObservacion('');
                    }}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                  >
                    Observar
                  </button>
                )}
                {d.accionesPermitidas.aprobar && (
                  <button
                    type="button"
                    disabled={ocupado}
                    onClick={() =>
                      void ejecutarAccion(async () => {
                        await apiClient.post(`/api/v1/docucore/documentos/${d.documentoId}/aprobar`, {
                          versionEsperada: d.version,
                          comentario: 'Aprobado mediante autoridad competente desde bandeja documental.',
                        });
                      }, `Documento aprobado (v${d.version}) y protegido contra modificaciones silenciosas.`)
                    }
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                  >
                    Aprobar
                  </button>
                )}
                {d.accionesPermitidas.prepararFirma && (
                  <button
                    type="button"
                    disabled={ocupado}
                    onClick={() =>
                      void ejecutarAccion(async () => {
                        const res = await apiClient.post(`/api/v1/docucore/documentos/${d.documentoId}/preparar-firma`, {
                          esModoDemoDnie: true,
                        });
                        setAviso(
                          `Documento preparado para firma digital con DNIe (formato académico sin validez oficial): ${res.data.numeroOficial} · SHA-256: ${String(res.data.sha256Pdf).slice(0, 16)}... · Firmantes pendientes: ${res.data.firmasPendientes}.`,
                        );
                        await abrirHistorial(d.documentoId);
                      }, 'Documento preparado para firma digital con DNIe (correlativo reservado y SHA-256).')
                    }
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                  >
                    Preparar para firma digital (DNIe)
                  </button>
                )}
                {Boolean(d.accionesPermitidas.firmarConDnie) && (
                  <button
                    type="button"
                    disabled={ocupado}
                    onClick={() => void iniciarSesionFirmaRefirma(d)}
                    className="rounded bg-[#004D9E] px-2.5 py-1 font-semibold text-white hover:bg-[#003B7A] disabled:opacity-50 cursor-pointer"
                  >
                    Firmar con DNIe
                  </button>
                )}
                {Boolean(d.accionesPermitidas.anularDocumento) && (
                  <button
                    type="button"
                    disabled={ocupado}
                    onClick={() => {
                      setDocAnulando(d);
                      setMotivoAnulacion('');
                      setErrorAnulacion('');
                    }}
                    className="rounded border border-red-300 bg-white px-2.5 py-1 font-semibold text-red-800 hover:bg-red-50 disabled:opacity-50 cursor-pointer"
                  >
                    Anular documento
                  </button>
                )}
                {Boolean(d.accionesPermitidas.verPdfFirmado || d.tienePdfFirmado) && (
                  <>
                    <button
                      type="button"
                      disabled={ocupado}
                      onClick={() => void abrirPdfFirmado(d.documentoId, d.numeroOficial, false)}
                      className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                    >
                      Ver PDF firmado
                    </button>
                    <button
                      type="button"
                      disabled={ocupado}
                      onClick={() => void abrirPdfFirmado(d.documentoId, d.numeroOficial, true)}
                      className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                    >
                      Descargar PDF firmado
                    </button>
                  </>
                )}
                {d.accionesPermitidas.descargarPdf && (
                  <button
                    type="button"
                    disabled={ocupado}
                    onClick={() => void descargarPdfPrefirma(d.documentoId)}
                    className="rounded border border-slate-300 bg-slate-50 px-2.5 py-1 font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                  >
                    Ver PDF pre-firma
                  </button>
                )}
                {d.fuente === 'sigd_doc.documento_institucional' &&
                  !['ANULADO', 'SUSTITUIDO'].includes(d.estado) &&
                  (d.estado === 'FIRMADO' ||
                    d.firmaTecnicaCompletada ||
                    ['REQUERIMIENTO_MATERIALES', 'SOLICITUD_INTERNA', 'DOCUMENTO_ENTREGA', 'PAPELETA_ENTREGA', 'PROVEIDO_DERIVACION', 'ACUSE_RECEPCION'].includes(
                      d.tipoCodigo,
                    )) && (
                    <button
                      type="button"
                      disabled={ocupado}
                      onClick={() => setDocEnviando(d)}
                      className="rounded bg-[#004D9E] px-2.5 py-1 font-semibold text-white hover:bg-[#003B7A] disabled:opacity-50 cursor-pointer"
                    >
                      Enviar documento
                    </button>
                  )}
                {d.accionesPermitidas.verHistorial && (
                  <button
                    type="button"
                    disabled={ocupado}
                    onClick={() => void abrirHistorial(d.documentoId, { asunto: d.asunto, tipoNombre: d.tipoNombre })}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Historial del documento
                  </button>
                )}
                {d.accionesPermitidas.descartarBorrador && (
                  <button
                    type="button"
                    disabled={ocupado}
                    onClick={() =>
                      void ejecutarAccion(async () => {
                        await apiClient.post(`/api/v1/docucore/documentos/borradores/${d.documentoId}/descartar`, {
                          motivo: `Borrador propio descartado desde bandeja (${d.tipoNombre})`,
                        });
                      }, 'Borrador propio descartado conservando trazabilidad WORM.')
                    }
                    className="rounded border border-red-300 bg-white px-2.5 py-1 font-semibold text-red-800 hover:bg-red-50 cursor-pointer"
                  >
                    Descartar borrador
                  </button>
                )}
              </div>

              {/* Formulario inline de observación obligatoria */}
              {docObservandoId === d.documentoId && (
                <div className="mt-3 space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3">
                  <label className="block font-semibold text-amber-950">
                    Motivo de observación (obligatorio, mínimo 10 caracteres):
                    <textarea
                      rows={2}
                      value={motivoObservacion}
                      onChange={(e) => setMotivoObservacion(e.target.value)}
                      placeholder="Indique con claridad qué aspecto técnico o normativo debe subsanar el redactor..."
                      className="mt-1 w-full rounded border border-amber-300 bg-white p-2 text-xs text-slate-900"
                    />
                  </label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={ocupado || motivoObservacion.trim().length < 10}
                      onClick={() =>
                        void ejecutarAccion(async () => {
                          await apiClient.post(`/api/v1/docucore/documentos/${d.documentoId}/observar`, {
                            motivo: motivoObservacion.trim(),
                          });
                          setDocObservandoId(null);
                          setMotivoObservacion('');
                        }, 'Observación registrada en bitácora WORM (estado OBSERVADO).')
                      }
                      className="rounded bg-amber-700 px-3 py-1 font-semibold text-white disabled:opacity-50 cursor-pointer"
                    >
                      Confirmar observación
                    </button>
                    <button
                      type="button"
                      onClick={() => setDocObservandoId(null)}
                      className="text-xs text-slate-700 underline cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
            </article>
          ))}

          {/* Paginación backend */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 text-xs text-slate-600">
            <span>
              Total: <strong>{total}</strong> documento(s) · Página <strong>{pagina}</strong> de <strong>{Math.max(1, totalPaginas)}</strong>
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
        </div>
      )}
      </>
      )}

      {/* Panel de Sesión de Firma Digital SIGD Signer / DNIe */}
      {sesionFirma && (
        <div
          role="region"
          aria-label="Sesión de firma digital SIGD Signer"
          className="space-y-2.5 rounded-lg border border-blue-300 bg-blue-50 p-4 text-xs text-blue-950"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold text-slate-900">
              Firma digital con DNIe ({sesionFirma.estado}) · {sesionFirma.numeroOficial} (v{sesionFirma.versionAprobada})
            </h3>
            {sesionFirma.estado === 'ACTIVA' && (
              <span className="rounded bg-white px-2 py-0.5 font-mono font-bold text-[#006EC7] border border-blue-200">
                Vigencia: {Math.floor(segundosSesion / 60)}:{String(segundosSesion % 60).padStart(2, '0')}
              </span>
            )}
          </div>
          <p>
            <strong>Funcionario responsable:</strong> {sesionFirma.firmanteNombre} ·{' '}
            <strong>Sesión:</strong> <code>{sesionFirma.sesionId.slice(0, 12)}...</code>
          </p>
          <p className="text-[11px] text-slate-700">
            {sesionFirma.estado === 'PDF_FIRMADO_RECIBIDO' ? (
              <>
                <strong>Documento firmado y validado criptográficamente.</strong>{' '}
                La validación definitiva de confianza del certificado permanece pendiente.
              </>
            ) : sesionFirma.estado === 'RECHAZADA_SERVIDOR' ? (
              <span className="text-rose-800">
                <strong>Firma rechazada:</strong> {sesionFirma.detalleResultado}
              </span>
            ) : (
              <>
                Inserte su DNIe en el lector y confirme la firma en <strong>SIGD Signer</strong>. El PIN se ingresa únicamente en Windows.
              </>
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {sesionFirma.estado === 'ACTIVA' && sesionFirma.uriSigdSigner && (
              <button
                type="button"
                onClick={() => dispararProtocoloSigdSigner(sesionFirma.uriSigdSigner)}
                className="rounded border border-slate-300 bg-white px-3 py-1 font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
              >
                Abrir SIGD Signer nuevamente
              </button>
            )}
            {sesionFirma.estado === 'ACTIVA' && (
              <button
                type="button"
                disabled={ocupado}
                onClick={() => void cancelarSesionFirmaRefirma()}
                className="rounded border border-red-300 bg-white px-3 py-1 font-semibold text-red-800 hover:bg-red-50 cursor-pointer"
              >
                Cancelar sesión de firma
              </button>
            )}
            {sesionFirma.estado === 'PDF_FIRMADO_RECIBIDO' && (
              <>
                <button
                  type="button"
                  disabled={ocupado}
                  onClick={() => void abrirPdfFirmado(sesionFirma.documentoId, sesionFirma.numeroOficial, false)}
                  className="rounded border border-slate-300 bg-white px-3 py-1 font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                >
                  Ver PDF firmado
                </button>
                <button
                  type="button"
                  disabled={ocupado}
                  onClick={() => void abrirPdfFirmado(sesionFirma.documentoId, sesionFirma.numeroOficial, true)}
                  className="rounded border border-slate-300 bg-white px-3 py-1 font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                >
                  Descargar PDF firmado
                </button>
              </>
            )}
            {(sesionFirma.estado === 'CANCELADA' ||
              sesionFirma.estado === 'EXPIRADA' ||
              sesionFirma.estado === 'RECHAZADA_SERVIDOR') && (
              <button
                type="button"
                disabled={ocupado}
                onClick={() => {
                  const docActual = documentos.find((x) => x.documentoId === sesionFirma.documentoId);
                  if (docActual) void iniciarSesionFirmaRefirma(docActual);
                }}
                className="rounded bg-[#004D9E] px-3 py-1 font-semibold text-white hover:bg-[#003B7A] cursor-pointer"
              >
                Reintentar nueva sesión
              </button>
            )}
            <button
              type="button"
              onClick={() => setSesionFirma(null)}
              className="text-slate-600 underline cursor-pointer"
            >
              Cerrar panel
            </button>
          </div>
        </div>
      )}

      {/* Modal visible de Historial del documento */}
      {historialAbierto && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Historial del documento"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="max-h-[85vh] w-full max-w-2xl space-y-3 overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 text-xs shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Historial del documento</h3>
                {historial ? (
                  <p className="mt-0.5 text-slate-600">
                    <strong>{historialDocResumen?.tipoNombre ?? historial.tipoCodigo}</strong> · Estado:{' '}
                    <span className="font-semibold text-slate-900">{historial.estado}</span> · Versión:{' '}
                    <span className="font-semibold text-slate-900">v{historial.versionActual}</span>
                    {historial.numeroOficial ? ` · Correlativo: ${historial.numeroOficial}` : ''}
                  </p>
                ) : historialDocResumen?.tipoNombre ? (
                  <p className="mt-0.5 text-slate-600">{historialDocResumen.tipoNombre}</p>
                ) : null}
                {historialDocResumen?.asunto && (
                  <p className="mt-0.5 text-[11px] text-slate-500">Asunto: {historialDocResumen.asunto}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setHistorialAbierto(false);
                  setHistorial(null);
                  setErrorHistorial('');
                  setHistorialAccesoDenegado(false);
                }}
                className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                Cerrar
              </button>
            </div>

            {cargandoHistorial ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-6 text-center text-slate-600">
                Cargando historial del documento...
              </div>
            ) : historialAccesoDenegado ? (
              <div role="alert" className="rounded-lg border border-rose-300 bg-rose-50 p-4 text-rose-900">
                <strong>Acceso denegado (403):</strong> Su perfil no cuenta con permisos para consultar el historial de este documento.
              </div>
            ) : errorHistorial ? (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-800">
                <strong>Error al consultar el historial:</strong> {errorHistorial}
              </div>
            ) : historial ? (
              <div className="space-y-3">
                {historial.aprobacionVigente && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-emerald-950">
                    <strong>Aprobación vigente (v{historial.aprobacionVigente.versionAprobada}):</strong>{' '}
                    {historial.aprobacionVigente.aprobadorNombre} ({historial.aprobacionVigente.aprobadorCargo}) ·{' '}
                    {formatearFechaHoraHistorial(historial.aprobacionVigente.aprobadoEn)}
                    {historial.aprobacionVigente.comentario ? ` · ${historial.aprobacionVigente.comentario}` : ''}
                  </div>
                )}

                {historial.preparacionFirma && !['ANULADO', 'SUSTITUIDO'].includes(historial.estado) && (
                  <div className="space-y-2 rounded-lg border border-slate-300 bg-slate-50 p-3 text-slate-900">
                    <p>
                      <strong>Correlativo reservado:</strong> <code>{historial.preparacionFirma.numeroOficial}</code> ·{' '}
                      <strong>SHA-256 PDF:</strong> <code>{historial.preparacionFirma.sha256Pdf.slice(0, 20)}...</code>
                    </p>
                    <p>
                      <strong>Validez:</strong>{' '}
                      {historial.preparacionFirma.emisionInstitucionalValida
                        ? 'Emisión oficial'
                        : 'PRUEBA TÉCNICA / PENDIENTE DE VALIDACIÓN DEFINITIVA'}
                    </p>
                    <div>
                      <strong>Firmantes obligatorios y orden ({historial.preparacionFirma.firmasPendientes} pendiente/s):</strong>
                      <ul className="mt-1 list-disc pl-5">
                        {historial.preparacionFirma.firmantes.map((f) => (
                          <li key={`${f.orden}-${f.usuarioId}`}>
                            Orden {f.orden}: <strong>{f.rolEsperado || f.cargo}</strong> ({f.areaCodigo}) ·{' '}
                            {f.obligatorio ? 'Obligatorio' : 'Opcional'} · Estado: <strong>{f.estadoFirma}</strong>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}

                {['ANULADO', 'SUSTITUIDO'].includes(historial.estado) && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-slate-700">
                    <strong>Registro histórico ({historial.estado}):</strong> Este documento conserva su trazabilidad íntegra y no mantiene obligaciones de firma pendientes.
                  </div>
                )}

                {historial.observaciones.length > 0 && (
                  <div className="space-y-1">
                    <strong className="text-amber-900">Observaciones registradas ({historial.observaciones.length}):</strong>
                    {historial.observaciones.map((obs) => (
                      <div key={obs.eventoId} className="rounded border border-amber-200 bg-amber-50 p-2 text-amber-950">
                        <strong>v{obs.versionObservada}</strong> · {formatearFechaHoraHistorial(obs.fecha)} ·{' '}
                        {obs.autorNombre} ({obs.autorCargo}): «{obs.motivo}»
                      </div>
                    ))}
                  </div>
                )}

                <div>
                  <strong className="text-slate-800">Eventos registrados ({historial.eventos.length}):</strong>
                  {historial.eventos.length === 0 ? (
                    <div className="mt-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-center text-slate-600">
                      Este documento no registra eventos todavía.
                    </div>
                  ) : (
                    <ol className="mt-2 max-h-64 space-y-1.5 overflow-y-auto">
                      {historial.eventos.map((ev) => {
                        const resumenDetalle = resumirDetalleHistorial(ev.detalle);
                        return (
                          <li key={ev.eventoId} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-bold text-slate-900">{ev.tipoEvento}</span>
                              <span className="text-[11px] text-slate-500">{formatearFechaHoraHistorial(ev.creadoEn)}</span>
                            </div>
                            <p className="mt-0.5 text-slate-700">
                              <strong>Responsable:</strong> {ev.actorNombre}
                              {ev.estadoAnterior && ev.estadoNuevo ? (
                                <span> · Cambio de estado: <strong>{ev.estadoAnterior} → {ev.estadoNuevo}</strong></span>
                              ) : ev.estadoNuevo ? (
                                <span> · Estado: <strong>{ev.estadoNuevo}</strong></span>
                              ) : null}
                            </p>
                            {resumenDetalle && (
                              <p className="mt-0.5 text-[11px] text-slate-600">{resumenDetalle}</p>
                            )}
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Modal de confirmación de anulación documental con motivo obligatorio */}
      {docAnulando && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar anulación de documento"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-lg space-y-3 rounded-xl border border-rose-200 bg-white p-5 text-xs shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-rose-900">Anular documento</h3>
                <p className="mt-0.5 text-slate-600">
                  <strong>{docAnulando.tipoNombre}</strong>
                  {docAnulando.numeroOficial ? ` · ${docAnulando.numeroOficial}` : ''} · {docAnulando.estado}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">Asunto: {docAnulando.asunto}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDocAnulando(null);
                  setMotivoAnulacion('');
                  setErrorAnulacion('');
                }}
                className="rounded border border-slate-300 bg-slate-50 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                Cerrar
              </button>
            </div>

            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950">
              <strong>Advertencia institucional:</strong> esta acción anulará el documento (pasará a la pestaña{' '}
              <strong>Anulados</strong> sin firmas pendientes), cancelará cualquier sesión de firma activa y conservará
              íntegro su historial WORM.{' '}
              <strong>
                {docAnulando.numeroOficial
                  ? `El correlativo reservado (${docAnulando.numeroOficial}) NO podrá reutilizarse.`
                  : 'Si el documento tuviera correlativo asignado, este NO podrá reutilizarse.'}
              </strong>{' '}
              Si solo desea interrumpir un intento de firma manteniendo el documento activo, utilice{' '}
              <em>Cancelar sesión de firma</em>.
            </div>

            {errorAnulacion && (
              <p role="alert" className="rounded border border-red-200 bg-red-50 p-2.5 font-medium text-red-800">
                {errorAnulacion}
              </p>
            )}

            <label className="block font-semibold text-slate-800">
              Motivo de anulación (obligatorio, mínimo 10 caracteres):
              <textarea
                rows={3}
                aria-label="Motivo de anulación"
                value={motivoAnulacion}
                onChange={(e) => {
                  setMotivoAnulacion(e.target.value);
                  if (errorAnulacion) setErrorAnulacion('');
                }}
                placeholder="Explique la causa formal de la anulación (ej. reemplazo por versión corregida compatible con firma PAdES)..."
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs font-normal text-slate-900"
              />
            </label>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={ocupado}
                onClick={() => {
                  setDocAnulando(null);
                  setMotivoAnulacion('');
                  setErrorAnulacion('');
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={ocupado || motivoAnulacion.trim().length < 10}
                onClick={async () => {
                  const motivo = motivoAnulacion.trim();
                  if (motivo.length < 10) {
                    setErrorAnulacion('Debe indicar un motivo de al menos 10 caracteres.');
                    return;
                  }
                  setOcupado(true);
                  setError('');
                  setErrorAnulacion('');
                  try {
                    await apiClient.post(`/api/v1/docucore/documentos/${docAnulando.documentoId}/anular`, { motivo });
                    const anuladoId = docAnulando.documentoId;
                    const numeroPreservado = docAnulando.numeroOficial;
                    if (sesionFirma?.documentoId === anuladoId) {
                      setSesionFirma((prev) =>
                        prev
                          ? {
                              ...prev,
                              estado: 'RECHAZADA_SERVIDOR',
                              detalleResultado: 'Documento anulado; sesión de firma invalidada.',
                            }
                          : null,
                      );
                    }
                    setDocAnulando(null);
                    setMotivoAnulacion('');
                    setAviso(
                      `Documento anulado y trasladado a Anulados sin firmas pendientes${numeroPreservado ? ` (correlativo ${numeroPreservado} preservado en WORM y no reutilizable)` : ''}.`,
                    );
                    await cargarBandeja(pagina);
                    if (historialAbierto && historial?.documentoId === anuladoId) {
                      await abrirHistorial(anuladoId, historialDocResumen ?? undefined);
                    }
                    onCambiosExternos?.();
                  } catch (e: unknown) {
                    const errResp = (e as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
                    setErrorAnulacion(
                      errResp?.detail || errResp?.message || (e instanceof Error ? e.message : 'No se pudo anular el documento.'),
                    );
                  } finally {
                    setOcupado(false);
                  }
                }}
                className="rounded-lg border border-red-300 bg-white px-3.5 py-1.5 font-semibold text-red-800 hover:bg-red-50 disabled:opacity-50 cursor-pointer"
              >
                Confirmar anulación
              </button>
            </div>
          </div>
        </div>
      )}

      {pdfFirmadoVisor && (
        <div className="space-y-2 rounded-lg border border-emerald-300 bg-emerald-50/50 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <strong className="text-emerald-950">
              PDF Firmado Digitalmente (PAdES-B-B · {pdfFirmadoVisor.nombreArchivo}
              {pdfFirmadoVisor.sha256 ? ` · SHA-256: ${pdfFirmadoVisor.sha256.slice(0, 16)}...` : ''})
            </strong>
            <div className="flex items-center gap-3">
              <a
                href={pdfFirmadoVisor.url}
                download={pdfFirmadoVisor.nombreArchivo}
                className="font-semibold text-emerald-800 underline"
              >
                Descargar PDF firmado
              </a>
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(pdfFirmadoVisor.url);
                  setPdfFirmadoVisor(null);
                }}
                className="text-slate-600 underline cursor-pointer"
              >
                Cerrar visor
              </button>
            </div>
          </div>
          <iframe
            title="PDF firmado digitalmente"
            src={pdfFirmadoVisor.url}
            className="h-[460px] w-full rounded border border-emerald-300 bg-white"
          />
        </div>
      )}

      {pdfPrefirmaUrl && (
        <div className="space-y-2 rounded-lg border border-slate-300 bg-slate-50 p-3">
          <div className="flex items-center justify-between text-xs">
            <strong className="text-slate-900">PDF Definitivo Pre-Firma (con correlativo incorporado)</strong>
            <button
              type="button"
              onClick={() => {
                URL.revokeObjectURL(pdfPrefirmaUrl);
                setPdfPrefirmaUrl(null);
              }}
              className="text-slate-600 underline cursor-pointer"
            >
              Cerrar visor
            </button>
          </div>
          <iframe
            title="PDF preparado para firma"
            src={pdfPrefirmaUrl}
            className="h-[460px] w-full rounded border border-slate-300 bg-white"
          />
        </div>
      )}
      {docEnviando && (
        <ModalEnvioComunicacion
          documento={{
            documentoId: docEnviando.documentoId,
            tipoCodigo: docEnviando.tipoCodigo,
            tipoNombre: docEnviando.tipoNombre,
            asunto: docEnviando.asunto,
            estado: docEnviando.estado,
            version: docEnviando.version,
            destinatarioAreaCodigo: docEnviando.destinatarioAreaCodigo,
            firmaTecnicaCompletada: docEnviando.firmaTecnicaCompletada,
            expedienteId: docEnviando.expedienteId,
            cutReferencia: docEnviando.cutReferencia,
          }}
          onCerrar={() => setDocEnviando(null)}
          onEnviado={() => {
            setAviso('Documento enviado correctamente. Los destinatarios figuran en estado «Pendiente de recepción».');
            void cargarBandeja(pagina);
            onCambiosExternos?.();
          }}
        />
      )}
    </section>
  );
}
