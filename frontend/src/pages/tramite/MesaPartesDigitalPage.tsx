import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { contarPaginasPdfArchivo } from '../../utils/foliacionPdf';
import {
  obtenerCatalogoProcedimientosTupa,
  obtenerCatalogoProgramasEstudio,
  obtenerRequisitosProcedimiento,
  type DtoRequisitosProcedimiento,
  type DtoRequisitoTupa,
  type EstadoHomologacionCatalogoTupa,
  type ReglaCondicionalRequisito,
} from '../../services/procedimientosTupa.service';
import {
  PROGRAMAS_ESTUDIO_OFICIALES,
  requiereProgramaEstudiosProcedimiento,
  type ProcedimientoTupa,
  type ProgramaEstudioOficialItem,
} from '../../types/procedimientoTupa';
import TupaDynamicFormModal, {
  type SolicitanteFormState,
} from '../../components/tramite/TupaDynamicFormModal';
import {
  normalizarParaBusqueda,
  resolverCategoriaProcedimiento,
} from '../../components/tramite/SelectorTupaCategorias';
import { obtenerDefinicionTupa } from '../../data/tupaFormulariosConfig';
import type { ModalidadAtencionTupa } from '../../types/tupaFormulario.types';
import { Button } from '../../components/ui/Button';
import { ProcessStepper } from '../../components/ui/ProcessStepper';
import { ContextualHelp } from '../../components/ui/ContextualHelp';
import {
  sanitizarNumeroDocumento,
  validarNumeroDocumento,
  obtenerTextoAyudaDocumento,
  obtenerPlaceholderDocumento,
} from '../../utils/documentValidation';
import { useAuthStore } from '../../stores/authStore';
import { generarFutDigitalPdf } from '../../utils/generarFutDigital';
import processingImg from '../../assets/sigd/processing-documents.webp';

interface ArchivoAdjuntoState {
  idRequisito?: string;
  esSolicitudPrincipal?: boolean;
  nombreArchivo: string;
  archivo: File;
  paginas: number;
  folioInicio: number;
  folioFin: number;
  base64: string;
}

interface ResultadoRadicacionPublica {
  expedienteId: string;
  cut: string;
  anioFiscal: number;
  fechaEnvioReal: string;
  fechaRadicacionLegal: string;
  diferidoPorCorte: boolean;
  totalFolios: number;
  modalidadEntrega?: 'CASILLA_CUENTA' | 'DIGITAL_EMAIL' | 'RECOJO_PRESENCIAL';
  correoVerificado?: boolean;
  trackingUrl: string;
  cargoDigital: {
    codigo: string;
    qrContenido: string;
    totalFolios: number;
  };
  ordenPago?: {
    ordenPagoId: string;
    codigoPago: string;
    monto: number;
    concepto: string;
    fechaVencimiento: string;
  };
  programaEstudiosId?: string | null;
  codigoPrograma?: string | null;
  nombrePrograma?: string | null;
  areaDestinoNombre?: string | null;
  areaResponsableNombre?: string | null;
  responsableTramite?: string | null;
  estadoHomologacionRequisitos?: EstadoHomologacionCatalogoTupa;
  advertenciasRequisitos?: string[];
  mensajeLegal: string;
}

function evaluarCondicionRequisitoTupa(
  regla: ReglaCondicionalRequisito | null | undefined,
  contexto: Record<string, unknown>,
): boolean {
  if (!regla || typeof regla !== 'object' || !regla.campo) return true;
  const valorReal = contexto[regla.campo];
  switch (regla.operador) {
    case 'EQ':
      return valorReal === regla.valor;
    case 'NEQ':
      return valorReal !== undefined && valorReal !== null && valorReal !== '' && valorReal !== regla.valor;
    case 'IN':
      return Array.isArray(regla.valor) && regla.valor.includes(valorReal);
    case 'EXISTS':
      return Boolean(valorReal !== undefined && valorReal !== null && valorReal !== '');
    case 'BOOLEAN':
      return Boolean(valorReal) === Boolean(regla.valor);
    default:
      return true;
  }
}

type CategoriaMesaPartesId =
  | 'PROCEDIMIENTO_APROBADO'
  | 'SERVICIO_ACADEMICO'
  | 'SERVICIO_COMERCIAL'
  | 'BIEN_PRODUCTIVO'
  | 'OTRO_NO_RADICABLE'
  | 'ACTUACION_INTERNA'
  | 'PROCEDIMIENTO_PENDIENTE';

type CategoriaFiltroMesaPartes = 'TODAS' | CategoriaMesaPartesId;

interface ConfigCategoriaMesaPartes {
  readonly id: CategoriaMesaPartesId;
  readonly etiqueta: string;
  readonly seccionTitulo: string;
  readonly badgeTexto: string;
  readonly badgeClase: string;
  readonly modalidadPorDefecto: ModalidadAtencionTupa;
}

const CATEGORIAS_MESA_PARTES: readonly ConfigCategoriaMesaPartes[] = [
  {
    id: 'PROCEDIMIENTO_APROBADO',
    etiqueta: 'Trámites Documentarios',
    seccionTitulo: 'Trámites Documentarios (con Expediente CUT y FUT)',
    badgeTexto: 'Trámite Documentario · CUT',
    badgeClase: 'bg-cyan-50 text-cyan-800 border-cyan-200',
    modalidadPorDefecto: 'TRAMITE_CUT',
  },
  {
    id: 'SERVICIO_ACADEMICO',
    etiqueta: 'Servicios Académicos',
    seccionTitulo: 'Servicios Académicos y Capacitación',
    badgeTexto: 'Servicio Académico',
    badgeClase: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    modalidadPorDefecto: 'SOLICITUD_ACADEMICA',
  },
  {
    id: 'SERVICIO_COMERCIAL',
    etiqueta: 'Alquileres y Servicios',
    seccionTitulo: 'Alquileres, Espacios y Servicios Institucionales',
    badgeTexto: 'Alquiler / Servicio',
    badgeClase: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    modalidadPorDefecto: 'SOLICITUD_COMERCIAL',
  },
  {
    id: 'BIEN_PRODUCTIVO',
    etiqueta: 'Venta de Productos',
    seccionTitulo: 'Venta de Productos Agropecuarios y Forestales',
    badgeTexto: 'Producto Institucional',
    badgeClase: 'bg-amber-50 text-amber-800 border-amber-200',
    modalidadPorDefecto: 'SOLICITUD_COMERCIAL',
  },
  {
    id: 'OTRO_NO_RADICABLE',
    etiqueta: 'Pagos Directos en Caja',
    seccionTitulo: 'Pagos Directos en Caja / Tesorería',
    badgeTexto: 'Pago Directo en Caja',
    badgeClase: 'bg-slate-100 text-slate-700 border-slate-300',
    modalidadPorDefecto: 'PRESENCIAL_DIRECTO',
  },
  {
    id: 'ACTUACION_INTERNA',
    etiqueta: 'Gestión Interna Académica',
    seccionTitulo: 'Gestión Interna Académica (Uso Exclusivo Personal)',
    badgeTexto: 'Gestión Interna Académica',
    badgeClase: 'bg-rose-50 text-rose-800 border-rose-200',
    modalidadPorDefecto: 'USO_INTERNO',
  },
  {
    id: 'PROCEDIMIENTO_PENDIENTE',
    etiqueta: 'En Homologación',
    seccionTitulo: 'Procedimientos en Homologación TUPA',
    badgeTexto: 'En Homologación',
    badgeClase: 'bg-amber-50 text-amber-800 border-amber-200',
    modalidadPorDefecto: 'NO_HABILITADO',
  },
];

const MAPA_CATEGORIAS_MESA_PARTES: ReadonlyMap<CategoriaMesaPartesId, ConfigCategoriaMesaPartes> =
  new Map(CATEGORIAS_MESA_PARTES.map((cfg) => [cfg.id, cfg]));

const MODALIDADES_VALIDAS: ReadonlySet<ModalidadAtencionTupa> = new Set([
  'TRAMITE_CUT',
  'SOLICITUD_ACADEMICA',
  'SOLICITUD_COMERCIAL',
  'PRESENCIAL_DIRECTO',
  'USO_INTERNO',
  'NO_HABILITADO',
]);

interface MetaProcedimientoMesaPartes {
  readonly categoria: CategoriaMesaPartesId;
  readonly configCat: ConfigCategoriaMesaPartes;
  readonly modalidadAtencion: ModalidadAtencionTupa;
  readonly esRadicableCut: boolean;
  readonly esSolicitudModal: boolean;
  readonly codigoModal: string;
  readonly canalAtencion: string;
  readonly motivoNoHabilitado: string;
  readonly unidadResponsableLabel: string;
}

function resolverMetaMesaPartes(proc: ProcedimientoTupa): MetaProcedimientoMesaPartes {
  const catResuelta = proc.categoria && MAPA_CATEGORIAS_MESA_PARTES.has(proc.categoria as CategoriaMesaPartesId)
    ? (proc.categoria as CategoriaMesaPartesId)
    : proc.generaExpediente === true
      ? 'PROCEDIMIENTO_APROBADO'
      : ((resolverCategoriaProcedimiento(proc) as CategoriaMesaPartesId) || 'PROCEDIMIENTO_APROBADO');

  const categoria: CategoriaMesaPartesId = MAPA_CATEGORIAS_MESA_PARTES.has(catResuelta)
    ? catResuelta
    : 'PROCEDIMIENTO_APROBADO';

  const configCat = MAPA_CATEGORIAS_MESA_PARTES.get(categoria) ?? CATEGORIAS_MESA_PARTES[0];
  const refFila = proc.fuente?.referenciaFila || '';
  const def =
    (refFila ? obtenerDefinicionTupa(refFila) : undefined) ??
    (proc.codigo ? obtenerDefinicionTupa(proc.codigo) : undefined);

  const codigoModal = def?.codigoRef || refFila || proc.codigo || '';

  let modalidadAtencion: ModalidadAtencionTupa;
  if (proc.modalidadAtencion && MODALIDADES_VALIDAS.has(proc.modalidadAtencion)) {
    modalidadAtencion = proc.modalidadAtencion;
  } else if (categoria === 'PROCEDIMIENTO_APROBADO' || proc.generaExpediente === true) {
    modalidadAtencion = 'TRAMITE_CUT';
  } else if (def?.modalidadAtencion) {
    modalidadAtencion = def.modalidadAtencion;
  } else {
    modalidadAtencion = configCat.modalidadPorDefecto;
  }

  const esRadicableCut = modalidadAtencion === 'TRAMITE_CUT';
  const esSolicitudModal =
    modalidadAtencion === 'SOLICITUD_ACADEMICA' || modalidadAtencion === 'SOLICITUD_COMERCIAL';

  const canalAtencion =
    proc.canalAtencion ||
    def?.canalAtencion ||
    (modalidadAtencion === 'PRESENCIAL_DIRECTO'
      ? 'Atención presencial en Tesorería / Caja institucional'
      : 'Uso interno institucional (Personal autorizado)');

  const motivoNoHabilitado =
    proc.motivoNoHabilitado ||
    def?.motivoNoHabilitado ||
    (modalidadAtencion === 'USO_INTERNO'
      ? 'Actuación académica interna reservada exclusivamente para personal autorizado del IESTP Suiza.'
      : 'Derecho o concepto de pago directo en caja; no requiere expediente ni solicitud digital previa.');

  const unidadResponsableLabel =
    proc.unidadResponsableNombre || def?.unidadResponsable || proc.unidadResponsableCodigo || '';

  return {
    categoria,
    configCat,
    modalidadAtencion,
    esRadicableCut,
    esSolicitudModal,
    codigoModal,
    canalAtencion,
    motivoNoHabilitado,
    unidadResponsableLabel,
  };
}

