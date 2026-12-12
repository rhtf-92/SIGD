import { useEffect, useMemo, useRef, useState } from 'react';
import { useInRouterContext, useLocation, useNavigate } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { useAuthStore } from '../../stores/authStore';
import { esAdministradorUsuario } from '../../utils/portales';
import EditorTextoEnriquecido from '../../components/docucore/EditorTextoEnriquecido';
import BandejaDocumentalPanel from '../../components/docucore/BandejaDocumentalPanel';
import PlantillasVersionesPanel from '../../components/docucore/PlantillasVersionesPanel';
import {
  ItemsSolicitudEditorPanel,
  type ItemSolicitudUI,
} from '../../components/docucore/ItemsSolicitudEditorPanel';
import { AdjuntosDocumentalesPanel } from '../../components/docucore/AdjuntosDocumentalesPanel';
import { ModalEnvioComunicacion } from '../../components/docucore/ModalEnvioComunicacion';

interface CampoPlantilla {
  clave: string;
  etiqueta: string;
  obligatorio: boolean;
  tipo: 'texto' | 'textarea' | 'fecha' | 'lista' | 'expediente';
  placeholder?: string;
  seccion?: 'encabezado' | 'datos_especificos' | 'contenido' | 'cierre';
}

interface PlantillaAutoridad {
  rolEsperado: string;
  areaSugerida: string;
  requiereFirmaDigital: boolean;
  requiereAprobacionPrevia: boolean;
  exigeAutoridadCompetente: boolean;
  descripcionAutoridad: string;
}

interface PlantillaDocumental {
  codigo: string;
  nombre: string;
  categoria: string;
  estadoAprobacion: string;
  oficial: false;
  nomenclaturaSerie: string;
  nomenclaturaConfigurable: boolean;
  prefijoSugerido: string;
  descripcion: string;
  permiteDestinatariosMultiples?: boolean;
  permiteDestinatarioExterno?: boolean;
  permiteAnexos?: boolean;
  autoridad?: PlantillaAutoridad;
  campos: CampoPlantilla[];
}

interface ContextoAutomatico {
  institucion: { nombre: string; abreviatura: string; ruc: string | null; direccion: string };
  emisor: { idUsuario: string; nombre: string; cargo: string; areaCodigo: string; areaNombre: string };
  expediente: { expedienteId: string; cut: string; procedimiento: string; solicitante: string } | null;
  fechaActual: string;
}

interface AreaOrganicore {
  areaId: string;
  codigo: string;
  nombre: string;
  nivel: number;
  programaCodigo: string | null;
  programaNombre: string | null;
  personalActivoCount: number;
  esVacante: boolean;
  esUnipersonal: boolean;
  responsableVigente: {
    usuarioId: string;
    nombre: string;
    cargo: string;
    tipoVinculoAutoridad: 'TITULAR' | 'ENCARGADO' | 'PERSONAL_ASIGNADO';
  } | null;
  alertaEstado: string | null;
}

interface AutoridadOrganicore {
  usuarioId: string;
  nombre: string;
  cargo: string;
  areaCodigo: string;
  areaNombre: string;
  roles: string[];
  esTitular: boolean;
  esEncargado: boolean;
  tieneDelegacion: boolean;
  esDirector: boolean;
  puedeFirmar: boolean;
}

interface DirectorioOrganicore {
  areas: AreaOrganicore[];
  autoridades: AutoridadOrganicore[];
  programasEstudio: Array<{ programaId: string; codigo: string; nombre: string }>;
  redactorActual: { usuarioId: string; nombre: string; cargo: string; areaCodigo: string; areaNombre: string };
  politicaAutoridad: string;
}

interface MargenesMm {
  superior: number;
  inferior: number;
  izquierdo: number;
  derecho: number;
}

interface DocumentoElaborado {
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
  margenesMm?: MargenesMm | null;
  numeroOficial: string | null;
  fechaDocumento: string;
  version: number;
  actualizadoEn: string;
  continuidadOrigen?: ContinuidadOrigenEditor | null;
}

export interface ContinuidadOrigenEditor {
  comunicacionOrigenId: string;
  entregaOrigenId?: string | null;
  documentoOrigenId: string;
  tipoRelacion:
    | 'RESPUESTA'
    | 'SOLICITUD_INFO_COMPLEMENTARIA'
    | 'SUBSANACION'
    | 'DERIVACION_SUSTENTADA'
    | 'CUMPLIMIENTO';
  motivo?: string | null;
}

interface ContextoContinuidadUI {
  continuidadOrigen: ContinuidadOrigenEditor;
  comunicacionOrigen: {
    comunicacionId: string;
    documentoId: string;
    tipoCodigo: string;
    tipoNombre: string;
    numeroOficial: string | null;
    asunto: string;
    fechaEnvio: string;
    areaEmisoraCodigo: string;
    areaEmisoraNombre: string;
    enviadoPorNombre: string;
    enviadoPorCargo: string;
  };
  tiposCompatibles: string[];
  tipoCodigoSugerido: string;
  asuntoSugerido: string;
  referenciaSugerida: string;
  antecedentesSugeridos: string;
  cutReferencia: string | null;
  expedienteId: string | null;
  destinatarioSugerido: {
    areaCodigo: string;
    areaNombre: string;
    usuarioDestinoId: string | null;
    nombre: string;
    cargo: string | null;
  } | null;
}

const CLAVES_BASE = new Set([
  'destinatario',
  'cargoDestinatario',
  'destinatariosMultiples',
  'asunto',
  'referencia',
  'cutReferencia',
  'cuerpo',
  'antecedentes',
  'conclusiones',
  'fechaDocumento',
]);

const MARGENES_DEFECTO: MargenesMm = {
  superior: 25,
  inferior: 25,
  izquierdo: 25,
  derecho: 25,
};

export default function EditorDocumentalPage() {
  const dentroRouter = useInRouterContext();
  return dentroRouter ? <EditorDocumentalConRouter /> : <EditorDocumentalContenido />;
}

function EditorDocumentalConRouter() {
  const navigate = useNavigate();
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const contextoParam = params.get('contexto') as 'COMUNICACION_INTERNA' | 'VINCULADO_TRAMITE' | 'COMUNICACION_EXTERNA' | null;
  const expedienteIdParam = params.get('expedienteId');
  const cutParam = params.get('cut');
  const tipoCodigoParam = params.get('tipoCodigo');
  const documentoIdParam = params.get('documentoId');
  const returnToParam = params.get('returnTo');
  const origenComunicacionIdParam = params.get('origenComunicacionId') || params.get('responderComunicacionId');
  const entregaOrigenIdParam = params.get('entregaOrigenId');
  const tipoRelacionParam = params.get('tipoRelacion') as ContinuidadOrigenEditor['tipoRelacion'] | null;
  const docState = (location.state as { documentoParaEditar?: DocumentoElaborado } | null)?.documentoParaEditar ?? null;

  return (
    <EditorDocumentalContenido
      contextoInicial={contextoParam}
      expedienteIdInicial={expedienteIdParam}
      cutInicial={cutParam}
      tipoCodigoInicial={tipoCodigoParam}
      documentoIdInicial={documentoIdParam}
      documentoInicial={docState}
      origenComunicacionIdInicial={origenComunicacionIdParam}
      entregaOrigenIdInicial={entregaOrigenIdParam}
      tipoRelacionInicial={tipoRelacionParam}
      returnTo={returnToParam}
      onVolver={(ruta) => navigate(ruta)}
    />
  );
}

interface EditorContenidoProps {
  contextoInicial?: 'COMUNICACION_INTERNA' | 'VINCULADO_TRAMITE' | 'COMUNICACION_EXTERNA' | null;
  expedienteIdInicial?: string | null;
  cutInicial?: string | null;
  tipoCodigoInicial?: string | null;
  documentoIdInicial?: string | null;
  documentoInicial?: DocumentoElaborado | null;
  origenComunicacionIdInicial?: string | null;
  entregaOrigenIdInicial?: string | null;
  tipoRelacionInicial?: ContinuidadOrigenEditor['tipoRelacion'] | null;
  returnTo?: string | null;
  onVolver?: (ruta: string) => void;
}