export default function MesaPartesDigitalPage() {
  const [searchParams] = useSearchParams();
  const paramProcedimiento =
    searchParams.get('procedimiento') ||
    searchParams.get('codigo') ||
    searchParams.get('tupa') ||
    searchParams.get('registroVersionId') ||
    searchParams.get('id') ||
    '';
  const usuario = useAuthStore((s) => s.usuario);
  const token = useAuthStore((s) => s.accessToken);
  const contextoActivo = useAuthStore((s) => s.contextoActivo);
  const cambiarContexto = useAuthStore((s) => s.cambiarContexto);
  const esContextoInstitucional = Boolean(
    token && (usuario?.contexto === 'INSTITUCIONAL' || contextoActivo === 'INSTITUCIONAL')
  );
  const [identidadBloqueada, setIdentidadBloqueada] = useState(false);

  const [paso, setPaso] = useState<number>(1);

  // 1. Datos del Solicitante
  const [tipoPersona, setTipoPersona] = useState<'NATURAL' | 'JURIDICA'>('NATURAL');
  const [tipoDocumento, setTipoDocumento] = useState<'DNI' | 'CE' | 'RUC'>('DNI');
  const [numeroDocumento, setNumeroDocumento] = useState('');
  const [errorDocumento, setErrorDocumento] = useState<string | null>(null);
  const [nombres, setNombres] = useState('');
  const [apellidoPaterno, setApellidoPaterno] = useState('');
  const [apellidoMaterno, setApellidoMaterno] = useState('');
  const [razonSocial, setRazonSocial] = useState('');
  const [representanteLegal, setRepresentanteLegal] = useState('');
  const [dniRepresentante, setDniRepresentante] = useState('');
  const [errorDniRepresentante, setErrorDniRepresentante] = useState<string | null>(null);
  const [correo, setCorreo] = useState('');
  const [celular, setCelular] = useState('');
  const [direccion, setDireccion] = useState('');
  const [programaEstudios, setProgramaEstudios] = useState('');
  const [errorProgramaEstudios, setErrorProgramaEstudios] = useState<string | null>(null);
  const [programasCatalogo, setProgramasCatalogo] = useState<readonly ProgramaEstudioOficialItem[]>(
    PROGRAMAS_ESTUDIO_OFICIALES,
  );

  // 1b. Modalidad de entrega de resultado final
  const [smtpDisponible, setSmtpDisponible] = useState<boolean | null>(null);
  const [modalidadEntrega, setModalidadEntrega] = useState<'CASILLA_CUENTA' | 'DIGITAL_EMAIL' | 'RECOJO_PRESENCIAL'>(
    token ? 'CASILLA_CUENTA' : 'RECOJO_PRESENCIAL',
  );
  const [verificacionId, setVerificacionId] = useState<string | null>(null);
  const [tokenVerificacionCorreo, setTokenVerificacionCorreo] = useState<string | null>(null);
  const [codigoOtpInput, setCodigoOtpInput] = useState('');
  const [correoVerificadoOk, setCorreoVerificadoOk] = useState(false);
  const [estadoVerifMsg, setEstadoVerifMsg] = useState<{ tipo: 'ok' | 'err'; texto: string } | null>(null);
  const [enviandoOtp, setEnviandoOtp] = useState(false);
  const [validandoOtp, setValidandoOtp] = useState(false);

  // 2. Procedimiento TUPA
  const [catalogoTupa, setCatalogoTupa] = useState<ProcedimientoTupa[]>([]);
  const [busquedaTupa, setBusquedaTupa] = useState('');
  const [categoriaFiltro, setCategoriaFiltro] = useState<CategoriaFiltroMesaPartes>('TODAS');
  const [procedimientoSeleccionado, setProcedimientoSeleccionado] = useState<ProcedimientoTupa | null>(null);
  const [procedimientoPendienteCambio, setProcedimientoPendienteCambio] = useState<ProcedimientoTupa | null>(null);
  const [cambiandoTramite, setCambiandoTramite] = useState(false);
  const [codigoModalDinamico, setCodigoModalDinamico] = useState<string | null>(null);
  const [ultimaSolicitudServicio, setUltimaSolicitudServicio] = useState<{
    codigoSolicitud: string;
    denominacion: string;
  } | null>(null);
  const [requisitosEstructurados, setRequisitosEstructurados] = useState<DtoRequisitosProcedimiento | null>(null);
  const [cargandoRequisitos, setCargandoRequisitos] = useState(false);
  const [errorRequisitos, setErrorRequisitos] = useState<string | null>(null);
  const [cargandoCatalogo, setCargandoCatalogo] = useState(false);
  const [errorCatalogo, setErrorCatalogo] = useState<string | null>(null);
  const catalogoAutoReintentadoRef = useRef(false);
  const [asunto, setAsunto] = useState('');

  // 3. Documentos y Foliación
  const [adjuntos, setAdjuntos] = useState<ArchivoAdjuntoState[]>([]);
  const [procesandoArchivo, setProcesandoArchivo] = useState(false);
  const [errorValidacionDocumentos, setErrorValidacionDocumentos] = useState<string | null>(null);

  const esRequisitoAdjuntoObligatorio = (req: DtoRequisitoTupa): boolean => {
    if (!req.esAnexoDigital || !req.obligatorio) return false;
    return (
      req.estadoHomologacion !== 'PENDIENTE_HOMOLOGACION' &&
      req.estadoHomologacion !== 'HISTORICO' &&
      req.estadoHomologacion !== 'ANULADO'
    );
  };

  // Clasificación de requisitos por tipología, condición y homologación real en TUPA
  const {
    requisitosDocumentales,
    requisitosDocumentalesObligatorios,
    requisitosFinancieros,
    requisitosInternos,
  } = useMemo(() => {
    if (!requisitosEstructurados?.requisitos) {
      return {
        requisitosDocumentales: [] as DtoRequisitoTupa[],
        requisitosDocumentalesObligatorios: [] as DtoRequisitoTupa[],
        requisitosFinancieros: [] as DtoRequisitoTupa[],
        requisitosInternos: [] as DtoRequisitoTupa[],
      };
    }

    const contextoCondicional = {
      tipoPersona,
      ...(programaEstudios.trim() ? { programaEstudios: programaEstudios.trim() } : {}),
    };
    const reqs = requisitosEstructurados.requisitos.filter(
      (r) => r.activo !== false && evaluarCondicionRequisitoTupa(r.reglaCondicional, contextoCondicional),
    );
    const documentales = reqs.filter(
      (r) =>
        r.esAnexoDigital === true &&
        r.tipoRequisito !== 'FINANCIERO' &&
        r.tipoRequisito !== 'INTERNO' &&
        r.tipoRequisito !== 'DATO_INTERNO' &&
        r.tipoRequisito !== 'GENERADO_INSTITUCION',
    );
    const obligatorios = documentales.filter(esRequisitoAdjuntoObligatorio);
    const financieros = reqs.filter((r) => r.tipoRequisito === 'FINANCIERO');
    const internos = reqs.filter(
      (r) =>
        !r.esAnexoDigital &&
        r.tipoRequisito !== 'FINANCIERO',
    );

    return {
      requisitosDocumentales: documentales,
      requisitosDocumentalesObligatorios: obligatorios,
      requisitosFinancieros: financieros,
      requisitosInternos: internos,
    };
  }, [requisitosEstructurados, tipoPersona, programaEstudios]);

  // 4. Envío y Resultados
  const [declaracionAceptada, setDeclaracionAceptada] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [errorEnvio, setErrorEnvio] = useState<string | null>(null);
  const [resultado, setResultado] = useState<ResultadoRadicacionPublica | null>(null);

  // Consultar disponibilidad real de modalidades de entrega (SMTP vs Recojo Presencial)
  useEffect(() => {
    const req = apiClient.get?.<{ smtpConfigurado: boolean }>('/api/v1/tramites/entrega/modalidades-disponibles');
    if (req && typeof req.then === 'function') {
      void req
        .then((res) => setSmtpDisponible(Boolean(res?.data?.smtpConfigurado)))
        .catch(() => setSmtpDisponible(false));
    }
  }, []);

  // Resetear verificación de correo si cambia correo o documento de identidad
  useEffect(() => {
    setCorreoVerificadoOk(false);
    setVerificacionId(null);
    setTokenVerificacionCorreo(null);
    setCodigoOtpInput('');
    setEstadoVerifMsg(null);
  }, [correo, numeroDocumento]);

  useEffect(() => {
    if (token && !esContextoInstitucional) {
      setModalidadEntrega((prev) => (prev === 'RECOJO_PRESENCIAL' ? 'CASILLA_CUENTA' : prev));
    } else if (!token && modalidadEntrega === 'CASILLA_CUENTA') {
      setModalidadEntrega('RECOJO_PRESENCIAL');
    }
  }, [token, esContextoInstitucional]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSolicitarOtpCorreo = async () => {
    setEstadoVerifMsg(null);
    const valDoc = validarNumeroDocumento(numeroDocumento, tipoDocumento);
    if (!valDoc.esValido) {
      setEstadoVerifMsg({ tipo: 'err', texto: 'Ingrese primero un documento de identidad válido.' });
      return;
    }
    if (!correo.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo.trim())) {
      setEstadoVerifMsg({ tipo: 'err', texto: 'Ingrese un correo electrónico válido.' });
      return;
    }
    setEnviandoOtp(true);
    try {
      const res = await apiClient.post<{
        verificacionId: string;
        smtpAceptado: boolean;
        estadoEnvio: string;
        mensaje: string;
      }>('/api/v1/tramites/contacto/correo/solicitar-codigo', {
        correo: correo.trim().toLowerCase(),
        documentoIdentidad: numeroDocumento.trim(),
      });
      if (res.data.smtpAceptado) {
        setVerificacionId(res.data.verificacionId);
        setEstadoVerifMsg({ tipo: 'ok', texto: res.data.mensaje });
      } else {
        setVerificacionId(null);
        setEstadoVerifMsg({ tipo: 'err', texto: res.data.mensaje });
      }
    } catch (err: any) {
      setEstadoVerifMsg({
        tipo: 'err',
        texto: err?.response?.data?.message || 'No se pudo enviar el código de verificación al correo.',
      });
    } finally {
      setEnviandoOtp(false);
    }
  };

  const handleConfirmarOtpCorreo = async () => {
    if (!verificacionId) return;
    setEstadoVerifMsg(null);
    if (!/^\d{6}$/.test(codigoOtpInput.trim())) {
      setEstadoVerifMsg({ tipo: 'err', texto: 'El código temporal debe tener exactamente 6 dígitos.' });
      return;
    }
    setValidandoOtp(true);
    try {
      const res = await apiClient.post<{
        verificado: boolean;
        verificacionId: string;
        tokenVerificacion: string;
      }>('/api/v1/tramites/contacto/correo/confirmar-codigo', {
        verificacionId,
        correo: correo.trim().toLowerCase(),
        documentoIdentidad: numeroDocumento.trim(),
        codigo: codigoOtpInput.trim(),
      });
      if (res.data.verificado && res.data.tokenVerificacion) {
        setTokenVerificacionCorreo(res.data.tokenVerificacion);
        setCorreoVerificadoOk(true);
        setEstadoVerifMsg({
          tipo: 'ok',
          texto: 'Correo verificado correctamente. Recibirás aquí tu FUT, avisos de avance y tu documento final.',
        });
      }
    } catch (err: any) {
      setEstadoVerifMsg({
        tipo: 'err',
        texto: err?.response?.data?.invalidParams?.[0]?.reason || err?.response?.data?.message || 'Código inválido o vencido.',
      });
    } finally {
      setValidandoOtp(false);
    }
  };

  // Inicializar y bloquear identidad del usuario si está autenticado
  useEffect(() => {
    if (!token) {
      setIdentidadBloqueada(false);
      return;
    }
    const controller = new AbortController();
    fetch('/api/v1/auth/me', {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error('No se pudo obtener el perfil autenticado.');
        return res.json() as Promise<{
          idPersona?: string;
          numeroDocumento?: string;
          tipoDocumento?: 'DNI' | 'CE' | 'RUC';
          nombres?: string;
          apellidos?: string;
          correo?: string;
          telefono?: string;
          direccion?: string;
        }>;
      })
      .then((perfil) => {
        if (controller.signal.aborted) return;
        if (perfil.numeroDocumento && perfil.tipoDocumento) {
          setTipoPersona(perfil.tipoDocumento === 'RUC' ? 'JURIDICA' : 'NATURAL');
          setTipoDocumento(perfil.tipoDocumento);
          setNumeroDocumento(perfil.numeroDocumento);
          if (perfil.nombres) setNombres(perfil.nombres);
          if (perfil.apellidos) {
            const partes = perfil.apellidos.trim().split(/\s+/);
            if (partes.length >= 2) {
              setApellidoPaterno(partes.slice(0, -1).join(' '));
              setApellidoMaterno(partes[partes.length - 1]);
            } else {
              setApellidoPaterno(perfil.apellidos);
            }
          }
          if (perfil.correo) setCorreo((prev) => prev || perfil.correo!);
          if (perfil.telefono) setCelular((prev) => prev || perfil.telefono!);
          if (perfil.direccion) setDireccion((prev) => prev || perfil.direccion!);
          setIdentidadBloqueada(true);
        }
      })
      .catch(() => {
        // Fallback defensivo a datos de sesión en authStore
        if (usuario && usuario.nombreCompleto) {
          const partes = usuario.nombreCompleto.trim().split(/\s+/);
          if (partes.length >= 3) {
            setNombres((prev) => prev || partes.slice(0, -2).join(' '));
            setApellidoPaterno((prev) => prev || partes[partes.length - 2]);
            setApellidoMaterno((prev) => prev || partes[partes.length - 1]);
          } else if (partes.length === 2) {
            setNombres((prev) => prev || partes[0]);
            setApellidoPaterno((prev) => prev || partes[1]);
          } else {
            setNombres((prev) => prev || usuario.nombreCompleto);
          }
          if (usuario.correo) setCorreo((prev) => prev || usuario.correo);
        }
      });
    return () => controller.abort();
  }, [token, usuario]);

  // Cargar catálogo de procedimientos y preseleccionar según parámetro de URL
  const cargarProcedimientos = useCallback(async () => {
    setCargandoCatalogo(true);
    setErrorCatalogo(null);
    try {
      const [datos, programas] = await Promise.all([
        obtenerCatalogoProcedimientosTupa(undefined, { completo72: true }),
        obtenerCatalogoProgramasEstudio(),
      ]);
      setCatalogoTupa(datos);
      if (datos.length > 0) {
        catalogoAutoReintentadoRef.current = false;
      }
      if (programas.length > 0) {
        setProgramasCatalogo(programas);
      }

      if (paramProcedimiento && datos.length > 0) {
        const match = datos.find(
          (p) =>
            p.codigo?.toLowerCase() === paramProcedimiento.toLowerCase() ||
            p.registroVersionId?.toLowerCase() === paramProcedimiento.toLowerCase() ||
            p.fuente?.referenciaFila?.toLowerCase() === paramProcedimiento.toLowerCase()
        );
        if (match) {
          void handleSeleccionarProcedimiento(match);
        }
      }
    } catch (err) {
      console.error('Error al cargar catálogo TUPA:', err);
      setErrorCatalogo(
        'No se pudo cargar el catálogo de trámites. Verifica que el servicio esté disponible e intenta nuevamente.',
      );
    } finally {
      setCargandoCatalogo(false);
    }
  }, [paramProcedimiento]);

  useEffect(() => {
    void cargarProcedimientos();
  }, [cargarProcedimientos]);

  // Si al entrar al Paso 2 el catálogo quedó vacío (ej. backend aún iniciando en arranque local), reintentar una vez
  useEffect(() => {
    if (
      paso === 2 &&
      catalogoTupa.length === 0 &&
      !cargandoCatalogo &&
      !catalogoAutoReintentadoRef.current
    ) {
      catalogoAutoReintentadoRef.current = true;
      void cargarProcedimientos();
    }
  }, [paso, catalogoTupa.length, cargandoCatalogo, cargarProcedimientos]);

  const metaProcedimientoSeleccionado = useMemo(
    () => (procedimientoSeleccionado ? resolverMetaMesaPartes(procedimientoSeleccionado) : null),
    [procedimientoSeleccionado],
  );

  const solicitanteParaModal = useMemo<SolicitanteFormState>(() => {
    const nombreArmado =
      tipoPersona === 'JURIDICA'
        ? razonSocial.trim()
        : [nombres.trim(), apellidoPaterno.trim(), apellidoMaterno.trim()]
            .filter(Boolean)
            .join(' ');
    return {
      tipoPersona,
      numeroDocumento: numeroDocumento.trim(),
      nombreCompleto: nombreArmado,
      correo: correo.trim(),
      celular: celular.trim(),
    };
  }, [tipoPersona, razonSocial, nombres, apellidoPaterno, apellidoMaterno, numeroDocumento, correo, celular]);

  const requiereProgramaEstudios = useMemo(
    () => requiereProgramaEstudiosProcedimiento(procedimientoSeleccionado),
    [procedimientoSeleccionado],
  );

  const nombreProgramaSeleccionado = useMemo(() => {
    const codigo = programaEstudios.trim();
    if (!codigo) return '';
    return programasCatalogo.find((p) => p.codigo === codigo)?.nombreOficial ?? codigo;
  }, [programaEstudios, programasCatalogo]);

  // Al seleccionar procedimiento, cargar sus requisitos estructurados y advertir si existen adjuntos previos
  const handleSeleccionarProcedimiento = async (proc: ProcedimientoTupa, confirmarLimpieza = false) => {
    const cambioProcedimiento =
      procedimientoSeleccionado !== null &&
      procedimientoSeleccionado.registroVersionId !== proc.registroVersionId;

    if (cambioProcedimiento && adjuntos.length > 0 && !confirmarLimpieza) {
      setProcedimientoPendienteCambio(proc);
      return;
    }

    const nuevoRequierePrograma = requiereProgramaEstudiosProcedimiento(proc);
    const metaProc = resolverMetaMesaPartes(proc);

    setProcedimientoPendienteCambio(null);
    setProcedimientoSeleccionado(proc);
    setCambiandoTramite(false);
    setUltimaSolicitudServicio(null);
    setRequisitosEstructurados(null);
    setAdjuntos([]);
    setErrorValidacionDocumentos(null);
    setErrorProgramaEstudios(null);
    setErrorRequisitos(null);
    if (!nuevoRequierePrograma || cambioProcedimiento) {
      setProgramaEstudios('');
    }
    setAsunto(`Solicitud de ${proc.denominacion}`);

    if (!metaProc.esRadicableCut) {
      setCargandoRequisitos(false);
      return;
    }

    const idParaBuscar = proc.registroVersionId || proc.codigo;
    if (idParaBuscar) {
      setCargandoRequisitos(true);
      try {
        const res = await obtenerRequisitosProcedimiento(idParaBuscar);
        if (res && Array.isArray(res.requisitos)) {
          setRequisitosEstructurados(res);
        }
      } catch (err) {
        console.warn('No se pudieron obtener requisitos estructurados del backend:', err);
        setErrorRequisitos('No se pudieron cargar los requisitos en línea. Se presentará el formulario estándar.');
      } finally {
        setCargandoRequisitos(false);
      }
    }
  };

  const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB por archivo individual
  const MAX_TOTAL_SIZE_BYTES = 35 * 1024 * 1024; // 35 MB total combinado para resguardar la expansión base64

  const limpiarTexto = (texto?: string | null): string => {
    if (!texto) return '';
    return texto
      .replace(/Actuaci\?n/gi, 'Actuación')
      .replace(/verificaci\?n/gi, 'verificación')
      .replace(/secretar\?a/gi, 'secretaría')
      .replace(/t\?cnica/gi, 'técnica')
      .replace(/Tesorer\?a/gi, 'Tesorería')
      .replace(/cat\?logo/gi, 'catálogo')
      .replace(/Condici\?n/gi, 'Condición')
      .replace(/instituci\?n/gi, 'institución')
      .replace(/\s+/g, ' ')
      .trim();
  };

  // Cargar archivo PDF y calcular páginas
  const handleAdjuntarArchivo = async (
    e: React.ChangeEvent<HTMLInputElement>,
    idRequisito?: string,
    nombreRequisito?: string,
    esSolicitudPrincipal?: boolean,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      alert('Solo se admiten documentos en formato PDF.');
      return;
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      alert('El archivo seleccionado supera el límite técnico institucional de 25 MB permitido por documento.');
      return;
    }

    const tamanoAcumulado = adjuntos
      .filter((a) => {
        if (esSolicitudPrincipal) return !a.esSolicitudPrincipal;
        if (idRequisito) return a.idRequisito !== idRequisito;
        return a.nombreArchivo !== file.name;
      })
      .reduce((acc, a) => acc + (a.archivo?.size || 0), 0);

    if (tamanoAcumulado + file.size > MAX_TOTAL_SIZE_BYTES) {
      alert('El conjunto de documentos supera el límite máximo acumulado de 35 MB permitido para la radicación digital.');
      return;
    }

    setProcesandoArchivo(true);
    setErrorValidacionDocumentos(null);
    try {
      const paginas = await contarPaginasPdfArchivo(file);

      // Convertir a base64
      const reader = new FileReader();
      reader.onload = () => {
        const res = reader.result as string;
        const base64 = res.includes(',') ? res.split(',')[1] : res;

        setAdjuntos((prev) => {
          // Reemplazar si ya existía para ese requisito o solicitud principal
          const sinActual = prev.filter((a) => {
            if (esSolicitudPrincipal) return !a.esSolicitudPrincipal;
            if (idRequisito) return a.idRequisito !== idRequisito;
            return a.nombreArchivo !== file.name;
          });

          const nuevo: ArchivoAdjuntoState = {
            idRequisito,
            esSolicitudPrincipal,
            nombreArchivo: nombreRequisito ? `${nombreRequisito} - ${file.name}` : file.name,
            archivo: file,
            paginas,
            folioInicio: 1,
            folioFin: paginas,
            base64,
          };

          // Ordenar: primero Solicitud Principal, luego requisitos documentales
          const todos = [...sinActual, nuevo];
          todos.sort((a, b) => {
            if (a.esSolicitudPrincipal && !b.esSolicitudPrincipal) return -1;
            if (!a.esSolicitudPrincipal && b.esSolicitudPrincipal) return 1;
            return 0;
          });

          let cursor = 0;
          return todos.map((item) => {
            const actual = {
              ...item,
              folioInicio: cursor + 1,
              folioFin: cursor + item.paginas,
            };
            cursor += item.paginas;
            return actual;
          });
        });
      };
      reader.readAsDataURL(file);
    } catch (err) {
      console.error('Error al procesar el archivo PDF:', err);
      alert('No se pudo procesar el archivo PDF. Verifique que no esté dañado o protegido con contraseña.');
    } finally {
      setProcesandoArchivo(false);
      e.target.value = '';
    }
  };

  const handleRemoverAdjunto = (index: number) => {
    setAdjuntos((prev) => {
      const filtrados = prev.filter((_, i) => i !== index);
      let cursor = 0;
      return filtrados.map((item) => {
        const itemActualizado = {
          ...item,
          folioInicio: cursor + 1,
          folioFin: cursor + item.paginas,
        };
        cursor += item.paginas;
        return itemActualizado;
      });
    });
    setErrorValidacionDocumentos(null);
  };

  const handleAvanzarAPaso4 = () => {
    setErrorValidacionDocumentos(null);

    // Validar únicamente requisitos documentales obligatorios reales del procedimiento TUPA
    const faltantes = requisitosDocumentalesObligatorios.filter(
      (r) => !adjuntos.some((a) => a.idRequisito === r.idRequisito),
    );

    if (faltantes.length > 0) {
      const nombres = faltantes.map((f) => `«${f.nombre}»`).join(', ');
      setErrorValidacionDocumentos(
        `Debe adjuntar los siguientes requisitos obligatorios antes de continuar: ${nombres}.`,
      );
      return;
    }

    setPaso(4);
  };

  const totalFolios = adjuntos.reduce((acc, curr) => acc + curr.paginas, 0);

  const handleAvanzarAPaso3 = () => {
    if (!procedimientoSeleccionado || !asunto.trim()) return;
    if (!resolverMetaMesaPartes(procedimientoSeleccionado).esRadicableCut) return;
    if (requiereProgramaEstudios && !programaEstudios.trim()) {
      setErrorProgramaEstudios(
        'Debe seleccionar su programa de estudios para continuar con este trámite académico.',
      );
      return;
    }
    setErrorProgramaEstudios(null);
    setPaso(3);
  };

  // Enviar radicación digital
  const handleRadicar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!procedimientoSeleccionado?.registroVersionId) {
      setErrorEnvio('Debe seleccionar un procedimiento TUPA vigente.');
      return;
    }
    if (requiereProgramaEstudios && !programaEstudios.trim()) {
      setErrorProgramaEstudios(
        'Debe seleccionar su programa de estudios para continuar con este trámite académico.',
      );
      setErrorEnvio('Debe seleccionar el programa de estudios requerido para este procedimiento.');
      return;
    }
    const faltantesEnvio = requisitosDocumentalesObligatorios.filter(
      (r) => !adjuntos.some((a) => a.idRequisito === r.idRequisito),
    );
    if (faltantesEnvio.length > 0) {
      setErrorEnvio(
        `Debe adjuntar los requisitos obligatorios del procedimiento: ${faltantesEnvio.map((f) => f.nombre).join(', ')}.`,
      );
      return;
    }
    if (!declaracionAceptada) {
      setErrorEnvio('Debe aceptar la declaración jurada de veracidad documentaria.');
      return;
    }
    if (esContextoInstitucional) {
      setErrorEnvio('Para radicar trámites como usuario autenticado debe cambiar a Contexto Personal.');
      return;
    }

    setEnviando(true);
    setErrorEnvio(null);

    const payload = {
      tipoPersona,
      tipoDocumento,
      numeroDocumento: numeroDocumento.trim(),
      nombres: tipoPersona === 'NATURAL' ? nombres.trim() : undefined,
      apellidoPaterno: tipoPersona === 'NATURAL' ? apellidoPaterno.trim() : undefined,
      apellidoMaterno: tipoPersona === 'NATURAL' ? apellidoMaterno.trim() : undefined,
      razonSocial: tipoPersona === 'JURIDICA' ? razonSocial.trim() : undefined,
      representanteLegal: tipoPersona === 'JURIDICA' ? representanteLegal.trim() : undefined,
      dniRepresentante: tipoPersona === 'JURIDICA' ? dniRepresentante.trim() : undefined,
      correo: correo.trim().toLowerCase(),
      celular: celular.trim(),
      direccion: direccion.trim() || undefined,
      asunto: asunto.trim(),
      registroVersionId: procedimientoSeleccionado.registroVersionId,
      ...(requiereProgramaEstudios && programaEstudios.trim()
        ? { programaEstudios: programaEstudios.trim() }
        : {}),
      modalidadEntrega,
      ...(modalidadEntrega === 'DIGITAL_EMAIL' && verificacionId && tokenVerificacionCorreo
        ? { verificacionCorreoId: verificacionId, tokenVerificacionCorreo }
        : {}),
      documentos: adjuntos.map((a) => ({
        idRequisito: a.idRequisito,
        nombreArchivo: a.nombreArchivo,
        mimeType: 'application/pdf',
        base64Content: a.base64,
        totalPaginas: a.paginas,
      })),
    };

    try {
      const res = await apiClient.post<ResultadoRadicacionPublica>(
        '/api/v1/tramites/mesa-partes-digital',
        payload
      );
      setResultado(res.data);
    } catch (err: any) {
      const resp = err?.response?.data;
      let mensaje = resp?.message || resp?.detail;
      if (resp?.invalidParams && Array.isArray(resp.invalidParams) && resp.invalidParams.length > 0) {
        const detalles = resp.invalidParams.map((p: any) => p.reason || p.message || p.name).join('. ');
        mensaje = detalles;
      }
      setErrorEnvio(mensaje || 'Ocurrió un error al procesar la radicación digital. Verifique los datos ingresados.');
    } finally {
      setEnviando(false);
    }
  };

  // Conteos por categoría TUPA y filtrado insensible a tildes/mayúsculas
  const conteoPorCategoria = useMemo(() => {
    const mapa = new Map<CategoriaMesaPartesId, number>();
    for (const proc of catalogoTupa) {
      const meta = resolverMetaMesaPartes(proc);
      mapa.set(meta.categoria, (mapa.get(meta.categoria) ?? 0) + 1);
    }
    return mapa;
  }, [catalogoTupa]);

  const procedimientosFiltrados = useMemo(() => {
    const term = normalizarParaBusqueda(busquedaTupa);
    return catalogoTupa.filter((p) => {
      const meta = resolverMetaMesaPartes(p);
      if (categoriaFiltro !== 'TODAS' && meta.categoria !== categoriaFiltro) {
        return false;
      }
      if (!term) return true;
      const ref = p.fuente?.referenciaFila || p.codigo || '';
      return (
        normalizarParaBusqueda(p.denominacion).includes(term) ||
        normalizarParaBusqueda(ref).includes(term) ||
        normalizarParaBusqueda(meta.configCat.etiqueta).includes(term) ||
        normalizarParaBusqueda(meta.unidadResponsableLabel).includes(term)
      );
    });
  }, [catalogoTupa, busquedaTupa, categoriaFiltro]);

  const gruposProcedimientos = useMemo(() => {
    const categoriasOrdenadas =
      categoriaFiltro === 'TODAS'
        ? CATEGORIAS_MESA_PARTES
        : CATEGORIAS_MESA_PARTES.filter((c) => c.id === categoriaFiltro);

    return categoriasOrdenadas
      .map((cat) => ({
        categoria: cat,
        items: procedimientosFiltrados.filter((p) => resolverMetaMesaPartes(p).categoria === cat.id),
      }))
      .filter((grupo) => grupo.items.length > 0);
  }, [procedimientosFiltrados, categoriaFiltro]);

  return (
    <main className="w-full bg-surface-page py-4 sm:py-6 px-4 sm:px-6 lg:px-8 text-slate-900">
      <div className="max-w-4xl mx-auto space-y-4">
        {/* Cabecera Oficial */}
        <section className="rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-5 shadow-2xs space-y-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              Mesa de Partes Digital
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">
              Presenta tus solicitudes y documentos al IESTP SUIZA de forma sencilla y segura.
            </p>
          </div>

          {/* Stepper Oficial */}
          {!resultado && (
            <div className="pt-1 border-t border-slate-100">
              <ProcessStepper
                steps={[
                  {
                    id: '1',
                    title: 'Tus datos',
                    description: 'Identificación',
                    status: paso === 1 ? 'current' : paso > 1 ? 'completed' : 'pending',
                  },
                  {
                    id: '2',
                    title: 'Tu trámite',
                    description: 'Procedimiento',
                    status: paso === 2 ? 'current' : paso > 2 ? 'completed' : 'pending',
                  },
                  {
                    id: '3',
                    title: 'Documentos',
                    description: 'Requisitos PDF',
                    status: paso === 3 ? 'current' : paso > 3 ? 'completed' : 'pending',
                  },
                  {
                    id: '4',
                    title: 'Confirmación',
                    description: 'Revisión final',
                    status: paso === 4 ? 'current' : 'pending',
                  },
                ]}
              />
            </div>
          )}
        </section>

        {/* Formulario o Resultado */}
        {resultado ? (
          <div className="rounded-3xl border border-emerald-200 bg-emerald-50/50 p-6 sm:p-8 space-y-6 shadow-sm">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-emerald-600 text-white flex items-center justify-center text-2xl font-black">
                ✓
              </div>
              <div>
                <h2 className="text-2xl font-bold text-emerald-950">
                  ¡Trámite Presentado Exitosamente!
                </h2>
                <p className="text-sm text-emerald-800">
                  Su expediente ha ingresado oficialmente a través de la Mesa de Partes Digital.
                </p>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-emerald-100 p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <span className="text-xs text-slate-400 font-semibold uppercase">Código Único de Trámite (CUT)</span>
                  <div className="text-2xl font-black text-cyan-900 tracking-wide font-mono">
                    {resultado.cut}
                  </div>
                  {resultado.cargoDigital?.codigo && (
                    <p className="mt-1 text-xs font-semibold text-slate-600">
                      Orden de Cargo: <span className="font-mono text-slate-900">{resultado.cargoDigital.codigo}</span>
                    </p>
                  )}
                </div>
                <div>
                  <span className="text-xs text-slate-400 font-semibold uppercase">Folios Registrados</span>
                  <div className="text-xl font-bold text-slate-800">
                    {resultado.totalFolios} páginas foliadas
                  </div>
                </div>
                <div>
                  <span className="text-xs text-slate-400 font-semibold uppercase">Fecha y Hora Legal</span>
                  <div className="text-sm font-semibold text-slate-700">
                    {new Date(resultado.fechaRadicacionLegal).toLocaleString('es-PE')}
                  </div>
                </div>
                <div>
                  <span className="text-xs text-slate-400 font-semibold uppercase">Notificación y Entrega Final</span>
                  <div className="text-sm font-semibold text-slate-700">
                    {resultado.modalidadEntrega === 'DIGITAL_EMAIL'
                      ? `Entrega digital por correo verificado (${correo})`
                      : resultado.modalidadEntrega === 'RECOJO_PRESENCIAL'
                        ? 'Recojo presencial mediante ticket en Mesa de Partes / Secretaría'
                        : correo.trim()
                          ? `Casilla Electrónica SIGD (${correo})`
                          : 'Casilla Electrónica SIGD'}
                  </div>
                </div>
                {(resultado.areaResponsableNombre || resultado.responsableTramite) && (
                  <div className="sm:col-span-2 rounded-xl border border-cyan-200 bg-cyan-50/50 p-3">
                    <span className="text-[11px] text-cyan-800 font-bold uppercase tracking-wide">
                      Unidad y responsable asignado a su trámite
                    </span>
                    <div className="text-sm font-bold text-slate-900 mt-0.5">
                      {[resultado.areaResponsableNombre, resultado.responsableTramite].filter(Boolean).join(' — ')}
                    </div>
                  </div>
                )}
              </div>

              {resultado.ordenPago && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-amber-900 uppercase">Orden de Pago Generada</span>
                    <span className="text-lg font-black text-amber-950 font-mono">{resultado.ordenPago.codigoPago}</span>
                  </div>
                  <p className="text-xs text-amber-800">
                    Concepto: <strong>{resultado.ordenPago.concepto}</strong> — Importe oficial: <strong>S/ {resultado.ordenPago.monto.toFixed(2)}</strong>.
                  </p>
                  <p className="text-xs text-amber-700">
                    Vence el {new Date(resultado.ordenPago.fechaVencimiento).toLocaleDateString('es-PE')}. La boleta se adjuntará una vez realizado el pago en Tesorería.
                  </p>
                </div>
              )}

              <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600 space-y-1">
                <p>{resultado.mensajeLegal}</p>
                {correo.trim() && (
                  <p className="text-emerald-800 font-medium">
                    Se remitieron a <strong>{correo.trim()}</strong> su FUT Digital, la Orden de Cargo oficial y los documentos PDF adjuntados.
                  </p>
                )}
              </div>
            </div>

            {token ? (
              <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-4 text-xs text-blue-900 flex flex-col sm:flex-row items-center justify-between gap-3">
                <div>
                  <p className="font-bold text-blue-950">✓ Expediente vinculado a su cuenta ciudadana</p>
                  <p className="text-[11px] text-blue-800">
                    Puede revisar las actuaciones y notificaciones en tiempo real desde sus bandejas oficiales.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Link
                    to="/mis-expedientes"
                    className="px-3.5 py-2 rounded-lg bg-blue-700 text-white font-bold text-xs hover:bg-blue-800 transition"
                  >
                    Mis Expedientes
                  </Link>
                  <Link
                    to="/casilla"
                    className="px-3.5 py-2 rounded-lg border border-blue-300 bg-white text-blue-800 font-bold text-xs hover:bg-blue-50 transition"
                  >
                    Casilla Electrónica
                  </Link>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700 flex flex-col sm:flex-row items-center justify-between gap-3">
                <p>
                  ¿Desea hacer seguimiento centralizado y recibir notificaciones oficiales en línea?
                </p>
                <Link
                  to="/registro"
                  className="px-3.5 py-2 rounded-lg bg-cyan-700 text-white font-bold text-xs hover:bg-cyan-800 transition shrink-0"
                >
                  Crear mi cuenta ciudadana
                </Link>
              </div>
            )}

            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
              <Link
                to={`/consulta/${encodeURIComponent(resultado.cut)}?documento=${encodeURIComponent(numeroDocumento)}`}
                className="w-full sm:w-auto text-center px-6 py-3 rounded-xl bg-cyan-800 text-white font-semibold text-sm hover:bg-cyan-900 transition shadow-sm"
              >
                Ir al Seguimiento en Línea
              </Link>
              {token && (
                <Link
                  to="/mis-expedientes"
                  className="w-full sm:w-auto text-center px-6 py-3 rounded-xl bg-blue-700 text-white font-semibold text-sm hover:bg-blue-800 transition shadow-sm"
                >
                  Ver en Mis Expedientes
                </Link>
              )}
              <button
                type="button"
                onClick={async () => {
                  const nombreCompleto =
                    tipoPersona === 'NATURAL'
                      ? `${nombres} ${apellidoPaterno} ${apellidoMaterno}`.trim()
                      : razonSocial.trim();
                  const { base64Content } = await generarFutDigitalPdf({
                    modoCanal: 'VIRTUAL',
                    tipoPersona,
                    tipoDocumento,
                    numeroDocumento: numeroDocumento.trim(),
                    nombreCompleto: nombreCompleto || numeroDocumento.trim(),
                    ...(tipoPersona === 'NATURAL'
                      ? {
                          nombres: nombres.trim() || undefined,
                          apellidoPaterno: apellidoPaterno.trim() || undefined,
                          apellidoMaterno: apellidoMaterno.trim() || undefined,
                        }
                      : {
                          razonSocial: razonSocial.trim() || undefined,
                          representanteLegal: representanteLegal.trim() || undefined,
                          dniRepresentante: dniRepresentante.trim() || undefined,
                        }),
                    correo: correo.trim() || 'No registrado',
                    celular: celular.trim() || 'No registrado',
                    direccion: direccion.trim() || 'No especificada',
                    procedimientoDenominacion: procedimientoSeleccionado?.denominacion || asunto.trim(),
                    codigoProcedimiento:
                      procedimientoSeleccionado?.fuente?.referenciaFila ||
                      procedimientoSeleccionado?.codigo ||
                      undefined,
                    asunto: asunto.trim(),
                    cantidadAnexosDocumentales: adjuntos.length,
                    anexos: adjuntos.map((a) => ({
                      descripcion: a.nombreArchivo,
                      folios: a.paginas,
                      folioInicio: a.folioInicio,
                      folioFin: a.folioFin,
                    })),
                    cut: resultado.cut,
                    codigoOrdenCargo: resultado.cargoDigital?.codigo,
                    unidadReceptora: 'Mesa de Partes y Trámite Documentario — IESTP Suiza',
                    modalidadEntrega:
                      resultado.modalidadEntrega === 'DIGITAL_EMAIL'
                        ? `Correo verificado (${correo})`
                        : resultado.modalidadEntrega === 'RECOJO_PRESENCIAL'
                          ? 'Recojo presencial en ventanilla'
                          : 'Casilla Electrónica SIGD',
                    programaEstudios:
                      resultado.nombrePrograma || nombreProgramaSeleccionado || programaEstudios.trim() || undefined,
                    autorizoNotificacionElectronica: true,
                    fechaRecepcionIso: resultado.fechaRadicacionLegal || resultado.fechaEnvioReal,
                    estadoPago: resultado.ordenPago ? 'PENDIENTE' : 'GRATUITO',
                    montoPago: resultado.ordenPago?.monto ?? null,
                    areaResponsable: resultado.areaResponsableNombre ?? undefined,
                  });
                  const bin = atob(base64Content);
                  const bytes = new Uint8Array(bin.length);
                  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
                  const link = document.createElement('a');
                  link.href = url;
                  link.download = `FUT_CARGO_${resultado.cut}.pdf`;
                  link.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}
                className="w-full sm:w-auto text-center px-5 py-3 rounded-xl border border-emerald-400 bg-white text-emerald-800 font-semibold text-sm hover:bg-emerald-50 transition"
              >
                Descargar FUT con Sello de Cargo (PDF)
              </button>
              <button
                type="button"
                onClick={() => {
                  setResultado(null);
                  setPaso(1);
                  setAdjuntos([]);
                  setProcedimientoSeleccionado(null);
                  if (!identidadBloqueada) setNumeroDocumento('');
                }}
                className="w-full sm:w-auto text-center px-5 py-3 rounded-xl border border-slate-300 bg-white text-slate-700 font-semibold text-sm hover:bg-slate-50 transition"
              >
                Presentar Otra Solicitud
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleRadicar} className="space-y-4">
            {errorEnvio && (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
                <strong>Error al procesar:</strong> {errorEnvio}
              </div>
            )}

            {/* PASO 1: Tus datos personales / Datos de la entidad */}
            {paso === 1 && (
              <div className="rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-6 space-y-4 shadow-2xs">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 tracking-tight">
                    {identidadBloqueada
                      ? 'Verifica tus datos'
                      : tipoPersona === 'NATURAL'
                      ? 'Tus datos personales'
                      : 'Datos de la entidad o empresa'}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {identidadBloqueada
                      ? 'Sus datos oficiales han sido precargados desde su sesión verificada.'
                      : 'Comienza indicando quién presenta la solicitud.'}
                  </p>
                </div>

                {esContextoInstitucional && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-2xs">
                    <div className="flex items-start gap-2.5">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-600 text-white font-bold text-xs mt-0.5">!</span>
                      <div>
                        <strong className="font-bold text-amber-950">Sesión activa en Contexto Institucional ({usuario?.rol})</strong>
                        <p className="text-[11px] text-amber-800 mt-0.5">
                          Para radicar trámites personales como administrado y darles seguimiento en Mis Expedientes, debe operar en <strong>Contexto Personal</strong>.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await cambiarContexto('PERSONAL');
                        } catch (e) {
                          console.error('Error al cambiar a contexto personal:', e);
                        }
                      }}
                      className="shrink-0 px-3 py-1.5 rounded-lg bg-amber-700 text-white font-bold hover:bg-amber-800 transition cursor-pointer text-xs"
                    >
                      Cambiar a Contexto Personal
                    </button>
                  </div>
                )}

                {identidadBloqueada && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-3 text-xs text-emerald-900 flex items-center gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white font-bold text-xs">✓</span>
                    <div>
                      <strong className="font-bold text-emerald-950">Identidad oficial verificada de su sesión activa</strong>
                      <p className="text-[11px] text-emerald-800">
                        Sus datos de identidad ({tipoDocumento}: {numeroDocumento}) han sido precargados conforme a su cuenta verificada. El expediente será vinculado automáticamente a su perfil para seguimiento inmediato.
                      </p>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <div className="flex items-center mb-1">
                      <label className="block text-xs font-semibold text-slate-700">Tipo de solicitante *</label>
                      <ContextualHelp
                        title="Tipo de solicitante"
                        content="Indique si realiza el trámite a título personal (persona natural) o en representación de una empresa, asociación o entidad pública (persona jurídica)."
                      />
                    </div>
                    <select
                      value={tipoPersona}
                      disabled={identidadBloqueada}
                      onChange={(e) => {
                        const val = e.target.value as 'NATURAL' | 'JURIDICA';
                        setTipoPersona(val);
                        setTipoDocumento(val === 'NATURAL' ? 'DNI' : 'RUC');
                        setNumeroDocumento('');
                        setErrorDocumento(null);
                      }}
                      className={`w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500 ${
                        identidadBloqueada ? 'bg-slate-50 cursor-not-allowed text-slate-700' : ''
                      }`}
                    >
                      <option value="NATURAL">Persona natural</option>
                      <option value="JURIDICA">Empresa o entidad (Persona jurídica)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Tipo de Documento *</label>
                    <select
                      value={tipoDocumento}
                      disabled={identidadBloqueada}
                      onChange={(e) => {
                        const val = e.target.value as any;
                        setTipoDocumento(val);
                        setNumeroDocumento('');
                        setErrorDocumento(null);
                      }}
                      className={`w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500 ${
                        identidadBloqueada ? 'bg-slate-50 cursor-not-allowed text-slate-700' : ''
                      }`}
                    >
                      {tipoPersona === 'NATURAL' ? (
                        <>
                          <option value="DNI">DNI</option>
                          <option value="CE">Carné de Extranjería (CE)</option>
                        </>
                      ) : (
                        <option value="RUC">RUC</option>
                      )}
                    </select>
                  </div>

                  <div className="sm:col-span-2">
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-slate-700">Número de Documento *</label>
                      <span className="text-[11px] text-slate-400 font-mono">
                        {numeroDocumento.length} / {tipoDocumento === 'RUC' ? '11 dígitos' : (tipoDocumento === 'CE' ? '8-12 car.' : '8 dígitos')}
                      </span>
                    </div>
                    <input
                      type="text"
                      inputMode={tipoDocumento === 'CE' ? 'text' : 'numeric'}
                      maxLength={tipoDocumento === 'RUC' ? 11 : (tipoDocumento === 'CE' ? 12 : 8)}
                      required
                      readOnly={identidadBloqueada}
                      value={numeroDocumento}
                      onChange={(e) => {
                        if (identidadBloqueada) return;
                        const sanitizado = sanitizarNumeroDocumento(e.target.value, tipoDocumento);
                        setNumeroDocumento(sanitizado);
                        if (errorDocumento) {
                          const res = validarNumeroDocumento(sanitizado, tipoDocumento);
                          if (res.esValido) setErrorDocumento(null);
                        }
                      }}
                      onBlur={() => {
                        if (numeroDocumento && !identidadBloqueada) {
                          const val = validarNumeroDocumento(numeroDocumento, tipoDocumento);
                          if (!val.esValido) setErrorDocumento(val.mensajeError || null);
                        }
                      }}
                      placeholder={obtenerPlaceholderDocumento(tipoDocumento)}
                      className={`w-full px-3 py-2 rounded-xl border text-sm focus:ring-2 focus:ring-cyan-500 font-mono transition ${
                        identidadBloqueada
                          ? 'border-slate-200 bg-slate-50 cursor-not-allowed text-slate-700'
                          : errorDocumento
                          ? 'border-rose-400 bg-rose-50/30 text-rose-900 focus:border-rose-500 focus:ring-rose-200'
                          : 'border-slate-200 bg-white'
                      }`}
                    />
                    {errorDocumento ? (
                      <p className="mt-1 text-xs font-medium text-rose-600 flex items-center gap-1">
                        <span>⚠</span> {errorDocumento}
                      </p>
                    ) : (
                      <p className="mt-1 text-[11px] text-slate-500">
                        {obtenerTextoAyudaDocumento(tipoDocumento)}
                      </p>
                    )}
                  </div>

                  {tipoPersona === 'NATURAL' ? (
                    <>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Nombres *</label>
                        <input
                          type="text"
                          required
                          readOnly={identidadBloqueada}
                          value={nombres}
                          onChange={(e) => {
                            if (!identidadBloqueada) setNombres(e.target.value);
                          }}
                          className={`w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500 ${
                            identidadBloqueada ? 'bg-slate-50 cursor-not-allowed text-slate-700' : ''
                          }`}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Apellido Paterno *</label>
                        <input
                          type="text"
                          required
                          readOnly={identidadBloqueada}
                          value={apellidoPaterno}
                          onChange={(e) => {
                            if (!identidadBloqueada) setApellidoPaterno(e.target.value);
                          }}
                          className={`w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500 ${
                            identidadBloqueada ? 'bg-slate-50 cursor-not-allowed text-slate-700' : ''
                          }`}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Apellido Materno *</label>
                        <input
                          type="text"
                          required
                          readOnly={identidadBloqueada}
                          value={apellidoMaterno}
                          onChange={(e) => {
                            if (!identidadBloqueada) setApellidoMaterno(e.target.value);
                          }}
                          className={`w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500 ${
                            identidadBloqueada ? 'bg-slate-50 cursor-not-allowed text-slate-700' : ''
                          }`}
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Razón Social *</label>
                        <input
                          type="text"
                          required
                          readOnly={identidadBloqueada}
                          value={razonSocial}
                          onChange={(e) => {
                            if (!identidadBloqueada) setRazonSocial(e.target.value);
                          }}
                          className={`w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500 ${
                            identidadBloqueada ? 'bg-slate-50 cursor-not-allowed text-slate-700' : ''
                          }`}
                        />
                      </div>
                      <div>
                        <div className="flex items-center mb-1">
                          <label className="block text-xs font-semibold text-slate-700">Representante legal *</label>
                          <ContextualHelp
                            title="Representante legal"
                            content="Nombre y apellidos de la persona acreditada con facultades de representación legal inscritas en SUNARP o poder formal ante la institución."
                          />
                        </div>
                        <input
                          type="text"
                          required
                          readOnly={identidadBloqueada}
                          value={representanteLegal}
                          onChange={(e) => {
                            if (!identidadBloqueada) setRepresentanteLegal(e.target.value);
                          }}
                          className={`w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500 ${
                            identidadBloqueada ? 'bg-slate-50 cursor-not-allowed text-slate-700' : ''
                          }`}
                        />
                      </div>
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-xs font-semibold text-slate-700">DNI del Representante *</label>
                          <span className="text-[11px] text-slate-400 font-mono">{dniRepresentante.length} / 8 dígitos</span>
                        </div>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={8}
                          required
                          readOnly={identidadBloqueada}
                          value={dniRepresentante}
                          onChange={(e) => {
                            if (identidadBloqueada) return;
                            const sanitizado = sanitizarNumeroDocumento(e.target.value, 'DNI');
                            setDniRepresentante(sanitizado);
                            if (errorDniRepresentante) {
                              const res = validarNumeroDocumento(sanitizado, 'DNI');
                              if (res.esValido) setErrorDniRepresentante(null);
                            }
                          }}
                          onBlur={() => {
                            if (dniRepresentante) {
                              const val = validarNumeroDocumento(dniRepresentante, 'DNI');
                              if (!val.esValido) setErrorDniRepresentante(val.mensajeError || null);
                            }
                          }}
                          placeholder="45872315"
                          className={`w-full px-3 py-2 rounded-xl border text-sm focus:ring-2 focus:ring-cyan-500 font-mono transition ${
                            errorDniRepresentante
                              ? 'border-rose-400 bg-rose-50/30 text-rose-900 focus:border-rose-500 focus:ring-rose-200'
                              : 'border-slate-200 bg-white'
                          }`}
                        />
                        {errorDniRepresentante ? (
                          <p className="mt-1 text-xs font-medium text-rose-600 flex items-center gap-1">
                            <span>⚠</span> {errorDniRepresentante}
                          </p>
                        ) : (
                          <p className="mt-1 text-[11px] text-slate-500">Ingresa los 8 dígitos del DNI</p>
                        )}
                      </div>
                    </>
                  )}

                  <div>
                    <div className="flex items-center mb-1">
                      <label className="block text-xs font-semibold text-slate-700">
                        Correo para avisos y constancias {modalidadEntrega === 'RECOJO_PRESENCIAL' ? '(opcional en recojo presencial)' : '*'}
                      </label>
                      <ContextualHelp
                        title="Notificaciones oficiales"
                        content="A esta casilla electrónica enviaremos el cargo digital de presentación, el código CUT y las comunicaciones oficiales emitidas por la institución."
                      />
                    </div>
                    <input
                      type="email"
                      required={modalidadEntrega !== 'RECOJO_PRESENCIAL'}
                      value={correo}
                      onChange={(e) => setCorreo(e.target.value)}
                      placeholder="ejemplo@correo.com"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500"
                    />
                    {modalidadEntrega === 'RECOJO_PRESENCIAL' && (
                      <p className="mt-1 text-[11px] text-slate-500">
                        Si no cuenta con correo electrónico, puede presentar su trámite igual y reclamar el resultado presencialmente con su DNI y CUT.
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Número de teléfono celular *</label>
                    <input
                      type="tel"
                      required
                      value={celular}
                      onChange={(e) => setCelular(e.target.value)}
                      placeholder="987654321"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Dirección o domicilio</label>
                    <input
                      type="text"
                      value={direccion}
                      onChange={(e) => setDireccion(e.target.value)}
                      placeholder="Av. Ucayali 123, Pucallpa"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500"
                    />
                  </div>

                  {/* Selector explícito de modalidad de notificación y entrega (Sin obligar a crear cuenta) */}
                  <div className="sm:col-span-2 rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                    <div>
                      <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                        Canal de notificación y entrega *
                      </span>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        Elige cómo recibirás tu FUT sellado, los avances del trámite y tu documento final.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {token && !esContextoInstitucional && (
                        <button
                          type="button"
                          onClick={() => setModalidadEntrega('CASILLA_CUENTA')}
                          className={`text-left rounded-xl border p-3 text-xs transition ${
                            modalidadEntrega === 'CASILLA_CUENTA'
                              ? 'border-cyan-700 bg-cyan-50 ring-1 ring-cyan-700'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <div className="font-bold text-slate-900">Casilla Electrónica SIGD</div>
                          <div className="text-[11px] text-slate-600 mt-0.5">
                            Recibe tu cargo, notificaciones y documento final directamente en tu cuenta SIGD.
                          </div>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setModalidadEntrega('DIGITAL_EMAIL')}
                        className={`text-left rounded-xl border p-3 text-xs transition ${
                          modalidadEntrega === 'DIGITAL_EMAIL'
                            ? 'border-cyan-700 bg-cyan-50 ring-1 ring-cyan-700'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="font-bold text-slate-900">Por correo electrónico</div>
                        <div className="text-[11px] text-slate-600 mt-0.5">
                          Recibirás tu FUT con sello de cargo, confirmación de pago, avances y el documento final en tu correo.
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setModalidadEntrega('RECOJO_PRESENCIAL')}
                        className={`text-left rounded-xl border p-3 text-xs transition ${
                          modalidadEntrega === 'RECOJO_PRESENCIAL'
                            ? 'border-cyan-700 bg-cyan-50 ring-1 ring-cyan-700'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="font-bold text-slate-900">Recojo presencial en ventanilla</div>
                        <div className="text-[11px] text-slate-600 mt-0.5">
                          Si prefieres recoger tu documento en el instituto presentando tu DNI y código de expediente (CUT).
                        </div>
                      </button>
                    </div>

                    {modalidadEntrega === 'DIGITAL_EMAIL' && (
                      <div className="rounded-xl border border-blue-200 bg-white p-3.5 space-y-2.5 text-xs">
                        {smtpDisponible === false && (
                          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                            El envío por correo no está disponible en este momento. Puedes elegir <strong>Recojo presencial en ventanilla</strong>.
                          </div>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-slate-800">
                            Confirma tu correo ({correo || 'ingresa tu correo arriba'})
                          </span>
                          {!correoVerificadoOk ? (
                            <button
                              type="button"
                              disabled={enviandoOtp}
                              onClick={() => void handleSolicitarOtpCorreo()}
                              className="rounded-lg bg-blue-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                            >
                              {enviandoOtp ? 'Enviando...' : 'Enviar código'}
                            </button>
                          ) : (
                            <span className="inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                              ✓ Correo verificado
                            </span>
                          )}
                        </div>

                        {verificacionId && !correoVerificadoOk && (
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              maxLength={6}
                              value={codigoOtpInput}
                              onChange={(e) => setCodigoOtpInput(e.target.value.replace(/\D/g, ''))}
                              placeholder="Código de 6 dígitos"
                              className="rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs w-44"
                            />
                            <button
                              type="button"
                              disabled={validandoOtp}
                              onClick={() => void handleConfirmarOtpCorreo()}
                              className="rounded-lg bg-emerald-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                            >
                              {validandoOtp ? 'Validando...' : 'Validar'}
                            </button>
                          </div>
                        )}

                        {estadoVerifMsg && (
                          <p
                            className={`text-[11px] font-medium ${
                              estadoVerifMsg.tipo === 'ok' ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {estadoVerifMsg.texto}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      const valDoc = validarNumeroDocumento(numeroDocumento, tipoDocumento);
                      if (!valDoc.esValido) {
                        setErrorDocumento(valDoc.mensajeError || 'Documento inválido.');
                        return;
                      }
                      if (tipoPersona === 'JURIDICA') {
                        const valDniRep = validarNumeroDocumento(dniRepresentante, 'DNI');
                        if (!valDniRep.esValido) {
                          setErrorDniRepresentante(valDniRep.mensajeError || 'DNI de representante inválido.');
                          return;
                        }
                      }
                      if ((modalidadEntrega !== 'RECOJO_PRESENCIAL' && !correo.trim()) || !celular.trim()) {
                        alert('Por favor complete los campos obligatorios de identificación y contacto.');
                        return;
                      }
                      if (correo.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo.trim())) {
                        alert('Ingrese un correo electrónico con formato válido o déjelo vacío para recojo presencial.');
                        return;
                      }
                      if (modalidadEntrega === 'DIGITAL_EMAIL' && !correoVerificadoOk) {
                        setEstadoVerifMsg({
                          tipo: 'err',
                          texto: 'Confirma tu correo con el código de 6 dígitos o selecciona Recojo presencial en ventanilla.',
                        });
                        return;
                      }
                      setErrorDocumento(null);
                      setErrorDniRepresentante(null);
                      setPaso(2);
                    }}
                    className="px-6 py-2.5 rounded-xl bg-cyan-800 text-white font-semibold text-sm hover:bg-cyan-900 transition"
                  >
                    Continuar: Elegir trámite →
                  </button>
                </div>
              </div>
            )}

            {/* PASO 2: Tu trámite */}
            {paso === 2 && (
              <div className="rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-6 space-y-4 shadow-2xs">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 tracking-tight">Tu trámite</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Selecciona el procedimiento en el catálogo institucional y describe el motivo de tu solicitud.
                  </p>
                </div>

                {!procedimientoSeleccionado || cambiandoTramite ? (
                  <div className="space-y-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Buscar en el catálogo de trámites</label>
                      <input
                        type="text"
                        value={busquedaTupa}
                        onChange={(e) => setBusquedaTupa(e.target.value)}
                        placeholder="Escriba el nombre del trámite (ej. certificado, constancia, rectificación, auditorio, miel)..."
                        className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500"
                      />
                    </div>

                    {/* Filtros por categoría oficial TUPA con conteo */}
                    {catalogoTupa.length > 0 && (
                      <div
                        role="group"
                        aria-label="Filtrar procedimientos por categoría"
                        className="flex flex-wrap items-center gap-1.5"
                      >
                        <button
                          type="button"
                          aria-pressed={categoriaFiltro === 'TODAS'}
                          onClick={() => setCategoriaFiltro('TODAS')}
                          className={`px-2.5 py-1 rounded-full text-xs font-semibold border transition cursor-pointer ${
                            categoriaFiltro === 'TODAS'
                              ? 'bg-cyan-800 text-white border-cyan-800'
                              : 'bg-white text-slate-700 border-slate-200 hover:border-cyan-300'
                          }`}
                        >
                          Todos ({catalogoTupa.length})
                        </button>
                        {CATEGORIAS_MESA_PARTES.map((cat) => {
                          const totalCat = conteoPorCategoria.get(cat.id) ?? 0;
                          if (totalCat === 0) return null;
                          const activo = categoriaFiltro === cat.id;
                          return (
                            <button
                              key={cat.id}
                              type="button"
                              aria-pressed={activo}
                              onClick={() => setCategoriaFiltro(cat.id)}
                              className={`px-2.5 py-1 rounded-full text-xs font-semibold border transition cursor-pointer ${
                                activo
                                  ? 'bg-cyan-800 text-white border-cyan-800'
                                  : 'bg-white text-slate-700 border-slate-200 hover:border-cyan-300'
                              }`}
                            >
                              {cat.etiqueta} ({totalCat})
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div className="max-h-80 overflow-y-auto space-y-3 border border-slate-100 rounded-2xl p-2.5 bg-slate-50/50">
                      {cargandoCatalogo ? (
                        <div className="p-4 text-center text-xs text-slate-400">Cargando catálogo de trámites...</div>
                      ) : errorCatalogo ? (
                        <div className="p-4 text-center space-y-2.5">
                          <p className="text-xs font-medium text-amber-800">{errorCatalogo}</p>
                          <button
                            type="button"
                            onClick={() => void cargarProcedimientos()}
                            className="px-3.5 py-1.5 rounded-lg bg-cyan-800 text-white text-xs font-semibold hover:bg-cyan-900 transition"
                          >
                            Reintentar carga
                          </button>
                        </div>
                      ) : catalogoTupa.length === 0 ? (
                        <div className="p-4 text-center space-y-2">
                          <p className="text-xs text-slate-500">No hay procedimientos TUPA cargados en este momento.</p>
                          <button
                            type="button"
                            onClick={() => void cargarProcedimientos()}
                            className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 transition"
                          >
                            Recargar catálogo
                          </button>
                        </div>
                      ) : procedimientosFiltrados.length === 0 ? (
                        <div className="p-4 text-center space-y-2">
                          <p className="text-xs text-slate-500">No se encontraron trámites coincidentes.</p>
                          {(busquedaTupa.trim() || categoriaFiltro !== 'TODAS') && (
                            <button
                              type="button"
                              onClick={() => {
                                setBusquedaTupa('');
                                setCategoriaFiltro('TODAS');
                              }}
                              className="px-3 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 transition cursor-pointer"
                            >
                              Limpiar filtros
                            </button>
                          )}
                        </div>
                      ) : (
                        gruposProcedimientos.map((grupo) => (
                          <div key={grupo.categoria.id} className="space-y-1.5">
                            <div className="sticky top-0 z-10 flex items-center justify-between px-2.5 py-1 rounded-lg bg-slate-100/95 backdrop-blur-xs border border-slate-200/80 text-[11px] font-bold text-slate-700">
                              <span>{grupo.categoria.seccionTitulo}</span>
                              <span className="font-mono text-slate-500">{grupo.items.length}</span>
                            </div>
                            <div className="space-y-1.5">
                              {grupo.items.map((proc) => {
                                const sel = procedimientoSeleccionado?.registroVersionId === proc.registroVersionId;
                                const meta = resolverMetaMesaPartes(proc);
                                const codigoVisible =
                                  proc.codigo && !proc.codigo.toLowerCase().includes('fila')
                                    ? proc.codigo
                                    : null;

                                return (
                                  <div
                                    key={proc.registroVersionId || proc.id}
                                    onClick={() => handleSeleccionarProcedimiento(proc)}
                                    className={`p-3 rounded-xl border cursor-pointer transition flex items-center justify-between gap-3 ${
                                      sel
                                        ? 'border-cyan-600 bg-cyan-50 text-cyan-950 font-bold'
                                        : 'border-white bg-white hover:border-cyan-200 text-slate-800'
                                    }`}
                                  >
                                    <div className="space-y-1 min-w-0">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span
                                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold border ${meta.configCat.badgeClase}`}
                                        >
                                          {meta.configCat.badgeTexto}
                                        </span>
                                        {codigoVisible && (
                                          <span className="text-[11px] font-mono text-slate-500">
                                            {codigoVisible}
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-sm font-semibold text-slate-900">{proc.denominacion}</div>
                                      {meta.unidadResponsableLabel && (
                                        <div className="text-[11px] text-slate-500 truncate">
                                          Área: {meta.unidadResponsableLabel}
                                        </div>
                                      )}
                                    </div>
                                    <div className="text-right shrink-0 space-y-1">
                                      <span className="inline-block px-2 py-1 rounded-md text-xs font-semibold bg-slate-100 text-slate-700">
                                        {proc.monto || 'Gratuito'}
                                      </span>
                                      {proc.plazo && (
                                        <div className="text-[10px] text-slate-500">{proc.plazo}</div>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))
                      )}
                    </div>

                    {procedimientoPendienteCambio && (
                      <div
                        role="alert"
                        className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 space-y-2.5"
                      >
                        <p className="font-semibold">
                          Tiene {adjuntos.length} archivo(s) adjunto(s) cargado(s) para «{procedimientoSeleccionado?.denominacion}». Si cambia a «{procedimientoPendienteCambio.denominacion}», los archivos residuales se eliminarán para no mezclar requisitos.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => void handleSeleccionarProcedimiento(procedimientoPendienteCambio, true)}
                            className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-semibold transition cursor-pointer"
                          >
                            Confirmar cambio y limpiar adjuntos
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setProcedimientoPendienteCambio(null);
                              setCambiandoTramite(false);
                            }}
                            className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-100 text-amber-900 font-semibold transition cursor-pointer"
                          >
                            Mantener trámite actual
                          </button>
                        </div>
                      </div>
                    )}

                    {cambiandoTramite && procedimientoSeleccionado && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            setProcedimientoPendienteCambio(null);
                            setCambiandoTramite(false);
                          }}
                          className="text-xs text-slate-500 hover:text-slate-800 underline font-medium"
                        >
                          Cancelar cambio y mantener trámite seleccionado
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-cyan-200 bg-cyan-50/70 p-4 sm:p-5 space-y-4 shadow-2xs">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[11px] font-bold text-cyan-800 uppercase tracking-wider">
                            Trámite seleccionado:
                          </span>
                          {metaProcedimientoSeleccionado && (
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold border ${metaProcedimientoSeleccionado.configCat.badgeClase}`}
                            >
                              {metaProcedimientoSeleccionado.configCat.badgeTexto}
                            </span>
                          )}
                        </div>
                        <h3 className="text-base font-extrabold text-cyan-950">
                          {procedimientoSeleccionado.denominacion}
                        </h3>
                        <p className="text-xs text-cyan-800">
                          Tarifa oficial: <strong>{procedimientoSeleccionado.monto || 'Gratuito'}</strong>
                          {' • '}
                          Plazo legal: <strong>{procedimientoSeleccionado.plazo || '30 días hábiles'}</strong>
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold px-3 py-1.5 rounded-xl bg-white text-cyan-900 border border-cyan-200 shadow-2xs">
                          Tarifa: {procedimientoSeleccionado.monto || 'Gratuito'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setCambiandoTramite(true)}
                          className="text-xs font-semibold px-3 py-1.5 rounded-xl border border-cyan-300 bg-white hover:bg-cyan-100/70 text-cyan-900 transition shadow-2xs cursor-pointer"
                        >
                          Cambiar trámite
                        </button>
                      </div>
                    </div>

                    {(!metaProcedimientoSeleccionado || metaProcedimientoSeleccionado.esRadicableCut) && (
                      <>
                        {requiereProgramaEstudios && (
                          <div className="pt-3 border-t border-cyan-200/70">
                            <div className="flex items-center mb-1">
                              <label
                                htmlFor="programaEstudiosSelect"
                                className="block text-xs font-semibold text-slate-700"
                              >
                                Programa de estudios *
                              </label>
                              <ContextualHelp
                                title="Programa de estudios"
                                content="Seleccione la carrera profesional vinculada a este procedimiento académico para derivar y validar su solicitud correctamente."
                              />
                            </div>
                            <select
                              id="programaEstudiosSelect"
                              aria-label="Programa de estudios"
                              aria-invalid={Boolean(errorProgramaEstudios)}
                              required
                              value={programaEstudios}
                              onChange={(e) => {
                                setProgramaEstudios(e.target.value);
                                if (errorProgramaEstudios) setErrorProgramaEstudios(null);
                              }}
                              className={`w-full px-3 py-2 rounded-xl border text-sm focus:ring-2 focus:ring-cyan-500 bg-white ${
                                errorProgramaEstudios ? 'border-rose-400 focus:ring-rose-500' : 'border-slate-200'
                              }`}
                            >
                              <option value="">Seleccione su programa de estudios...</option>
                              {programasCatalogo.map((prog) => (
                                <option key={prog.codigo} value={prog.codigo}>
                                  {prog.nombreOficial}
                                </option>
                              ))}
                            </select>
                            <p className="mt-1 text-[11px] text-slate-600">
                              Catálogo oficial con los {programasCatalogo.length} programas de estudios del IESTP Suiza. Obligatorio para este procedimiento académico.
                            </p>
                            {errorProgramaEstudios && (
                              <p role="alert" className="mt-1.5 text-xs font-semibold text-rose-700">
                                {errorProgramaEstudios}
                              </p>
                            )}
                          </div>
                        )}

                        <div className="pt-3 border-t border-cyan-200/70">
                          <div className="flex items-center mb-1">
                            <label className="block text-xs font-semibold text-slate-700">
                              ¿Qué solicita en este trámite? (Asunto) *
                            </label>
                            <ContextualHelp
                              title="Asunto de la solicitud"
                              content="Escriba un resumen breve y claro de su pedido (por ejemplo: 'Solicito emisión de certificado de estudios del ciclo IV de Contabilidad')."
                            />
                          </div>
                          <textarea
                            required
                            rows={2}
                            value={asunto}
                            onChange={(e) => setAsunto(e.target.value)}
                            placeholder="Describa brevemente el objeto de su petición..."
                            className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500 bg-white"
                          />
                        </div>
                      </>
                    )}

                    {metaProcedimientoSeleccionado?.esSolicitudModal && (
                      <div className="pt-3 border-t border-cyan-200/70 space-y-2.5">
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50/90 p-3.5 text-xs text-emerald-950 space-y-1.5">
                          <p className="font-semibold">
                            Canal de atención: {metaProcedimientoSeleccionado.canalAtencion}
                          </p>
                          <p className="text-emerald-900">
                            Este concepto se registra como solicitud directa sin expediente CUT. Sus datos del Paso 1 se cargarán automáticamente en el formulario.
                          </p>
                        </div>
                        {ultimaSolicitudServicio && (
                          <div
                            role="status"
                            className="rounded-xl border border-emerald-300 bg-white px-3.5 py-2.5 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2"
                          >
                            <span>
                              ✓ Solicitud registrada con código{' '}
                              <strong className="font-mono">{ultimaSolicitudServicio.codigoSolicitud}</strong>
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    {metaProcedimientoSeleccionado &&
                      !metaProcedimientoSeleccionado.esRadicableCut &&
                      !metaProcedimientoSeleccionado.esSolicitudModal && (
                        <div className="pt-3 border-t border-cyan-200/70">
                          <div
                            role="note"
                            className={`rounded-xl border p-3.5 text-xs space-y-1.5 ${
                              metaProcedimientoSeleccionado.modalidadAtencion === 'USO_INTERNO'
                                ? 'border-rose-200 bg-rose-50 text-rose-950'
                                : 'border-amber-200 bg-amber-50 text-amber-950'
                            }`}
                          >
                            <p className="font-bold">
                              {metaProcedimientoSeleccionado.modalidadAtencion === 'USO_INTERNO'
                                ? 'Gestión Interna Institucional'
                                : 'Atención Presencial Directa en Caja'}
                            </p>
                            <p>
                              <strong>Canal:</strong> {metaProcedimientoSeleccionado.canalAtencion}
                            </p>
                            <p>{metaProcedimientoSeleccionado.motivoNoHabilitado}</p>
                          </div>
                        </div>
                      )}
                  </div>
                )}

                <div className="flex justify-between pt-2">
                  <button
                    type="button"
                    onClick={() => setPaso(1)}
                    className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 text-sm hover:bg-slate-50"
                  >
                    ← Volver
                  </button>
                  {procedimientoSeleccionado &&
                  !cambiandoTramite &&
                  metaProcedimientoSeleccionado?.esSolicitudModal ? (
                    <button
                      type="button"
                      onClick={() => setCodigoModalDinamico(metaProcedimientoSeleccionado.codigoModal)}
                      className="px-6 py-2.5 rounded-xl bg-emerald-700 text-white font-semibold text-sm hover:bg-emerald-800 transition cursor-pointer"
                    >
                      Abrir formulario de solicitud →
                    </button>
                  ) : procedimientoSeleccionado &&
                    !cambiandoTramite &&
                    metaProcedimientoSeleccionado &&
                    !metaProcedimientoSeleccionado.esRadicableCut ? (
                    <button
                      type="button"
                      disabled
                      className="px-6 py-2.5 rounded-xl bg-slate-200 text-slate-500 font-semibold text-sm cursor-not-allowed"
                    >
                      {metaProcedimientoSeleccionado.modalidadAtencion === 'USO_INTERNO'
                        ? 'Uso exclusivo interno'
                        : 'Atención presencial en caja'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!procedimientoSeleccionado || !asunto.trim()}
                      onClick={handleAvanzarAPaso3}
                      className="px-6 py-2.5 rounded-xl bg-cyan-800 text-white font-semibold text-sm hover:bg-cyan-900 transition disabled:opacity-50"
                    >
                      Continuar: Adjuntar documentos →
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* PASO 3: Documentos */}
            {paso === 3 && (
              <div className="rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-6 space-y-4 shadow-2xs">
                <div>
                  <div className="flex items-center">
                    <h2 className="text-lg font-bold text-slate-900 tracking-tight">Documentos y requisitos</h2>
                    <ContextualHelp
                      title="Documentos en formato PDF"
                      content="Adjunte cada documento en archivo PDF legible (máximo 25 MB). El sistema organizará y foliará las páginas de manera automática para su expediente oficial."
                    />
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Presenta los documentos requeridos para tu trámite. El sistema organizará la foliación oficial en orden correlativo.
                  </p>
                </div>

                {/* Banner de procedimiento seleccionado */}
                {procedimientoSeleccionado && (
                  <div className="rounded-2xl border border-cyan-200 bg-cyan-50/70 p-3.5 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
                    <div>
                      <span className="text-[11px] font-bold text-cyan-800 uppercase tracking-wider block">
                        Trámite Seleccionado:
                      </span>
                      <p className="text-sm font-extrabold text-cyan-950">
                        {procedimientoSeleccionado.denominacion}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold px-2.5 py-1 rounded-lg bg-cyan-100 text-cyan-900 border border-cyan-200">
                        Tarifa: {procedimientoSeleccionado.monto || 'Gratuito'}
                      </span>
                      <span className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-white text-slate-700 border border-slate-200">
                        Plazo: {procedimientoSeleccionado.plazo || '30 días hábiles'}
                      </span>
                    </div>
                  </div>
                )}

                {/* Estados de carga o error de requisitos */}
                {cargandoRequisitos && (
                  <div className="flex items-center gap-2 p-3 bg-cyan-50 border border-cyan-200 rounded-xl text-xs text-cyan-800 animate-pulse">
                    <span className="animate-spin">●</span>
                    <span>Consultando requisitos oficiales del catálogo TUPA...</span>
                  </div>
                )}
                {errorRequisitos && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800">
                    <span>ℹ️ {errorRequisitos}</span>
                  </div>
                )}

                {/* SECCIÓN 1: Estado de adjuntos según TUPA y cobertura del formulario digital */}
                {requisitosDocumentales.length > 0 ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                        Documentos Aplicables al Procedimiento
                      </h3>
                      <span className="text-xs font-semibold text-slate-500">
                        {adjuntos.filter((a) => a.idRequisito && requisitosDocumentales.some((r) => r.idRequisito === a.idRequisito)).length} de {requisitosDocumentales.length} adjuntados
                      </span>
                    </div>

                    {requisitosDocumentalesObligatorios.length === 0 && (
                      <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700">
                        Su solicitud ya se genera con el formulario digital; adjunte únicamente los documentos opcionales si cuenta con ellos.
                      </div>
                    )}

                    {requisitosDocumentales.map((req, idx) => {
                      const adjunto = adjuntos.find((a) => a.idRequisito === req.idRequisito);
                      const esObligatorio = esRequisitoAdjuntoObligatorio(req);
                      const esCondicional =
                        req.tipoRequisito === 'CONDICIONAL' || Boolean(req.reglaCondicional);
                      const numeroItem = idx + 1;

                      return (
                        <div
                          key={req.idRequisito}
                          className={`p-4 rounded-2xl border transition space-y-2.5 ${
                            adjunto
                              ? 'border-emerald-300 bg-emerald-50/30'
                              : esObligatorio
                              ? 'border-slate-200 bg-white hover:border-cyan-300'
                              : 'border-slate-200 bg-slate-50/50'
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-bold text-slate-900">
                                  {numeroItem}. {req.nombre}
                                </span>
                                {esObligatorio ? (
                                  <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-rose-100 text-rose-700 border border-rose-200">
                                    Obligatorio *
                                  </span>
                                ) : (
                                  <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                                    Opcional
                                  </span>
                                )}
                                {esCondicional && (
                                  <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 border border-indigo-200">
                                    Condicional
                                  </span>
                                )}
                              </div>
                            </div>
                            <span className="text-[11px] font-mono text-slate-400">Formato PDF (Máx. 25 MB)</span>
                          </div>

                          {req.descripcion && (
                            <p className="text-xs text-slate-600">{req.descripcion}</p>
                          )}

                          {/* Descarga de plantilla oficial si existe archivo válido y activo */}
                          {req.anexo && req.anexo.esDescargable && req.anexo.activo && (
                            <div className="pt-1">
                              <a
                                href={`/api/v1/tramites/tupa/anexos/${encodeURIComponent(req.anexo.codigo)}/descargar`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-800 hover:text-cyan-950 underline"
                              >
                                <span>📥</span> Descargar plantilla oficial: {req.anexo.nombre} (.pdf)
                              </a>
                            </div>
                          )}

                          {adjunto ? (
                            <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-50/60 p-3 rounded-xl border border-emerald-200">
                              <div className="flex items-center gap-2 overflow-hidden">
                                <span className="text-emerald-700 font-bold text-xs">✓ PDF Adjuntado:</span>
                                <span className="text-xs font-bold text-slate-800 truncate max-w-xs sm:max-w-md">
                                  {adjunto.nombreArchivo}
                                </span>
                                <span className="text-xs bg-emerald-100 text-emerald-900 px-2 py-0.5 rounded font-mono font-bold">
                                  Folio {adjunto.folioInicio} al {adjunto.folioFin} ({adjunto.paginas} {adjunto.paginas === 1 ? 'pág' : 'págs'})
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleRemoverAdjunto(adjuntos.indexOf(adjunto))}
                                className="text-xs text-rose-600 hover:text-rose-800 hover:underline font-semibold"
                              >
                                Quitar
                              </button>
                            </div>
                          ) : (
                            <label className="flex items-center justify-center p-3 border-2 border-dashed border-slate-300 rounded-xl cursor-pointer hover:border-cyan-500 bg-white transition">
                              <span className="text-xs text-cyan-900 font-semibold">
                                + Adjuntar PDF para este requisito {esObligatorio ? '(Obligatorio)' : '(Opcional)'}
                              </span>
                              <input
                                type="file"
                                accept=".pdf,application/pdf"
                                className="hidden"
                                onChange={(e) => handleAdjuntarArchivo(e, req.idRequisito, req.nombre, false)}
                              />
                            </label>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                    <div className="space-y-0.5">
                      <span className="text-xs font-bold text-slate-800">
                        No se requieren documentos adjuntos obligatorios
                      </span>
                      <p className="text-xs text-slate-600">
                        Su solicitud formal se genera automáticamente con el formulario digital. Si desea, puede adjuntar un PDF de respaldo opcional.
                      </p>
                    </div>

                    {adjuntos.filter((a) => !a.idRequisito).map((adjOpc) => (
                      <div
                        key={adjOpc.nombreArchivo}
                        className="flex flex-wrap items-center justify-between gap-2 bg-white p-3 rounded-xl border border-emerald-200"
                      >
                        <div className="flex items-center gap-2 overflow-hidden">
                          <span className="text-emerald-700 font-bold text-xs">✓ Respaldo opcional:</span>
                          <span className="text-xs font-bold text-slate-800 truncate max-w-xs sm:max-w-md">
                            {adjOpc.nombreArchivo}
                          </span>
                          <span className="text-xs bg-emerald-100 text-emerald-900 px-2 py-0.5 rounded font-mono font-bold">
                            Folio {adjOpc.folioInicio} al {adjOpc.folioFin} ({adjOpc.paginas} {adjOpc.paginas === 1 ? 'pág' : 'págs'})
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoverAdjunto(adjuntos.indexOf(adjOpc))}
                          className="text-xs text-rose-600 hover:text-rose-800 hover:underline font-semibold"
                        >
                          Quitar
                        </button>
                      </div>
                    ))}

                    <label className="flex items-center justify-center p-3 border-2 border-dashed border-emerald-300 rounded-xl cursor-pointer hover:border-cyan-600 bg-white/80 hover:bg-white transition">
                      <span className="text-xs text-cyan-900 font-semibold">
                        + Adjuntar documento de respaldo en PDF (Opcional)
                      </span>
                      <input
                        type="file"
                        accept=".pdf,application/pdf"
                        className="hidden"
                        aria-label="Adjuntar documento de respaldo en PDF (Opcional)"
                        onChange={(e) =>
                          handleAdjuntarArchivo(
                            e,
                            undefined,
                            `Respaldo - ${procedimientoSeleccionado?.denominacion || 'Trámite'}`,
                            false,
                          )
                        }
                      />
                    </label>
                  </div>
                )}

                {/* SECCIÓN 3: Pago en Tesorería */}
                {(requisitosFinancieros.length > 0 || (procedimientoSeleccionado && procedimientoSeleccionado.monto && procedimientoSeleccionado.monto !== 'Gratuito')) && (
                  <div className="rounded-2xl border border-sky-200 bg-sky-50/50 p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-base">💳</span>
                        <h3 className="text-xs font-bold uppercase tracking-wider text-sky-950">
                          Derecho de Trámite en Tesorería
                        </h3>
                      </div>
                      <span className="text-xs font-extrabold px-2.5 py-0.5 rounded bg-sky-100 text-sky-900 border border-sky-200">
                        Tarifa: {procedimientoSeleccionado?.monto || 'Gratuito'}
                      </span>
                    </div>

                    <p className="text-xs text-slate-700">
                      La boleta se adjuntará o validará una vez realizado el pago en Tesorería. No es obligatorio pagar antes de presentar su trámite.
                    </p>

                    {/* Opción voluntaria de adjuntar comprobante previo si el usuario ya canceló */}
                    {requisitosFinancieros.length > 0 && (() => {
                      const reqFin = requisitosFinancieros[0];
                      const adjFin = adjuntos.find((a) => a.idRequisito === reqFin.idRequisito);

                      return (
                        <div className="pt-2 border-t border-sky-200/60">
                          <p className="text-[11px] font-semibold text-sky-950 mb-1.5">
                            ¿Ya realizó el pago en Tesorería? (Opcional):
                          </p>
                          {adjFin ? (
                            <div className="flex items-center justify-between bg-white p-2.5 rounded-xl border border-sky-200">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-bold text-emerald-700">✓ Boleta adjuntada:</span>
                                <span className="text-xs font-semibold text-slate-800 truncate max-w-xs">
                                  {adjFin.nombreArchivo}
                                </span>
                                <span className="text-xs bg-sky-100 text-sky-900 px-2 py-0.5 rounded font-mono font-bold">
                                  Folio {adjFin.folioInicio} al {adjFin.folioFin}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleRemoverAdjunto(adjuntos.indexOf(adjFin))}
                                className="text-xs text-rose-600 hover:underline font-semibold"
                              >
                                Quitar
                              </button>
                            </div>
                          ) : (
                            <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-sky-300 bg-white hover:bg-sky-50 text-xs font-semibold text-sky-900 cursor-pointer transition">
                              <span>+ Adjuntar boleta de pago (Opcional)</span>
                              <input
                                type="file"
                                accept=".pdf,application/pdf"
                                className="hidden"
                                onChange={(e) => handleAdjuntarArchivo(e, reqFin.idRequisito, 'Comprobante de Pago', false)}
                              />
                            </label>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                )}

                {/* SECCIÓN 4: Actuaciones Internas */}
                {requisitosInternos.length > 0 && (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-1.5">
                    <div className="flex items-center gap-2">
                      <span className="text-sm">🏛️</span>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                        Gestión Interna Institucional (sin acción requerida)
                      </h3>
                    </div>
                    <p className="text-xs text-slate-600">
                      {requisitosInternos.map((ri) => limpiarTexto(ri.nombre)).join(' · ')}
                    </p>
                  </div>
                )}

                {/* Alerta de validación de documentos */}
                {errorValidacionDocumentos && (
                  <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 font-medium flex items-center gap-2">
                    <span className="text-base">⚠️</span>
                    <span>{errorValidacionDocumentos}</span>
                  </div>
                )}

                {/* Resumen de Foliación Automática */}
                {adjuntos.length > 0 && (
                  <div className="rounded-2xl border border-cyan-200 bg-cyan-50/70 p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center">
                        <span className="text-xs font-bold text-cyan-950 uppercase tracking-wide">
                          Foliación oficial de su expediente
                        </span>
                        <ContextualHelp
                          title="¿Qué es la foliación?"
                          content="De acuerdo con la Ley N° 27444, cada página del expediente debe numerarse correlativamente desde la primera hasta la última para garantizar la integridad de los actuados."
                        />
                      </div>
                      <span className="text-sm font-black text-cyan-900">
                        Total: {totalFolios} {totalFolios === 1 ? 'folio' : 'folios'}
                      </span>
                    </div>
                    <ul className="text-xs text-cyan-900 space-y-1">
                      {adjuntos.map((a, idx) => (
                        <li key={idx} className="flex justify-between border-b border-cyan-100/60 pb-1">
                          <span className="truncate max-w-sm">{a.nombreArchivo}</span>
                          <span className="font-mono font-bold">
                            F. {a.folioInicio} a {a.folioFin} ({a.paginas} {a.paginas === 1 ? 'pág' : 'págs'})
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="flex justify-between pt-2">
                  <button
                    type="button"
                    onClick={() => setPaso(2)}
                    className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 text-sm hover:bg-slate-50"
                  >
                    ← Volver
                  </button>
                  <button
                    type="button"
                    disabled={procesandoArchivo}
                    onClick={handleAvanzarAPaso4}
                    className="px-6 py-2.5 rounded-xl bg-cyan-800 text-white font-semibold text-sm hover:bg-cyan-900 transition disabled:opacity-50"
                  >
                    Continuar: Revisar y presentar →
                  </button>
                </div>
              </div>
            )}

            {/* PASO 4: Confirmación */}
            {paso === 4 && (
              <div className="rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-6 space-y-4 shadow-2xs">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 tracking-tight">Confirmación de la solicitud</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Verifica cuidadosamente tus datos y documentos antes de enviar la solicitud formal.
                  </p>
                </div>

                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-3 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <span className="text-slate-400 font-semibold">Solicitante:</span>
                      <div className="font-bold text-slate-800">
                        {tipoPersona === 'NATURAL' ? `${nombres} ${apellidoPaterno} ${apellidoMaterno}` : razonSocial}
                      </div>
                    </div>
                    <div>
                      <span className="text-slate-400 font-semibold">{tipoDocumento}:</span>
                      <div className="font-bold text-slate-800 font-mono">{numeroDocumento}</div>
                    </div>
                    <div>
                      <span className="text-slate-400 font-semibold">Correo de Notificación:</span>
                      <div className="font-bold text-slate-800">
                        {correo.trim() || 'No proporcionado (Recojo presencial)'}
                      </div>
                    </div>
                    <div>
                      <span className="text-slate-400 font-semibold">Modalidad de Entrega:</span>
                      <div className="font-bold text-slate-800">
                        {modalidadEntrega === 'DIGITAL_EMAIL'
                          ? 'Entrega digital por correo verificado'
                          : modalidadEntrega === 'RECOJO_PRESENCIAL'
                            ? 'Recojo presencial con ticket'
                            : 'Casilla Electrónica SIGD'}
                      </div>
                    </div>
                    <div>
                      <span className="text-slate-400 font-semibold">Procedimiento:</span>
                      <div className="font-bold text-slate-800">{procedimientoSeleccionado?.denominacion}</div>
                    </div>
                    {requiereProgramaEstudios && nombreProgramaSeleccionado && (
                      <div className="sm:col-span-2">
                        <span className="text-slate-400 font-semibold">Programa de estudios:</span>
                        <div className="font-bold text-slate-800">{nombreProgramaSeleccionado}</div>
                      </div>
                    )}
                  </div>

                  <div className="pt-2 border-t border-slate-200 space-y-1.5">
                    <div className="flex justify-between items-center">
                      <span className="text-slate-600 font-semibold">Total de páginas foliadas:</span>
                      <span className="text-sm font-black text-cyan-900 font-mono">{totalFolios} folios</span>
                    </div>
                    {adjuntos.length === 0 ? (
                      <p className="text-[11px] text-slate-600">
                        • Sin archivos anexos adicionales (su solicitud formal se genera automáticamente en el FUT Digital).
                      </p>
                    ) : (
                      <ul className="text-[11px] text-slate-500 space-y-0.5">
                        {adjuntos.map((a, i) => (
                          <li key={i} className="flex justify-between">
                            <span className="truncate max-w-xs sm:max-w-md">• {a.nombreArchivo}</span>
                            <span className="font-mono font-bold text-slate-700">
                              F. {a.folioInicio} a {a.folioFin} ({a.paginas} {a.paginas === 1 ? 'pág' : 'págs'})
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                <div className="p-4 rounded-2xl border border-cyan-200 bg-cyan-50/50 space-y-2">
                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={declaracionAceptada}
                      onChange={(e) => setDeclaracionAceptada(e.target.checked)}
                      className="mt-0.5 rounded text-cyan-800 focus:ring-cyan-500 w-4 h-4"
                    />
                    <span className="text-xs text-slate-700 leading-relaxed">
                      <strong>Declaración Jurada de Veracidad:</strong> Declaro bajo juramento que los datos y
                      documentos adjuntos corresponden a la verdad, sujetándome a las sanciones administrativas y
                      penales previstas en el TUO de la Ley N° 27444. Acepto recibir notificaciones en el correo electrónico consignado.
                    </span>
                  </label>
                </div>

                <div className="flex justify-between items-center pt-2">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setPaso(3)}
                  >
                    ← Modificar Archivos
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    disabled={enviando || !declaracionAceptada}
                    isLoading={enviando}
                    loadingText="Registrando trámite..."
                  >
                    Presentar trámite
                  </Button>
                </div>
              </div>
            )}
          </form>
        )}

        {/* Diálogo Institucional de Procesamiento Documental */}
        {enviando && (
          <div
            role="status"
            aria-live="polite"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
          >
            <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl border border-slate-200 text-center space-y-4 animate-in fade-in zoom-in-95 duration-150">
              <img
                src={processingImg}
                alt="Procesando trámite"
                width={112}
                height={112}
                loading="lazy"
                decoding="async"
                className="mx-auto h-28 w-28 object-contain aspect-square"
              />
              <div>
                <h3 className="text-base font-bold text-slate-900">Procesando radicación digital</h3>
                <p className="text-xs text-slate-500 mt-0.5">Sistema de Gestión Documentaria — IESTP Suiza</p>
              </div>
              <div className="space-y-2 text-xs text-slate-700 text-left bg-slate-50 p-3.5 rounded-xl border border-slate-200/80">
                <p className="flex items-center gap-2 text-emerald-700 font-semibold">
                  <span>✓</span> Validando información y requisitos
                </p>
                <p className="flex items-center gap-2 text-suiza-primary font-semibold">
                  <span className="animate-pulse">●</span> Registrando expediente y foliación
                </p>
                <p className="flex items-center gap-2 text-slate-400">
                  <span>○</span> Generando Código Único de Trámite (CUT)
                </p>
              </div>
              <p className="text-[11px] text-slate-400 italic">
                Por favor no cierre la ventana mientras se completa la radicación.
              </p>
            </div>
          </div>
        )}

        {codigoModalDinamico && (
          <TupaDynamicFormModal
            isOpen
            onClose={() => setCodigoModalDinamico(null)}
            codigoInicial={codigoModalDinamico}
            solicitanteInicial={solicitanteParaModal}
            onExito={(codigoSolicitud: string) => {
              setUltimaSolicitudServicio({
                codigoSolicitud,
                denominacion: procedimientoSeleccionado?.denominacion || 'Servicio institucional',
              });
            }}
          />
        )}
      </div>
    </main>
  );
}