function EditorDocumentalContenido({
  contextoInicial = null,
  expedienteIdInicial = null,
  cutInicial = null,
  tipoCodigoInicial = null,
  documentoIdInicial = null,
  documentoInicial = null,
  origenComunicacionIdInicial = null,
  entregaOrigenIdInicial = null,
  tipoRelacionInicial = null,
  returnTo = null,
  onVolver,
}: EditorContenidoProps) {
  const token = useAuthStore((s) => s.accessToken);
  const usuario = useAuthStore((s) => s.usuario);
  const esAdminPlantillas = esAdministradorUsuario(usuario);
  const [contextoDocumental, setContextoDocumental] = useState<'COMUNICACION_INTERNA' | 'VINCULADO_TRAMITE' | 'COMUNICACION_EXTERNA'>(
    contextoInicial ?? (expedienteIdInicial ? 'VINCULADO_TRAMITE' : 'COMUNICACION_INTERNA'),
  );
  const [expedienteVinculadoId, setExpedienteVinculadoId] = useState<string | null>(expedienteIdInicial);
  const expedienteBloqueado = Boolean(expedienteIdInicial);
  const [plantillas, setPlantillas] = useState<PlantillaDocumental[]>([]);
  const [contexto, setContexto] = useState<ContextoAutomatico | null>(null);
  const [directorio, setDirectorio] = useState<DirectorioOrganicore | null>(null);
  const [esquemaM42, setEsquemaM42] = useState(false);
  const [documentos, setDocumentos] = useState<DocumentoElaborado[]>([]);
  const [tipoCodigo, setTipoCodigo] = useState(
    tipoCodigoInicial?.trim().toUpperCase() || (expedienteIdInicial ? 'INFORME' : 'MEMORANDUM'),
  );
  const [vistaActiva, setVistaActiva] = useState<'EDITOR' | 'BANDEJA' | 'PLANTILLAS'>('EDITOR');
  const [documentoEditandoId, setDocumentoEditandoId] = useState<string | null>(null);
  const [estadoEditando, setEstadoEditando] = useState<string | null>(null);
  const [versionEditando, setVersionEditando] = useState<number | null>(null);

  // Actores y dependencias (B3 Organicore)
  const [areaEmisoraCodigo, setAreaEmisoraCodigo] = useState('');
  const [autoridadEmisoraId, setAutoridadEmisoraId] = useState('');
  const [revisorId, setRevisorId] = useState('');
  const [aprobadorId, setAprobadorId] = useState('');
  const [firmanteId, setFirmanteId] = useState('');
  const [emisorNombre, setEmisorNombre] = useState('');
  const [emisorCargo, setEmisorCargo] = useState('');

  // Destinatarios (interno Organicore, múltiple deduplicado, externo donde aplique)
  const [tipoDestinatario, setTipoDestinatario] = useState<'INTERNO' | 'EXTERNO' | 'MULTIPLE'>('INTERNO');
  const [destinatarioAreaCodigo, setDestinatarioAreaCodigo] = useState('');
  const [destinatario, setDestinatario] = useState('');
  const [cargoDestinatario, setCargoDestinatario] = useState('');
  const [destinatariosMultiples, setDestinatariosMultiples] = useState<string[]>([]);
  const [destinatarioMultiNuevo, setDestinatarioMultiNuevo] = useState('');

  // Campos documentales y estructura específica de plantilla (B1)
  const [asunto, setAsunto] = useState('');
  const [referencia, setReferencia] = useState('');
  const [cutReferencia, setCutReferencia] = useState('');
  const [cuerpo, setCuerpo] = useState('');
  const [antecedentes, setAntecedentes] = useState('');
  const [conclusiones, setConclusiones] = useState('');
  const [fechaDocumento, setFechaDocumento] = useState('');
  const [camposEspecificos, setCamposEspecificos] = useState<Record<string, string>>({});
  const [anexos, setAnexos] = useState<string[]>([]);
  const [nuevoAnexo, setNuevoAnexo] = useState('');
  const [itemsSolicitud, setItemsSolicitud] = useState<ItemSolicitudUI[]>([]);

  // Configuración de márgenes PDF (B5)
  const [margenesMm, setMargenesMm] = useState<MargenesMm>(MARGENES_DEFECTO);
  const [mostrarMargenes, setMostrarMargenes] = useState(false);

  // Estados de UX / control de guardado / concurrencia
  const [cambiosSinGuardar, setCambiosSinGuardar] = useState(false);
  const [ultimoGuardado, setUltimoGuardado] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);
  const [continuidadOrigen, setContinuidadOrigen] = useState<ContinuidadOrigenEditor | null>(null);
  const [contextoContinuidad, setContextoContinuidad] = useState<ContextoContinuidadUI | null>(null);
  const [modalEnvioAbierto, setModalEnvioAbierto] = useState(false);
  const envioEnCursoRef = useRef(false);

  const plantillaActual = useMemo(
    () => plantillas.find((p) => p.codigo === tipoCodigo) ?? null,
    [plantillas, tipoCodigo],
  );

  const camposEspecificosPlantilla = useMemo(
    () => (plantillaActual?.campos ?? []).filter((c) => !CLAVES_BASE.has(c.clave)),
    [plantillaActual],
  );

  const areaEmisoraInfo = useMemo(
    () => directorio?.areas.find((a) => a.codigo === areaEmisoraCodigo) ?? null,
    [directorio, areaEmisoraCodigo],
  );

  const areaDestinatarioInfo = useMemo(
    () => directorio?.areas.find((a) => a.codigo === destinatarioAreaCodigo) ?? null,
    [directorio, destinatarioAreaCodigo],
  );

  // Priorizar plantillas pertinentes al expediente sin inventar reglas TUPA ni bloquear otras plantillas autorizadas
  const { plantillasSugeridas, otrasPlantillas } = useMemo(() => {
    if (!expedienteBloqueado) {
      return { plantillasSugeridas: plantillas, otrasPlantillas: [] as PlantillaDocumental[] };
    }
    const codigosBaseTramite = new Set([
      'MEMORANDUM',
      'INFORME',
      'PROVEIDO_DERIVACION',
      'DICTAMEN',
      'OBSERVACION_DOCUMENTAL',
      'SUBSANACION_DOCUMENTAL',
      'RESOLUCION_DIRECTORAL',
      'OFICIO',
      'ACTA',
      'ACTA_CIERRE_ARCHIVO',
    ]);
    const procUpper = (contexto?.expediente?.procedimiento ?? '').toUpperCase();
    if (procUpper.includes('CONSTANCIA')) codigosBaseTramite.add('CONSTANCIA');
    if (procUpper.includes('CERTIFICADO') && procUpper.includes('ESTUDIO')) codigosBaseTramite.add('CERTIFICADO_ESTUDIOS');
    if (procUpper.includes('CERTIFICADO') && procUpper.includes('IDIOMA')) codigosBaseTramite.add('CERTIFICADO_IDIOMAS');
    if (procUpper.includes('CERTIFICADO')) {
      codigosBaseTramite.add('CERTIFICADO_ESTUDIOS');
      codigosBaseTramite.add('CERTIFICADO_IDIOMAS');
    }
    return {
      plantillasSugeridas: plantillas.filter((p) => codigosBaseTramite.has(p.codigo)),
      otrasPlantillas: plantillas.filter((p) => !codigosBaseTramite.has(p.codigo)),
    };
  }, [expedienteBloqueado, plantillas, contexto?.expediente?.procedimiento]);

  const documentosVisiblesBandejaLateral = useMemo(() => {
    if (expedienteBloqueado) {
      const cutUpper = (cutReferencia || contexto?.expediente?.cut || '').trim().toUpperCase();
      return documentos.filter((d) => {
        if (expedienteVinculadoId && d.expedienteId === expedienteVinculadoId) return true;
        if (cutUpper && d.cutReferencia?.trim().toUpperCase() === cutUpper) return true;
        return false;
      });
    }
    return documentos.filter((d) => !['ANULADO', 'SUSTITUIDO'].includes(d.estado));
  }, [expedienteBloqueado, documentos, expedienteVinculadoId, cutReferencia, contexto?.expediente?.cut]);

  const marcarCambio = () => setCambiosSinGuardar(true);

  const cargarTodo = async (refExp?: string) => {
    setCargando(true);
    setError('');
    try {
      const [resPlant, resDocs, resDir] = await Promise.all([
        apiClient.get<{
          esquemaM42Disponible: boolean;
          plantillas: PlantillaDocumental[];
          contextoAutomatico: ContextoAutomatico;
        }>('/api/v1/docucore/plantillas', { params: refExp ? { expediente: refExp } : undefined }),
        apiClient.get<{
          esquemaM42Disponible: boolean;
          documentos: DocumentoElaborado[];
        }>('/api/v1/docucore/documentos'),
        apiClient
          .get<DirectorioOrganicore>('/api/v1/docucore/organicore-directorio')
          .catch(() => ({ data: null })),
      ]);

      setPlantillas(resPlant.data.plantillas);
      setContexto(resPlant.data.contextoAutomatico);
      setEsquemaM42(resPlant.data.esquemaM42Disponible && resDocs.data.esquemaM42Disponible);
      setDocumentos(resDocs.data.documentos);
      if (resDir.data) {
        setDirectorio(resDir.data);
      }

      if (!areaEmisoraCodigo) setAreaEmisoraCodigo(resPlant.data.contextoAutomatico.emisor.areaCodigo);
      if (!emisorNombre) setEmisorNombre(resPlant.data.contextoAutomatico.emisor.nombre);
      if (!emisorCargo) setEmisorCargo(resPlant.data.contextoAutomatico.emisor.cargo);
      if (!fechaDocumento) setFechaDocumento(resPlant.data.contextoAutomatico.fechaActual);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo cargar el catálogo de plantillas.');
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    void cargarTodo(cutInicial || expedienteIdInicial || undefined);
    if (cutInicial) {
      setCutReferencia(cutInicial);
      setReferencia((prev) => prev || cutInicial);
    }
    if (contextoInicial === 'COMUNICACION_EXTERNA') {
      setTipoDestinatario('EXTERNO');
    }
    if (documentoInicial) {
      cargarBorradorEnEditor(documentoInicial);
    }
    if (origenComunicacionIdInicial && !documentoIdInicial && !documentoInicial) {
      void apiClient
        .get<ContextoContinuidadUI>(
          `/api/v1/docucore/comunicaciones/${origenComunicacionIdInicial}/contexto-continuidad`,
          {
            params: {
              tipoRelacion: tipoRelacionInicial || 'RESPUESTA',
              ...(entregaOrigenIdInicial ? { entregaId: entregaOrigenIdInicial } : {}),
            },
          },
        )
        .then((res) => {
          const ctx = res.data;
          setContextoContinuidad(ctx);
          setContinuidadOrigen(ctx.continuidadOrigen);
          if (ctx.tipoCodigoSugerido) setTipoCodigo(ctx.tipoCodigoSugerido);
          if (ctx.asuntoSugerido) setAsunto(ctx.asuntoSugerido);
          if (ctx.referenciaSugerida) setReferencia(ctx.referenciaSugerida);
          if (ctx.antecedentesSugeridos) {
            setAntecedentes(ctx.antecedentesSugeridos.replace(/<[^>]+>/g, '').trim());
          }
          if (ctx.cutReferencia) setCutReferencia(ctx.cutReferencia);
          if (ctx.expedienteId) setExpedienteVinculadoId(ctx.expedienteId);
          if (ctx.destinatarioSugerido) {
            setTipoDestinatario('INTERNO');
            setDestinatarioAreaCodigo(ctx.destinatarioSugerido.areaCodigo);
            setDestinatario(ctx.destinatarioSugerido.areaNombre);
            setCargoDestinatario(
              ctx.destinatarioSugerido.cargo
                ? `${ctx.destinatarioSugerido.cargo} — ${ctx.destinatarioSugerido.nombre}`
                : ctx.destinatarioSugerido.nombre,
            );
          }
          setAviso(
            `Redactando ${
              ctx.continuidadOrigen.tipoRelacion === 'SOLICITUD_INFO_COMPLEMENTARIA'
                ? 'solicitud de información complementaria'
                : ctx.continuidadOrigen.tipoRelacion === 'SUBSANACION'
                  ? 'respuesta de información complementaria'
                  : ctx.continuidadOrigen.tipoRelacion === 'DERIVACION_SUSTENTADA'
                    ? 'documento de derivación institucional'
                    : 'respuesta formal'
            } vinculada al documento original (${ctx.comunicacionOrigen.areaEmisoraNombre}).`,
          );
        })
        .catch((err: unknown) => {
          const msg =
            (err as { response?: { data?: { detail?: string; message?: string } } })?.response?.data?.detail ||
            (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
            'No se pudo cargar el contexto de la comunicación original.';
          setError(msg);
        });
    }
    return () => {
      if (pdfPreviewUrl) URL.revokeObjectURL(pdfPreviewUrl);
    };
  }, []);

  useEffect(() => {
    if (documentoIdInicial && !documentoEditandoId && documentos.length > 0) {
      const encontrado = documentos.find((d) => d.documentoId === documentoIdInicial);
      if (encontrado) {
        cargarBorradorEnEditor(encontrado);
      }
    }
  }, [documentoIdInicial, documentos, documentoEditandoId]);

  useEffect(() => {
    if (expedienteBloqueado && contexto?.expediente) {
      if (!referencia.trim()) setReferencia(`${contexto.expediente.cut} (${contexto.expediente.procedimiento})`);
      if (!asunto.trim()) setAsunto(`Atención al expediente ${contexto.expediente.cut} - ${contexto.expediente.procedimiento}`);
      // No autocompletar solicitante del expediente como destinatario institucional interno
      if (!expedienteVinculadoId) setExpedienteVinculadoId(contexto.expediente.expedienteId);
      if (!documentoEditandoId && tipoCodigo === 'INFORME') {
        const procUpper = contexto.expediente.procedimiento.toUpperCase();
        if (procUpper.includes('CONSTANCIA') && plantillas.some((p) => p.codigo === 'CONSTANCIA')) {
          setTipoCodigo('CONSTANCIA');
        } else if (procUpper.includes('IDIOMA') && plantillas.some((p) => p.codigo === 'CERTIFICADO_IDIOMAS')) {
          setTipoCodigo('CERTIFICADO_IDIOMAS');
        } else if (procUpper.includes('CERTIFICADO') && plantillas.some((p) => p.codigo === 'CERTIFICADO_ESTUDIOS')) {
          setTipoCodigo('CERTIFICADO_ESTUDIOS');
        }
      }
    }
  }, [expedienteBloqueado, contexto?.expediente, plantillas]);

  const cambiarTipoDocumental = (nuevoCodigo: string) => {
    setTipoCodigo(nuevoCodigo);
    const nuevaPlant = plantillas.find((p) => p.codigo === nuevoCodigo);
    if (nuevaPlant) {
      if (nuevaPlant.permiteDestinatariosMultiples) {
        setTipoDestinatario('MULTIPLE');
      } else if (tipoDestinatario === 'EXTERNO' && !nuevaPlant.permiteDestinatarioExterno) {
        setTipoDestinatario('INTERNO');
      } else if (tipoDestinatario === 'MULTIPLE' && !nuevaPlant.permiteDestinatariosMultiples) {
        setTipoDestinatario('INTERNO');
      }
      const esOperativaSimple =
        Boolean(nuevaPlant.autoridad) &&
        !nuevaPlant.autoridad?.requiereFirmaDigital &&
        !nuevaPlant.autoridad?.requiereAprobacionPrevia;
      if (esOperativaSimple) {
        setAutoridadEmisoraId('');
        setRevisorId('');
        setAprobadorId('');
        setFirmanteId('');
      }
    }
    marcarCambio();
  };

  const seleccionarDestinatarioArea = (codigoArea: string) => {
    setDestinatarioAreaCodigo(codigoArea);
    const area = directorio?.areas.find((a) => a.codigo === codigoArea);
    if (area) {
      setDestinatario(area.nombre);
      if (area.responsableVigente) {
        setCargoDestinatario(`${area.responsableVigente.cargo} — ${area.responsableVigente.nombre}`);
      } else {
        setCargoDestinatario('');
      }
    }
    marcarCambio();
  };

  const agregarDestinatarioMultiple = (etiqueta: string) => {
    const limpio = etiqueta.replace(/\s+/g, ' ').trim();
    if (!limpio) return;
    setDestinatariosMultiples((prev) => {
      if (prev.some((d) => d.toLowerCase() === limpio.toLowerCase())) {
        setAviso(`El destinatario «${limpio}» ya está incluido en la lista (sin duplicados).`);
        return prev;
      }
      return [...prev, limpio];
    });
    setDestinatarioMultiNuevo('');
    marcarCambio();
  };

  const eliminarDestinatarioMultiple = (indice: number) => {
    setDestinatariosMultiples((prev) => prev.filter((_, i) => i !== indice));
    marcarCambio();
  };

  const agregarAnexo = () => {
    const limpio = nuevoAnexo.trim();
    if (!limpio) return;
    setAnexos((prev) => (prev.some((a) => a.toLowerCase() === limpio.toLowerCase()) ? prev : [...prev, limpio]));
    setNuevoAnexo('');
    marcarCambio();
  };

  const construirPayload = () => {
    const esMultiple = plantillaActual?.permiteDestinatariosMultiples || tipoDestinatario === 'MULTIPLE';
    const listaMulti = esMultiple ? destinatariosMultiples : [];
    const camposLimpios: Record<string, string> = {};
    for (const [k, v] of Object.entries(camposEspecificos)) {
      if (v.trim()) camposLimpios[k] = v.trim();
    }

    const esOperativaSimple = Boolean(
      plantillaActual?.autoridad &&
        !plantillaActual.autoridad.requiereFirmaDigital &&
        !plantillaActual.autoridad.requiereAprobacionPrevia,
    );

    return {
      tipoCodigo,
      areaEmisoraCodigo: areaEmisoraCodigo || undefined,
      autoridadEmisoraId: esOperativaSimple ? undefined : autoridadEmisoraId || undefined,
      revisorId: esOperativaSimple ? undefined : revisorId || undefined,
      aprobadorId: esOperativaSimple ? undefined : aprobadorId || undefined,
      firmanteId: esOperativaSimple ? undefined : firmanteId || undefined,
      emisorNombre: emisorNombre || undefined,
      emisorCargo: emisorCargo || undefined,
      tipoDestinatario: esMultiple ? 'MULTIPLE' : tipoDestinatario,
      destinatarioAreaCodigo: destinatarioAreaCodigo || undefined,
      destinatario: destinatario || (listaMulti[0] ?? ''),
      cargoDestinatario: cargoDestinatario || undefined,
      ...(listaMulti.length > 0 ? { destinatariosMultiples: listaMulti } : {}),
      asunto,
      referencia: referencia || undefined,
      expedienteId: expedienteVinculadoId || (contextoDocumental === 'VINCULADO_TRAMITE' ? contexto?.expediente?.expedienteId : undefined) || undefined,
      cutReferencia: contextoDocumental === 'VINCULADO_TRAMITE' || cutReferencia ? cutReferencia || undefined : undefined,
      cuerpo,
      ...(antecedentes.trim() ? { antecedentes } : {}),
      ...(conclusiones.trim() ? { conclusiones } : {}),
      ...(Object.keys(camposLimpios).length > 0 ? { camposEspecificos: camposLimpios } : {}),
      ...(anexos.length > 0 ? { anexos } : {}),
      ...(itemsSolicitud.length > 0
        ? {
            itemsSolicitud: itemsSolicitud.map((it) => ({
              numeroItem: it.numeroItem,
              codigoBien: it.codigoBien.trim() || null,
              descripcion: it.descripcion.trim(),
              unidadMedida: it.unidadMedida.trim(),
              cantidadSolicitada: it.cantidadSolicitada,
              justificacion: it.justificacion.trim(),
              observaciones: it.observaciones.trim() || null,
            })),
          }
        : {}),
      margenesMm,
      ...(documentoEditandoId && versionEditando ? { versionEsperada: versionEditando } : {}),
      fechaDocumento: fechaDocumento || undefined,
      ...(continuidadOrigen ? { continuidadOrigen } : {}),
    };
  };

  const autocompletarPorCut = async () => {
    if (!cutReferencia.trim()) return;
    setError('');
    setAviso('');
    try {
      const res = await apiClient.get<{ contextoAutomatico: ContextoAutomatico }>(
        '/api/v1/docucore/plantillas',
        { params: { expediente: cutReferencia.trim() } },
      );
      const exp = res.data.contextoAutomatico.expediente;
      if (!exp) {
        setError(`No se encontró un expediente con código ${cutReferencia.trim()}.`);
        return;
      }
      if (!referencia.trim()) setReferencia(`${exp.cut} (${exp.procedimiento})`);
      if (!asunto.trim()) setAsunto(`Atención al expediente ${exp.cut} - ${exp.procedimiento}`);
      setExpedienteVinculadoId(exp.expedienteId);
      setContexto((prev) => (prev ? { ...prev, expediente: exp } : prev));
      setAviso(`Expediente ${exp.cut} vinculado (solicitante: ${exp.solicitante}). Seleccione el destinatario institucional en Organicore según corresponda.`);
      marcarCambio();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo consultar el expediente.');
    }
  };

  const generarVistaPreviaPdf = async () => {
    if (envioEnCursoRef.current) return;
    envioEnCursoRef.current = true;
    setOcupado(true);
    setError('');
    setAviso('');
    try {
      const resp = await fetch('/api/v1/docucore/documentos/vista-previa', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(construirPayload()),
      });
      if (!resp.ok) {
        const bodyErr = await resp.json().catch(() => null);
        const detalle = bodyErr?.invalidParams?.[0]?.reason || bodyErr?.detail || bodyErr?.message || `Error HTTP ${resp.status}`;
        throw new Error(detalle);
      }
      const bytes = await resp.arrayBuffer();
      const blob = new Blob([bytes], { type: 'application/pdf' });
      if (pdfPreviewUrl) URL.revokeObjectURL(pdfPreviewUrl);
      const nextUrl = URL.createObjectURL(blob);
      setPdfPreviewUrl(nextUrl);
      setAviso('Vista previa PDF A4 generada con membrete institucional y sello BORRADOR SIN VALIDEZ OFICIAL (sin correlativo consumido).');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo generar la vista previa PDF.');
    } finally {
      setOcupado(false);
      envioEnCursoRef.current = false;
    }
  };

  const guardarBorrador = async () => {
    if (envioEnCursoRef.current) return;
    envioEnCursoRef.current = true;
    setOcupado(true);
    setError('');
    setAviso('');
    try {
      if (documentoEditandoId) {
        const res = await apiClient.patch<DocumentoElaborado>(
          `/api/v1/docucore/documentos/borradores/${documentoEditandoId}`,
          construirPayload(),
        );
        setVersionEditando(res.data.version);
        setCambiosSinGuardar(false);
        setUltimoGuardado(new Date().toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
        setAviso(`Borrador actualizado en PostgreSQL (v${res.data.version}) sin consumir correlativo oficial.`);
      } else {
        const res = await apiClient.post<DocumentoElaborado>(
          '/api/v1/docucore/documentos/borradores',
          construirPayload(),
        );
        setDocumentoEditandoId(res.data.documentoId);
        setVersionEditando(res.data.version);
        setCambiosSinGuardar(false);
        setUltimoGuardado(new Date().toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
        setAviso(`Borrador guardado en PostgreSQL (v${res.data.version}) sin numeración oficial.`);
      }
      await cargarTodo();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'No se pudo guardar el borrador en base de datos.';
      setError(msg);
    } finally {
      setOcupado(false);
      envioEnCursoRef.current = false;
    }
  };

  const cargarBorradorEnEditor = (doc: DocumentoElaborado) => {
    if (doc.soloLecturaEditor) {
      setAviso('Proyecto almacenado en sigd_doc.resolucion: ábralo desde el Proyector de Resoluciones para edición especializada.');
      return;
    }
    setVistaActiva('EDITOR');
    setDocumentoEditandoId(doc.documentoId);
    setEstadoEditando(doc.estado);
    setVersionEditando(doc.version);
    setTipoCodigo(doc.tipoCodigo);
    setAreaEmisoraCodigo(doc.areaEmisoraCodigo);
    setAutoridadEmisoraId(doc.autoridadEmisoraId ?? '');
    setRevisorId(doc.revisorId ?? '');
    setAprobadorId(doc.aprobadorId ?? '');
    setFirmanteId(doc.firmanteId ?? '');
    setEmisorNombre(doc.emisorNombre);
    setEmisorCargo(doc.emisorCargo ?? '');
    setTipoDestinatario(doc.tipoDestinatario ?? (doc.destinatariosMultiples.length > 1 ? 'MULTIPLE' : 'INTERNO'));
    setDestinatarioAreaCodigo(doc.destinatarioAreaCodigo ?? '');
    setDestinatario(doc.destinatario);
    setCargoDestinatario(doc.cargoDestinatario ?? '');
    setDestinatariosMultiples(doc.destinatariosMultiples ?? []);
    setAsunto(doc.asunto);
    setReferencia(doc.referencia ?? '');
    setCutReferencia(doc.cutReferencia ?? '');
    setCuerpo(doc.cuerpo);
    setAntecedentes(doc.antecedentes ?? '');
    setConclusiones(doc.conclusiones ?? '');
    setCamposEspecificos(doc.camposEspecificos ?? {});
    setAnexos(doc.anexos ?? []);
    setMargenesMm(doc.margenesMm ?? MARGENES_DEFECTO);
    setFechaDocumento(doc.fechaDocumento);
    setContinuidadOrigen(doc.continuidadOrigen ?? null);
    setCambiosSinGuardar(false);
    setAviso(`Editando borrador ${doc.tipoNombre} (v${doc.version}).`);
    apiClient
      .get<{ items?: Array<{ numeroItem: number; codigoBien?: string | null; descripcion: string; unidadMedida: string; cantidadSolicitada: number; justificacion: string; observaciones?: string | null }> }>(
        `/api/v1/docucore/documentos/${doc.documentoId}/items`,
      )
      .then((res) => {
        const list = res.data?.items ?? [];
        setItemsSolicitud(
          list.map((it) => ({
            numeroItem: it.numeroItem,
            codigoBien: it.codigoBien ?? '',
            descripcion: it.descripcion,
            unidadMedida: it.unidadMedida,
            cantidadSolicitada: it.cantidadSolicitada,
            justificacion: it.justificacion,
            observaciones: it.observaciones ?? '',
          })),
        );
      })
      .catch(() => {
        setItemsSolicitud([]);
      });
  };

  const descartarBorradorPropio = async (doc: DocumentoElaborado) => {
    if (envioEnCursoRef.current) return;
    envioEnCursoRef.current = true;
    setOcupado(true);
    setError('');
    setAviso('');
    try {
      await apiClient.post(`/api/v1/docucore/documentos/borradores/${doc.documentoId}/descartar`, {
        motivo: `Borrador propio descartado desde el editor (${doc.tipoNombre})`,
      });
      if (documentoEditandoId === doc.documentoId) {
        limpiarEditor();
      }
      setAviso('Borrador propio descartado conservando trazabilidad WORM y sin consumir numeración oficial.');
      await cargarTodo();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'No se pudo descartar el borrador.');
    } finally {
      setOcupado(false);
      envioEnCursoRef.current = false;
    }
  };

  const limpiarEditor = () => {
    setDocumentoEditandoId(null);
    setEstadoEditando(null);
    setVersionEditando(null);
    setAutoridadEmisoraId('');
    setRevisorId('');
    setAprobadorId('');
    setFirmanteId('');
    setDestinatarioAreaCodigo('');
    setDestinatario('');
    setCargoDestinatario('');
    setDestinatariosMultiples([]);
    setAsunto('');
    setReferencia('');
    setCutReferencia('');
    setCuerpo('');
    setAntecedentes('');
    setConclusiones('');
    setCamposEspecificos({});
    setAnexos([]);
    setItemsSolicitud([]);
    setMargenesMm(MARGENES_DEFECTO);
    setContinuidadOrigen(null);
    setContextoContinuidad(null);
    setCambiosSinGuardar(false);
    setAviso('Editor reiniciado para nuevo borrador.');
  };

  const obtenerCampo = (clave: string) => plantillaActual?.campos.find((c) => c.clave === clave) ?? null;
  const esPlantillaMultiple = Boolean(plantillaActual?.permiteDestinatariosMultiples || obtenerCampo('destinatariosMultiples'));
  const permiteExterno = Boolean(plantillaActual?.permiteDestinatarioExterno);
  const esPlantillaOperativaSimple = Boolean(
    plantillaActual?.autoridad &&
      !plantillaActual.autoridad.requiereFirmaDigital &&
      !plantillaActual.autoridad.requiereAprobacionPrevia,
  );
  const formatearFechaVista = (iso: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
    return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
  };

  const autorizarEtiquetaAutoridad = (a: AutoridadOrganicore) => {
    const tags: string[] = [];
    if (a.esDirector) tags.push('Director');
    if (a.esTitular) tags.push('Titular');
    if (a.esEncargado) tags.push('Encargado');
    if (a.tieneDelegacion) tags.push('Delegado');
    return `${a.nombre} — ${a.cargo} (${a.areaCodigo})${tags.length ? ` [${tags.join('/')}]` : ''}`;
  };

  return (
    <main className="mx-auto w-full min-w-0 max-w-[1600px] space-y-4 px-3 py-4 sm:px-5">
      {/* Cabecera institucional */}
      <header className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold uppercase tracking-wider text-[#006EC7]">
              Gestión Documental · IESTP Suiza
            </p>
            <h1 className="mt-0.5 text-xl font-bold text-slate-900 sm:text-2xl">
              Editor de Documentos Institucionales
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Catálogo institucional {plantillas.length > 0 ? `de ${plantillas.length} tipos documentales` : 'de documentos'} con selección del directorio de dependencias y generación PDF A4 sin consumo anticipado de numeración.
            </p>
          </div>
          {contexto && (
            <div className="shrink-0 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-950">
              <p className="font-bold">{contexto.institucion.nombre}</p>
              <p>RUC: {contexto.institucion.ruc ?? 'No registrado'} · Fecha: {formatearFechaVista(contexto.fechaActual)}</p>
              <p className="mt-0.5 text-[11px] text-blue-800">
                Estado guardado:{' '}
                <strong>
                  {cambiosSinGuardar
                    ? 'Cambios sin guardar'
                    : documentoEditandoId
                      ? `Guardado v${versionEditando ?? 1}${ultimoGuardado ? ` (${ultimoGuardado})` : ''}`
                      : 'Nuevo borrador'}
                </strong>
              </p>
            </div>
          )}
        </div>

        {!cargando && !esquemaM42 && (
          <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
            <strong>Modo vista previa sobre esquema actual:</strong> La Migración 42 (<code>sigd_doc.documento_institucional</code> y <code>correlativo_serie</code>) aún no está aplicada en PostgreSQL. La selección de plantillas, validación de campos y generación real de PDF borrador A4 funcionan ahora mismo; el guardado persistente en BD queda habilitado cuando M42 está aplicada.
          </div>
        )}

        <nav className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3" aria-label="Secciones de documentos institucionales">
          {onVolver && (
            <button
              type="button"
              onClick={() => onVolver(returnTo || '/documentos')}
              className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              {expedienteBloqueado ? '← Volver al expediente' : '← Volver a Documentos Institucionales'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setVistaActiva('EDITOR')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-bold cursor-pointer ${
              vistaActiva === 'EDITOR'
                ? 'bg-[#004D9E] text-white'
                : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            Editor documental
          </button>
          <button
            type="button"
            onClick={() => setVistaActiva('BANDEJA')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-bold cursor-pointer ${
              vistaActiva === 'BANDEJA'
                ? 'bg-[#004D9E] text-white'
                : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            Bandeja y flujo documental
          </button>
          {esAdminPlantillas && (
            <button
              type="button"
              onClick={() => setVistaActiva('PLANTILLAS')}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-bold cursor-pointer ${
                vistaActiva === 'PLANTILLAS'
                  ? 'bg-[#004D9E] text-white'
                  : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              Plantillas y versiones{plantillas.length > 0 ? ` (${plantillas.length})` : ''}
            </button>
          )}
        </nav>
      </header>

      {error && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm font-medium text-red-800">
          {error}
        </p>
      )}
      {aviso && (
        <p role="status" className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm font-medium text-blue-900">
          {aviso}
        </p>
      )}

      {estadoEditando === 'OBSERVADO' && vistaActiva === 'EDITOR' && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
          <strong>Subsanando documento observado:</strong> al pulsar «Actualizar borrador» el documento pasará a estado <strong>Corregido</strong> (v{(versionEditando ?? 1) + 1}) y podrá reenviarse a revisión desde la Bandeja.
        </div>
      )}

      {(contextoContinuidad || continuidadOrigen) && vistaActiva === 'EDITOR' && (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-xs text-indigo-950 space-y-1">
          <p className="font-bold">
            Continuidad formal:{' '}
            {continuidadOrigen?.tipoRelacion === 'SOLICITUD_INFO_COMPLEMENTARIA'
              ? 'Solicitud de información complementaria'
              : continuidadOrigen?.tipoRelacion === 'SUBSANACION'
                ? 'Respuesta a solicitud de información complementaria'
                : continuidadOrigen?.tipoRelacion === 'DERIVACION_SUSTENTADA'
                  ? 'Derivación institucional sustentada'
                  : 'Respuesta formal a comunicación recibida'}
          </p>
          {contextoContinuidad && (
            <p>
              <strong>Documento original:</strong> {contextoContinuidad.comunicacionOrigen.tipoNombre}{' '}
              {contextoContinuidad.comunicacionOrigen.numeroOficial ? `· ${contextoContinuidad.comunicacionOrigen.numeroOficial}` : ''} —{' '}
              <em>{contextoContinuidad.comunicacionOrigen.asunto}</em> ·{' '}
              <strong>Remitente:</strong> {contextoContinuidad.comunicacionOrigen.areaEmisoraNombre} ({contextoContinuidad.comunicacionOrigen.enviadoPorNombre})
            </p>
          )}
          <p className="text-[11px] text-indigo-800">
            Mientras este documento permanezca en borrador, la comunicación original no se marca como respondida ni modificada; la vinculación formal se registra al confirmar y enviar.
          </p>
        </div>
      )}

      {vistaActiva === 'BANDEJA' && (
        <BandejaDocumentalPanel
          plantillas={plantillas.map((p) => ({ codigo: p.codigo, nombre: p.nombre }))}
          onEditarDocumento={(doc) => cargarBorradorEnEditor(doc)}
          onCambiosExternos={() => void cargarTodo()}
        />
      )}

      {vistaActiva === 'PLANTILLAS' && <PlantillasVersionesPanel />}

      {vistaActiva === 'EDITOR' && (
      <div className="grid min-w-0 gap-4 lg:grid-cols-12">
        {/* Columna izquierda: formulario y editor profesional */}
        <section className="min-w-0 space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-7">
          {/* SECCIÓN 1: Datos documentales y selección de plantilla */}
          <div className="space-y-3 border-b border-slate-200 pb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900">
                1. Datos documentales y tipo de documento
              </h2>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setMostrarMargenes((v) => !v)}
                  className="text-xs font-semibold text-slate-600 underline cursor-pointer"
                >
                  {mostrarMargenes ? 'Ocultar márgenes PDF' : 'Márgenes A4 (mm)'}
                </button>
                {documentoEditandoId && (
                  <button
                    type="button"
                    onClick={limpiarEditor}
                    className="text-xs font-semibold text-[#006EC7] underline cursor-pointer"
                  >
                    Nuevo documento limpio
                  </button>
                )}
              </div>
            </div>

            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              <label className="block min-w-0 text-sm font-medium text-slate-700 sm:col-span-2">
                <span>Tipo documental</span>
                <select
                  aria-label="Tipo documental"
                  value={tipoCodigo}
                  onChange={(e) => cambiarTipoDocumental(e.target.value)}
                  className="mt-1 block w-full min-w-0 max-w-full truncate rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {expedienteBloqueado && otrasPlantillas.length > 0 ? (
                    <>
                      <optgroup label="Plantillas sugeridas para este trámite">
                        {plantillasSugeridas.map((p) => (
                          <option key={p.codigo} value={p.codigo}>
                            {p.nombre}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="Otros documentos de sustento autorizados">
                        {otrasPlantillas.map((p) => (
                          <option key={p.codigo} value={p.codigo}>
                            {p.nombre}
                          </option>
                        ))}
                      </optgroup>
                    </>
                  ) : (
                    plantillas.map((p) => (
                      <option key={p.codigo} value={p.codigo}>
                        {p.nombre}
                      </option>
                    ))
                  )}
                </select>
              </label>

              {plantillaActual && (
                <div className="space-y-1 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-700 sm:col-span-2">
                  <p>{plantillaActual.descripcion}</p>
                  <p className="text-slate-600">
                    <span className="font-semibold text-amber-800">Formato preliminar pendiente de aprobación oficial</span>
                    {plantillaActual.autoridad && (
                      <>
                        {' · '}
                        <strong>Modalidad:</strong>{' '}
                        {plantillaActual.autoridad.requiereFirmaDigital
                          ? `Requiere firma digital (${plantillaActual.autoridad.descripcionAutoridad})`
                          : 'Registro operativo con cuenta autenticada (sin firma digital obligatoria)'}
                      </>
                    )}
                  </p>
                </div>
              )}

              {mostrarMargenes && (
                <div className="grid grid-cols-2 gap-2 rounded-lg border border-blue-100 bg-blue-50/60 p-3 text-xs sm:col-span-2 sm:grid-cols-4">
                  {(['superior', 'inferior', 'izquierdo', 'derecho'] as const).map((lado) => (
                    <label key={lado} className="block text-slate-700">
                      <span className="capitalize">Margen {lado} (mm)</span>
                      <input
                        type="number"
                        min={12}
                        max={40}
                        value={margenesMm[lado]}
                        onChange={(e) => {
                          const v = Math.min(40, Math.max(12, Number(e.target.value) || 25));
                          setMargenesMm((prev) => ({ ...prev, [lado]: v }));
                          marcarCambio();
                        }}
                        className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      />
                    </label>
                  ))}
                </div>
              )}

              <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-2.5 text-xs sm:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-blue-950">Contexto documental:</span>
                  {expedienteBloqueado ? (
                    <span className="rounded-full border border-indigo-300 bg-indigo-100 px-2.5 py-0.5 font-semibold text-indigo-900">
                      Vinculado al expediente {cutReferencia || contexto?.expediente?.cut || expedienteVinculadoId} (bloqueado)
                    </span>
                  ) : (
                    <select
                      aria-label="Contexto documental"
                      value={contextoDocumental}
                      onChange={(e) => {
                        const val = e.target.value as 'COMUNICACION_INTERNA' | 'VINCULADO_TRAMITE' | 'COMUNICACION_EXTERNA';
                        setContextoDocumental(val);
                        if (val === 'COMUNICACION_EXTERNA') {
                          setTipoDestinatario('EXTERNO');
                        } else if (val === 'COMUNICACION_INTERNA' && tipoDestinatario === 'EXTERNO') {
                          setTipoDestinatario('INTERNO');
                        }
                        if (val !== 'VINCULADO_TRAMITE') {
                          setExpedienteVinculadoId(null);
                          setCutReferencia('');
                        }
                        marcarCambio();
                      }}
                      className="rounded border border-blue-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800"
                    >
                      <option value="COMUNICACION_INTERNA">Comunicación interna (sin expediente obligatorio)</option>
                      <option value="VINCULADO_TRAMITE">Vinculado a trámite / expediente (con CUT)</option>
                      <option value="COMUNICACION_EXTERNA">Comunicación externa (entidad externa)</option>
                    </select>
                  )}
                </div>
                {contexto?.expediente && (
                  <div className="mt-2 grid gap-2 rounded-lg border border-indigo-200 bg-white/95 p-2.5 text-[11px] text-slate-700 sm:grid-cols-3">
                    <div>
                      <span className="block font-bold text-indigo-900">Solicitante del expediente</span>
                      <span>{contexto.expediente.solicitante}</span>
                    </div>
                    <div>
                      <span className="block font-bold text-slate-800">Beneficiario (solo si aplica)</span>
                      <span className="text-slate-600">
                        Consignar únicamente en constancias, certificados o resoluciones.
                      </span>
                    </div>
                    <div>
                      <span className="block font-bold text-slate-800">Destinatario institucional</span>
                      <span className="text-slate-600">
                        Seleccione la dependencia en la sección 2.
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <label className="block min-w-0 text-sm text-slate-700">
                <span>{expedienteBloqueado ? 'Expediente CUT vinculado (solo lectura)' : 'Expediente CUT (opcional)'}</span>
                <div className="mt-1 flex gap-2">
                  <input
                    type="text"
                    value={cutReferencia}
                    readOnly={expedienteBloqueado}
                    onChange={(e) => {
                      if (expedienteBloqueado) return;
                      setCutReferencia(e.target.value);
                      if (e.target.value.trim()) setContextoDocumental('VINCULADO_TRAMITE');
                      marcarCambio();
                    }}
                    placeholder={contextoDocumental === 'VINCULADO_TRAMITE' ? 'Ej. EXP-2026-000239' : 'Opcional (solo si corresponde a un trámite)'}
                    className={`min-w-0 flex-1 rounded-lg border px-3 py-2 text-sm ${
                      expedienteBloqueado ? 'border-slate-200 bg-slate-100 text-slate-700 cursor-not-allowed' : 'border-slate-300 bg-white'
                    }`}
                  />
                  {!expedienteBloqueado && (
                    <button
                      type="button"
                      onClick={() => void autocompletarPorCut()}
                      className="shrink-0 rounded-lg border border-slate-300 bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-200 cursor-pointer"
                    >
                      Cargar CUT
                    </button>
                  )}
                </div>
              </label>

              <label className="block min-w-0 text-sm text-slate-700">
                <span>Fecha del documento</span>
                <input
                  type="date"
                  value={fechaDocumento}
                  onChange={(e) => {
                    setFechaDocumento(e.target.value);
                    marcarCambio();
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </label>
            </div>
          </div>

          {/* SECCIÓN 2: Identificación institucional */}
          <div className="space-y-3 border-b border-slate-200 pb-4">
            <h2 className="text-base font-bold text-slate-900">
              {esPlantillaOperativaSimple
                ? '2. Solicitante y dependencia destinataria'
                : '2. Emisores, autoridades y destinatarios'}
            </h2>

            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              <label className="block min-w-0 text-sm text-slate-700">
                <span>{esPlantillaOperativaSimple ? 'Solicitante' : 'Redactor autenticado (no implica firma)'}</span>
                <input
                  type="text"
                  value={emisorNombre}
                  readOnly
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-700 cursor-not-allowed"
                />
              </label>

              <label className="block min-w-0 text-sm text-slate-700">
                <span>{esPlantillaOperativaSimple ? 'Cargo y dependencia del solicitante' : 'Dependencia y cargo del redactor'}</span>
                <input
                  type="text"
                  value={emisorCargo ? `${emisorCargo}${areaEmisoraCodigo ? ` (${areaEmisoraCodigo})` : ''}` : areaEmisoraCodigo}
                  readOnly
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-700 cursor-not-allowed"
                />
              </label>

              {!esPlantillaOperativaSimple && directorio && directorio.autoridades.length > 0 && (
                <>
                  <label className="block min-w-0 text-sm text-slate-700 sm:col-span-2">
                    <span>Autoridad emisora institucional</span>
                    <select
                      aria-label="Autoridad emisora"
                      value={autoridadEmisoraId}
                      onChange={(e) => {
                        setAutoridadEmisoraId(e.target.value);
                        marcarCambio();
                      }}
                      className="mt-1 block w-full min-w-0 max-w-full truncate rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      <option value="">Redactor actual como emisor ({contexto?.emisor.nombre ?? emisorNombre})</option>
                      {directorio.autoridades.map((a) => (
                        <option key={a.usuarioId} value={a.usuarioId}>
                          {autorizarEtiquetaAutoridad(a)}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="grid min-w-0 gap-3 sm:col-span-2 sm:grid-cols-3">
                    <label className="block min-w-0 text-xs text-slate-700">
                      <span>Revisor previo (opcional)</span>
                      <select
                        aria-label="Revisor previo"
                        value={revisorId}
                        onChange={(e) => {
                          setRevisorId(e.target.value);
                          marcarCambio();
                        }}
                        className="mt-1 block w-full min-w-0 max-w-full truncate rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                      >
                        <option value="">Sin asignar</option>
                        {directorio.autoridades.map((a) => (
                          <option key={a.usuarioId} value={a.usuarioId}>
                            {a.nombre} ({a.areaCodigo})
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block min-w-0 text-xs text-slate-700">
                      <span>Aprobador (opcional)</span>
                      <select
                        aria-label="Aprobador"
                        value={aprobadorId}
                        onChange={(e) => {
                          setAprobadorId(e.target.value);
                          marcarCambio();
                        }}
                        className="mt-1 block w-full min-w-0 max-w-full truncate rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                      >
                        <option value="">Sin asignar</option>
                        {directorio.autoridades.map((a) => (
                          <option key={a.usuarioId} value={a.usuarioId}>
                            {a.nombre} ({a.areaCodigo})
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block min-w-0 text-xs text-slate-700">
                      <span>Firmante competente (previsto)</span>
                      <select
                        aria-label="Firmante previsto"
                        value={firmanteId}
                        onChange={(e) => {
                          setFirmanteId(e.target.value);
                          marcarCambio();
                        }}
                        className="mt-1 block w-full min-w-0 max-w-full truncate rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                      >
                        <option value="">Según autoridad emisora</option>
                        {directorio.autoridades
                          .filter((a) => a.puedeFirmar)
                          .map((a) => (
                            <option key={a.usuarioId} value={a.usuarioId}>
                              {a.nombre} — {a.cargo}
                            </option>
                          ))}
                      </select>
                    </label>
                  </div>
                </>
              )}

              {areaEmisoraInfo?.alertaEstado && (
                <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 sm:col-span-2">
                  <strong>Aviso institucional (dependencia emisora):</strong> {areaEmisoraInfo.alertaEstado}
                </p>
              )}

              {/* Destinatarios: múltiples vs único */}
              {esPlantillaMultiple ? (
                <div className="space-y-2 sm:col-span-2">
                  <span className="block text-sm font-medium text-slate-700">
                    Destinatarios múltiples ({destinatariosMultiples.length} seleccionados, sin duplicados) *
                  </span>

                  <div className="flex flex-wrap gap-2">
                    {directorio && directorio.areas.length > 0 && (
                      <select
                        aria-label="Seleccionar unidad orgánica destinataria"
                        defaultValue=""
                        onChange={(e) => {
                          const area = directorio.areas.find((a) => a.codigo === e.target.value);
                          if (area) {
                            agregarDestinatarioMultiple(area.nombre);
                          }
                          e.target.value = '';
                        }}
                        className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="">+ Agregar dependencia ({directorio.areas.length} áreas)...</option>
                        {directorio.areas.map((a) => (
                          <option key={a.areaId} value={a.codigo}>
                            {a.nombre} ({a.codigo}) {a.esVacante ? '· Sin titular' : a.esUnipersonal ? '· Unipersonal' : ''}
                          </option>
                        ))}
                      </select>
                    )}

                    {permiteExterno && (
                      <div className="flex min-w-0 flex-1 gap-2">
                        <input
                          type="text"
                          value={destinatarioMultiNuevo}
                          onChange={(e) => setDestinatarioMultiNuevo(e.target.value)}
                          placeholder="Entidad externa (DREU, MINEDU, etc.)"
                          className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                        />
                        <button
                          type="button"
                          onClick={() => agregarDestinatarioMultiple(destinatarioMultiNuevo)}
                          className="shrink-0 rounded-lg border border-slate-300 bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-200 cursor-pointer"
                        >
                          Agregar
                        </button>
                      </div>
                    )}
                  </div>

                  {destinatariosMultiples.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {destinatariosMultiples.map((dest, idx) => (
                        <span
                          key={dest}
                          className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-900"
                        >
                          <span className="max-w-[260px] truncate">{dest}</span>
                          <button
                            type="button"
                            aria-label={`Quitar ${dest}`}
                            onClick={() => eliminarDestinatarioMultiple(idx)}
                            className="font-bold text-blue-700 hover:text-rose-700 cursor-pointer"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">
                      Seleccione dos o más dependencias (o entidades externas si la plantilla lo admite).
                    </p>
                  )}
                </div>
              ) : (
                <>
                  {permiteExterno && (
                    <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
                      <span className="text-xs font-semibold text-slate-600">Tipo de destinatario:</span>
                      <button
                        type="button"
                        onClick={() => {
                          setTipoDestinatario('INTERNO');
                          marcarCambio();
                        }}
                        className={`rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                          tipoDestinatario === 'INTERNO'
                            ? 'bg-[#006EC7] text-white'
                            : 'border border-slate-300 bg-white text-slate-700'
                        }`}
                      >
                        Interno (dependencia institucional)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTipoDestinatario('EXTERNO');
                          setDestinatarioAreaCodigo('');
                          marcarCambio();
                        }}
                        className={`rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                          tipoDestinatario === 'EXTERNO'
                            ? 'bg-[#006EC7] text-white'
                            : 'border border-slate-300 bg-white text-slate-700'
                        }`}
                      >
                        Externo / Interesado
                      </button>
                    </div>
                  )}

                  {tipoDestinatario === 'INTERNO' && directorio && directorio.areas.length > 0 && (
                    <label className="block min-w-0 text-sm text-slate-700 sm:col-span-2">
                      <span>Seleccionar dependencia destinataria ({directorio.areas.length} áreas)</span>
                      <select
                        aria-label="Dependencia destinataria"
                        value={destinatarioAreaCodigo}
                        onChange={(e) => seleccionarDestinatarioArea(e.target.value)}
                        className="mt-1 block w-full min-w-0 max-w-full truncate rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="">-- Seleccione una dependencia del organigrama institucional --</option>
                        {directorio.areas.map((a) => (
                          <option key={a.areaId} value={a.codigo}>
                            {a.nombre} ({a.codigo})
                            {a.programaCodigo ? ` · ${a.programaCodigo}` : ''}
                            {a.esVacante ? ' · Sin titular asignado' : a.esUnipersonal ? ' · Unipersonal' : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  {(areaDestinatarioInfo?.esVacante || areaDestinatarioInfo?.alertaEstado) && (
                    <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 sm:col-span-2">
                      <strong>Aviso institucional:</strong>{' '}
                      {areaDestinatarioInfo.esVacante
                        ? `${areaDestinatarioInfo.nombre} (${areaDestinatarioInfo.codigo}) se encuentra actualmente sin titular asignado. El documento se dirigirá directamente a la dependencia sin consignar un responsable inexistente.`
                        : areaDestinatarioInfo.alertaEstado}
                    </p>
                  )}

                  <label className="block min-w-0 text-sm text-slate-700">
                    <span>{obtenerCampo('destinatario')?.etiqueta ?? 'Destinatario / Dependencia'} *</span>
                    <input
                      type="text"
                      value={destinatario}
                      onChange={(e) => {
                        setDestinatario(e.target.value);
                        marcarCambio();
                      }}
                      placeholder={obtenerCampo('destinatario')?.placeholder ?? 'Ej. Secretaría Académica'}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </label>

                  <label className="block min-w-0 text-sm text-slate-700">
                    <span>
                      {obtenerCampo('cargoDestinatario')?.etiqueta ?? 'Responsable / Cargo del destinatario (opcional)'}
                    </span>
                    <input
                      type="text"
                      value={cargoDestinatario}
                      onChange={(e) => {
                        setCargoDestinatario(e.target.value);
                        marcarCambio();
                      }}
                      placeholder={
                        areaDestinatarioInfo?.esVacante
                          ? 'Sin titular vigente (se omite en el documento)'
                          : (obtenerCampo('cargoDestinatario')?.placeholder ?? 'Ej. Jefe de Área / Titular')
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </label>
                </>
              )}

              <label className="block min-w-0 text-sm text-slate-700 sm:col-span-2">
                <span>Asunto *</span>
                <input
                  type="text"
                  value={asunto}
                  onChange={(e) => {
                    setAsunto(e.target.value);
                    marcarCambio();
                  }}
                  placeholder="Indique el asunto concreto del documento"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </label>

              <label className="block min-w-0 text-sm text-slate-700 sm:col-span-2">
                <span>Referencia</span>
                <input
                  type="text"
                  value={referencia}
                  onChange={(e) => {
                    setReferencia(e.target.value);
                    marcarCambio();
                  }}
                  placeholder="Ej. Solicitud ingresada en Mesa de Partes / CUT"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </label>
            </div>
          </div>

          {/* SECCIÓN 3: Campos específicos de la plantilla */}
          {camposEspecificosPlantilla.length > 0 && (
            <div className="space-y-3 border-b border-slate-200 pb-4">
              <h2 className="text-base font-bold text-slate-900">
                3. Campos específicos de {plantillaActual?.nombre}
              </h2>
              <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                {camposEspecificosPlantilla.map((campo) => (
                  <label
                    key={campo.clave}
                    className={`block min-w-0 text-sm text-slate-700 ${
                      campo.tipo === 'textarea' || campo.tipo === 'lista' ? 'sm:col-span-2' : ''
                    }`}
                  >
                    <span>
                      {campo.etiqueta} {campo.obligatorio ? '*' : ''}
                    </span>
                    {campo.tipo === 'textarea' || campo.tipo === 'lista' ? (
                      <textarea
                        rows={2}
                        value={camposEspecificos[campo.clave] ?? ''}
                        onChange={(e) => {
                          setCamposEspecificos((prev) => ({ ...prev, [campo.clave]: e.target.value }));
                          marcarCambio();
                        }}
                        placeholder={campo.placeholder}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      />
                    ) : (
                      <input
                        type={campo.tipo === 'fecha' ? 'date' : 'text'}
                        value={camposEspecificos[campo.clave] ?? ''}
                        onChange={(e) => {
                          setCamposEspecificos((prev) => ({ ...prev, [campo.clave]: e.target.value }));
                          marcarCambio();
                        }}
                        placeholder={campo.placeholder}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      />
                    )}
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* SECCIÓN 4: Redacción profesional enriquecida */}
          <div className="space-y-3">
            <h2 className="text-base font-bold text-slate-900">
              {camposEspecificosPlantilla.length > 0 ? '4.' : '3.'} Redacción documental
            </h2>

            {obtenerCampo('antecedentes') && (
              <label className="block min-w-0 text-sm text-slate-700">
                <span>
                  {obtenerCampo('antecedentes')?.etiqueta} {obtenerCampo('antecedentes')?.obligatorio ? '*' : ''}
                </span>
                <textarea
                  rows={3}
                  value={antecedentes}
                  onChange={(e) => {
                    setAntecedentes(e.target.value);
                    marcarCambio();
                  }}
                  placeholder={obtenerCampo('antecedentes')?.placeholder}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </label>
            )}

            <EditorTextoEnriquecido
              label={obtenerCampo('cuerpo')?.etiqueta ?? 'Contenido principal'}
              value={cuerpo}
              onChange={(html) => {
                setCuerpo(html);
                marcarCambio();
              }}
              placeholder={obtenerCampo('cuerpo')?.placeholder ?? 'Redacte el cuerpo del documento institucional...'}
              disabled={ocupado}
            />

            {obtenerCampo('conclusiones') && (
              <label className="block min-w-0 text-sm text-slate-700">
                <span>
                  {obtenerCampo('conclusiones')?.etiqueta} {obtenerCampo('conclusiones')?.obligatorio ? '*' : ''}
                </span>
                <textarea
                  rows={3}
                  value={conclusiones}
                  onChange={(e) => {
                    setConclusiones(e.target.value);
                    marcarCambio();
                  }}
                  placeholder={obtenerCampo('conclusiones')?.placeholder}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </label>
            )}

            {['REQUERIMIENTO_MATERIALES', 'SOLICITUD_INTERNA', 'DOCUMENTO_ENTREGA', 'PAPELETA_ENTREGA', 'INFORME'].includes(
              tipoCodigo,
            ) && (
              <ItemsSolicitudEditorPanel
                items={itemsSolicitud}
                onChange={(nuevos) => {
                  setItemsSolicitud(nuevos);
                  marcarCambio();
                }}
                soloLectura={Boolean(estadoEditando && !['BORRADOR', 'OBSERVADO', 'CORREGIDO', 'APROBADO'].includes(estadoEditando))}
                obligatorio={tipoCodigo === 'REQUERIMIENTO_MATERIALES'}
              />
            )}

            {plantillaActual?.permiteAnexos && (
              <AdjuntosDocumentalesPanel
                documentoId={documentoEditandoId}
                soloLectura={Boolean(estadoEditando && !['BORRADOR', 'OBSERVADO', 'CORREGIDO', 'APROBADO'].includes(estadoEditando))}
              />
            )}

            {plantillaActual?.permiteAnexos && (
              <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <span className="block text-xs font-semibold text-slate-700">
                  Anexos referenciados ({anexos.length})
                </span>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={nuevoAnexo}
                    onChange={(e) => setNuevoAnexo(e.target.value)}
                    placeholder="Ej. Anexo 01 — Cuadro de calificaciones verificadas"
                    className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={agregarAnexo}
                    className="shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                  >
                    Añadir anexo
                  </button>
                </div>
                {anexos.length > 0 && (
                  <ul className="space-y-1 text-xs text-slate-700">
                    {anexos.map((a, idx) => (
                      <li key={a} className="flex items-center justify-between gap-2 rounded bg-white px-2.5 py-1 border border-slate-200">
                        <span className="truncate">{idx + 1}. {a}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setAnexos((prev) => prev.filter((_, i) => i !== idx));
                            marcarCambio();
                          }}
                          className="text-rose-700 font-semibold cursor-pointer"
                        >
                          Quitar
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* SECCIÓN 5: Acciones de borrador */}
          <div className="flex flex-wrap items-center gap-3 border-t border-slate-200 pt-4">
            <button
              type="button"
              disabled={ocupado}
              onClick={() => void generarVistaPreviaPdf()}
              className="rounded-lg bg-[#004D9E] px-4 py-2 text-sm font-bold text-white hover:bg-[#003B7A] disabled:opacity-50 cursor-pointer"
            >
              {ocupado ? 'Procesando...' : 'Vista previa PDF (Borrador)'}
            </button>
            <button
              type="button"
              disabled={ocupado}
              onClick={() => void guardarBorrador()}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              {documentoEditandoId ? 'Actualizar borrador' : 'Guardar borrador'}
            </button>
            {documentoEditandoId && (!estadoEditando || ['BORRADOR', 'CORREGIDO', 'APROBADO', 'FIRMADO'].includes(estadoEditando)) && (
              <button
                type="button"
                disabled={ocupado || cambiosSinGuardar}
                title={cambiosSinGuardar ? 'Guarde los cambios recientes antes de enviar.' : 'Confirmar y enviar documento institucional'}
                onClick={() => setModalEnvioAbierto(true)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                Confirmar y enviar comunicación
              </button>
            )}
          </div>
        </section>

        {/* Columna derecha: Vista previa PDF y Bandeja */}
        <section className="min-w-0 space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900">
              Vista previa del borrador PDF
            </h2>
            {pdfPreviewUrl && (
              <a
                href={pdfPreviewUrl}
                download={`Borrador_${tipoCodigo}.pdf`}
                className="text-xs font-semibold text-[#006EC7] underline"
              >
                Descargar borrador PDF
              </a>
            )}
          </div>

          {pdfPreviewUrl ? (
            <iframe
              title="Vista previa PDF borrador documental"
              src={pdfPreviewUrl}
              className="h-[540px] w-full rounded-lg border border-slate-300 bg-slate-50"
            />
          ) : (
            <div className="flex h-[220px] items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 p-5 text-center text-sm text-slate-500">
              Complete los campos obligatorios y pulse «Vista previa PDF (Borrador)» para visualizar el documento en formato A4.
            </div>
          )}

          <div className="border-t border-slate-200 pt-3">
            <h3 className="text-sm font-bold text-slate-900">
              {expedienteBloqueado
                ? `Documentos vinculados a este expediente (${documentosVisiblesBandejaLateral.length})`
                : `Documentos activos recientes (${documentosVisiblesBandejaLateral.length})`}
            </h3>
            {documentosVisiblesBandejaLateral.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">
                {expedienteBloqueado
                  ? 'Este expediente todavía no registra documentos elaborados.'
                  : 'No existen documentos activos registrados todavía.'}
              </p>
            ) : (
              <ul className="mt-2 max-h-72 space-y-2 overflow-y-auto">
                {documentosVisiblesBandejaLateral.map((d) => (
                  <li
                    key={`${d.fuente}-${d.documentoId}`}
                    className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">
                        {d.tipoNombre} · {d.numeroOficial ?? 'SIN NUMERACION OFICIAL'}
                      </span>
                      <span className="rounded border border-slate-300 bg-white px-2 py-0.5 font-semibold">
                        {d.estado} · v{d.version}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-slate-700">{d.asunto}</p>
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span>{d.cutReferencia ?? 'Sin CUT'} · {d.areaEmisoraCodigo}</span>
                      {!d.soloLecturaEditor && d.esBorrador && !d.numeroOficial && (
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => cargarBorradorEnEditor(d)}
                            className="font-semibold text-[#006EC7] underline cursor-pointer"
                          >
                            Editar borrador
                          </button>
                          <button
                            type="button"
                            disabled={ocupado}
                            onClick={() => void descartarBorradorPropio(d)}
                            className="font-semibold text-rose-700 underline cursor-pointer disabled:opacity-50"
                          >
                            Descartar borrador
                          </button>
                        </div>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
      )}
      {modalEnvioAbierto && documentoEditandoId && (
        <ModalEnvioComunicacion
          documento={{
            documentoId: documentoEditandoId,
            tipoCodigo,
            tipoNombre: plantillaActual?.nombre ?? tipoCodigo,
            asunto,
            estado: estadoEditando ?? 'BORRADOR',
            version: versionEditando ?? 1,
            destinatarioAreaCodigo: destinatarioAreaCodigo || null,
            expedienteId: expedienteVinculadoId,
            cutReferencia: cutReferencia || null,
          }}
          onCerrar={() => setModalEnvioAbierto(false)}
          onEnviado={() => {
            setModalEnvioAbierto(false);
            setAviso(
              continuidadOrigen
                ? 'Documento enviado y vinculado formalmente con la comunicación original.'
                : 'Documento enviado correctamente.',
            );
            void cargarTodo();
          }}
        />
      )}
    </main>
  );
}
