import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { esModoLaboratorio } from '../../config/env';
import { AlertTriangle, CheckCircle2, Clock, Eye, FileEdit, Loader2, RefreshCw } from 'lucide-react';
import { useAuthStore } from '../../stores/authStore';
import { ApiHttpError } from '../../types/api';
import {
  useObtenerMemorando,
  useCapacidadesMemorando,
  useActualizarMemorandoBorrador,
  usePrepararMemorandoParaFirma,
  useEstadoMecanismoFirma,
  useEvidenciaFirmaMemorando,
  usePrepararPaqueteFirmaDnie,
  useFirmarMemorandoLocalPades,
  useRegistrarContingenciaFirmaEscaneada,
  useRegistrarCancelacionFirma,
  useDetalleEntregaMemorando,
  useEmitirMemorandoOficial,
  useConfirmarRecepcionMemorando,
  useRegistrarAcuseMemorando,
  type ArticuloResolucionInstitucional,
  type ConstanciaEvidencia,
  type ContenidoEstructuradoDoc,
  type ContextoPreparacionFirmaMemorando,
  type DatosConstancia,
  type DatosInformeTecnico,
  type DatosOficio,
  type DatosPlantillaNsp,
  type DatosResolucionInstitucional,
  type OficioAnexo,
  type OficioReferenciaDoc,
  type ReferenciaAnexoInforme,
  type ReferenciaResolucionInstitucional,
  type SubtipoConstancia,
  type TipoResolucionInstitucional,
} from '../../services/memorandos.service';
import { useEstadoLectorUsbBit4id } from '../../components/firma/LectorDnieBit4idModal';
import {
  PanelCamposOficio,
  PanelFlujoOficio,
} from '../../components/documentos/PanelOficioInstitucional';
import {
  PanelCamposConstancia,
  PanelFlujoConstancia,
} from '../../components/documentos/PanelConstanciaInstitucional';
import {
  PanelCamposResolucion,
  PanelFlujoResolucion,
} from '../../components/documentos/PanelResolucionInstitucional';
import {
  LIMITACION_ACADEMICA_POR_DEFECTO,
  PanelCamposInformeTecnico,
  PanelFlujoInformeTecnico,
} from '../../components/documentos/PanelInformeTecnico';
import {
  useBuscarExpedientesPorCut,
  useCatalogoDocumentos,
  useConsolidarSinFirmaDocumento,
  useCrearDocumentoInstitucional,
  useReglasRespuestaDocumental,
  useUnidadesEmisoras,
  type VistaPreviaEnVivoPayload,
} from '../../services/motorDocumental.service';
import { ModalVistaPreviaPdf } from '../../components/documentos/ModalVistaPreviaPdf';
import {
  EditorDocumentalEnriquecido,
  eliminarTablasDeAst,
  textoPlanoAContenidoEstructurado,
} from '../../components/documentos/EditorDocumentalEnriquecido';
import { PanelVistaPreviaA4 } from '../../components/documentos/PanelVistaPreviaA4';

interface MetadatosTipoFormulario {
  tituloBase: string;
  labelRemitente: string;
  labelDestinatario: string;
  placeholderCargoEmisor: string;
  placeholderCargoDestino: string;
  placeholderAsunto: string;
  labelCuerpo: string;
  placeholderCuerpo: string;
  palabraCorto: string;
}

const METADATOS_POR_TIPO: Record<string, MetadatosTipoFormulario> = {
  MEM: {
    tituloBase: 'Memorando Institucional',
    labelRemitente: 'DE (Unidad / Remitente)',
    labelDestinatario: 'A (Unidad / Destinatario)',
    placeholderCargoEmisor: 'Cargo real del remitente en OrganiCore (opcional)',
    placeholderCargoDestino: 'Cargo real en unidad destinataria (opcional)',
    placeholderAsunto: 'Ej. Remisión de informe o coordinación interna',
    labelCuerpo: 'Cuerpo del Memorando',
    placeholderCuerpo: 'Por medio del presente me dirijo a usted a fin de...',
    palabraCorto: 'memorando',
  },
  INF: {
    tituloBase: 'Informe Institucional',
    labelRemitente: 'DE (Informante / Unidad Emisora)',
    labelDestinatario: 'A / PARA (Autoridad o Unidad Destinataria)',
    placeholderCargoEmisor: 'Cargo del responsable/especialista informante',
    placeholderCargoDestino: 'Autoridad o unidad destinataria del informe',
    placeholderAsunto: 'Ej. Informe técnico sobre evaluación y cumplimiento de requisitos',
    labelCuerpo: 'Contenido del Informe (Antecedentes, Análisis y Conclusiones)',
    placeholderCuerpo:
      'I. ANTECEDENTES:\n...\n\nII. ANÁLISIS:\n...\n\nIII. CONCLUSIONES Y RECOMENDACIONES:\n...',
    palabraCorto: 'informe',
  },
  PROV: {
    tituloBase: 'Proveído Institucional',
    labelRemitente: 'DE (Unidad en Custodia)',
    labelDestinatario: 'A (Unidad de Destino / Atención)',
    placeholderCargoEmisor: 'Cargo o rol real en custodia (opcional)',
    placeholderCargoDestino: 'Unidad orgánica o despacho destinatario (opcional)',
    placeholderAsunto: 'Ej. Proveído de pase y atención del expediente',
    labelCuerpo: 'Disposición / Proveído de Actuación',
    placeholderCuerpo:
      'Por disposición de la unidad en custodia, remítase el presente expediente para conocimiento, evaluación y atención correspondiente.',
    palabraCorto: 'proveído',
  },
  OFI: {
    tituloBase: 'Oficio Institucional',
    labelRemitente: 'DE (Unidad Emisora / Remitente)',
    labelDestinatario: 'DESTINATARIO (Cargo y Nombre)',
    placeholderCargoEmisor: 'Cargo del remitente en unidad emisora',
    placeholderCargoDestino: 'Cargo del destinatario (ej. Director Regional)',
    placeholderAsunto: 'Ej. Solicitud de información / Coordinación interinstitucional',
    labelCuerpo: 'Cuerpo del Oficio',
    placeholderCuerpo:
      'Tengo el agrado de dirigirme a usted para expresarle mi cordial saludo y, a la vez, solicitarle...',
    palabraCorto: 'oficio',
  },
  CONST: {
    tituloBase: 'Constancia Institucional',
    labelRemitente: 'UNIDAD RESPONSABLE / REMITENTE',
    labelDestinatario: 'SOLICITANTE / BENEFICIARIO',
    placeholderCargoEmisor: 'Cargo del funcionario que prepara el borrador',
    placeholderCargoDestino: 'Solitado por el beneficiario en el bloque de Constancia',
    placeholderAsunto: 'Ej. Constancia de No Adeudar — TUPA p4-fila-02',
    labelCuerpo: 'Texto Provisional de la Constancia',
    placeholderCuerpo:
      'Se deja constancia en borrador provisional de la preparación del documento sujeto a verificación por Tesorería, Biblioteca, Laboratorios y Dirección...',
    palabraCorto: 'constancia',
  },
  RES: {
    tituloBase: 'Resolución Institucional (Provisional)',
    labelRemitente: 'UNIDAD PROYECTISTA / REMITENTE',
    labelDestinatario: 'REVISIÓN PROVISIONAL',
    placeholderCargoEmisor: 'Cargo del proyectista en unidad orgánica',
    placeholderCargoDestino: 'Configurado en el bloque de Resolución Institucional',
    placeholderAsunto: 'Ej. Aprobación de lineamientos internos institucionales',
    labelCuerpo: 'Resumen Ejecutivo (opcional, generado desde Visto/Artículos)',
    placeholderCuerpo: 'Se genera automáticamente a partir de Visto, Considerandos y Artículos.',
    palabraCorto: 'resolución',
  },
};

function ordenarJsonCanonico(valor: unknown): unknown {
  if (Array.isArray(valor)) {
    return valor.map(ordenarJsonCanonico);
  }
  if (valor && typeof valor === 'object') {
    const ordenado: Record<string, unknown> = {};
    for (const k of Object.keys(valor as Record<string, unknown>).sort()) {
      const v = (valor as Record<string, unknown>)[k];
      if (v !== undefined) {
        ordenado[k] = ordenarJsonCanonico(v);
      }
    }
    return ordenado;
  }
  return valor;
}

function normalizarDatosResolucionSnapshot(
  raw: Partial<DatosResolucionInstitucional> | null | undefined,
  fallbackFecha: string,
): DatosResolucionInstitucional | null {
  if (!raw) return null;
  return {
    tipo_resolucion: raw.tipo_resolucion ?? 'DIRECTORAL_ADMINISTRATIVA',
    unidad_revision_area_id: raw.unidad_revision_area_id?.trim() || null,
    fecha_borrador: (raw.fecha_borrador ?? '').slice(0, 10) || fallbackFecha,
    vistos: (raw.vistos ?? '').trim(),
    considerandos: (raw.considerandos ?? []).map((c) => c.trim()).filter((c) => c.length > 0),
    articulos: (raw.articulos ?? []).map((a, idx) => ({
      numero: a.numero || idx + 1,
      titulo: a.titulo?.trim() || null,
      texto: (a.texto ?? '').trim(),
    })),
    disposiciones_finales: (raw.disposiciones_finales ?? [])
      .map((d) => d.trim())
      .filter((d) => d.length > 0),
    referencias_documentales: (raw.referencias_documentales ?? [])
      .map((r) => ({
        tipo: r.tipo?.trim() || null,
        numero: (r.numero ?? '').trim(),
        fecha: r.fecha?.trim() || null,
        descripcion: r.descripcion?.trim() || null,
      }))
      .filter((r) => r.numero.length >= 2),
    distribucion: (raw.distribucion ?? []).map((d) => d.trim()).filter((d) => d.length >= 2),
  };
}

function normalizarDatosInformeSnapshot(
  raw: Partial<DatosInformeTecnico> | null | undefined,
): DatosInformeTecnico {
  return {
    unidad_revision_area_id: (raw?.unidad_revision_area_id ?? '').trim() || null,
    procedimiento_codigo_ref: (raw?.procedimiento_codigo_ref ?? '').trim() || null,
    antecedentes: (raw?.antecedentes ?? '').trim(),
    documentos_evaluados: (raw?.documentos_evaluados ?? [])
      .map((d) => d.trim())
      .filter((d) => d.length >= 2),
    analisis_tecnico: (raw?.analisis_tecnico ?? '').trim(),
    observaciones_tecnicas: (raw?.observaciones_tecnicas ?? '').trim() || null,
    conclusiones: (raw?.conclusiones ?? '').trim(),
    recomendaciones: (raw?.recomendaciones ?? [])
      .map((r) => r.trim())
      .filter((r) => r.length >= 2),
    referencias_anexos: (raw?.referencias_anexos ?? [])
      .map((a) => ({
        tipo: (a.tipo ?? 'ANEXO').trim() || 'ANEXO',
        referencia: (a.referencia ?? '').trim(),
        descripcion: a.descripcion?.trim() || null,
      }))
      .filter((a) => a.referencia.length >= 2),
    limitacion_datos_academicos:
      (raw?.limitacion_datos_academicos ?? '').trim() || LIMITACION_ACADEMICA_POR_DEFECTO,
  };
}

function construirSnapshotFormulario(params: {
  tipoCodigo: string;
  plantillaCodigo: string;
  datosNsp: DatosPlantillaNsp | null;
  datosOficio: DatosOficio | null;
  datosConstancia: DatosConstancia | null;
  datosResolucion: DatosResolucionInstitucional | null;
  datosInforme: DatosInformeTecnico | null;
  areaEmisoraId: string;
  areaDestinatariaId: string;
  asunto: string;
  referencia: string;
  cuerpo: string;
  contenidoEstructurado: ContenidoEstructuradoDoc | null;
  remitenteCargo: string;
  remitenteNombre: string;
  destinatarioCargo: string;
  destinatarioNombre: string;
  expedienteId: string;
}): string {
  return JSON.stringify(
    ordenarJsonCanonico({
      tipoCodigo: params.tipoCodigo,
      plantillaCodigo: params.plantillaCodigo,
      datosNsp: params.datosNsp,
      datosOficio: params.datosOficio,
      datosConstancia: params.datosConstancia,
      datosResolucion: params.datosResolucion,
      datosInforme: params.datosInforme,
      areaEmisoraId: params.areaEmisoraId,
      areaDestinatariaId: params.areaDestinatariaId,
      asunto: params.asunto,
      referencia: params.referencia,
      cuerpo: params.cuerpo,
      contenidoEstructurado: params.contenidoEstructurado,
      remitenteCargo: params.remitenteCargo,
      remitenteNombre: params.remitenteNombre,
      destinatarioCargo: params.destinatarioCargo,
      destinatarioNombre: params.destinatarioNombre,
      expedienteId: params.expedienteId,
    }),
  );
}

export const EditarMemorandoPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { id } = useParams<{ id: string }>();
  const esEdicion = Boolean(id);
  const responderAId = !esEdicion ? (searchParams.get('responderA')?.trim() || '') : '';

  const usuario = useAuthStore((s) => s.usuario);

  const {
    data: memorandoExistente,
    isLoading: cargandoDoc,
    refetch: refetchMemorando,
  } = useObtenerMemorando(id);
  const { data: docOrigenRespuesta } = useObtenerMemorando(responderAId || undefined);
  const { data: reglaRespuestaData } = useReglasRespuestaDocumental(
    docOrigenRespuesta?.tipo_documental_codigo,
    Boolean(responderAId && docOrigenRespuesta?.tipo_documental_codigo),
  );
  const reglaRespuestaActiva = reglaRespuestaData?.regla ?? null;
  const respuestaPrellenadaRef = useRef<string>('');
  const crearMutation = useCrearDocumentoInstitucional();
  const actualizarMutation = useActualizarMemorandoBorrador(id ?? '');
  const prepararMutation = usePrepararMemorandoParaFirma(id ?? '');
  const consolidarMutation = useConsolidarSinFirmaDocumento(id ?? '');

  const { data: unidadesEmisorasData = [], isLoading: cargandoAreas } = useUnidadesEmisoras();

  // Form State
  const tipoInicialParam = (searchParams.get('tipo') || 'MEM').toUpperCase();
  const plantillaInicialParam = (searchParams.get('plantilla') || 'MEMORANDO_A4_V1').toUpperCase();
  const [tipoCodigo, setTipoCodigo] = useState<string>(tipoInicialParam);
  const [plantillaCodigo, setPlantillaCodigo] = useState<string>(plantillaInicialParam);
  const [nspProcedimientoTupa, setNspProcedimientoTupa] = useState<string>('');
  const [nspFechaCitacion, setNspFechaCitacion] = useState<string>('');
  const [nspHoraCitacion, setNspHoraCitacion] = useState<string>('');
  const [nspModalidadCitacion, setNspModalidadCitacion] = useState<string>('');
  const [nspObservacionComision, setNspObservacionComision] = useState<string>('');
  const [ofiTipoDestinatario, setOfiTipoDestinatario] = useState<'INTERNO' | 'EXTERNO'>('EXTERNO');
  const [ofiEntidadDestino, setOfiEntidadDestino] = useState<string>('');
  const [ofiDireccionDestino, setOfiDireccionDestino] = useState<string>('');
  const [ofiFechaDocumento, setOfiFechaDocumento] = useState<string>(
    new Date().toISOString().slice(0, 10),
  );
  const [ofiAnexos, setOfiAnexos] = useState<OficioAnexo[]>([]);
  const [ofiReferenciasDocs, setOfiReferenciasDocs] = useState<OficioReferenciaDoc[]>([]);
  const [constSubtipo, setConstSubtipo] = useState<SubtipoConstancia>('NO_ADEUDAR');
  const [constSolicitantePersonaId, setConstSolicitantePersonaId] = useState<string>('');
  const [constSolicitanteNombre, setConstSolicitanteNombre] = useState<string>('');
  const [constSolicitanteTipoDoc, setConstSolicitanteTipoDoc] = useState<string>('DNI');
  const [constSolicitanteNumDoc, setConstSolicitanteNumDoc] = useState<string>('');
  const [constProgramaEstudioId, setConstProgramaEstudioId] = useState<string>('');
  const [constProgramaEstudioNombre, setConstProgramaEstudioNombre] = useState<string>('');
  const [constMotivo, setConstMotivo] = useState<string>('');
  const [constFechaDocumento, setConstFechaDocumento] = useState<string>(
    new Date().toISOString().slice(0, 10),
  );
  const [constAutoridadCargo, setConstAutoridadCargo] = useState<string>(
    'Dirección General (pendiente confirmación oficial)',
  );
  const [constCodigoTupa, setConstCodigoTupa] = useState<string>(
    searchParams.get('tupaCodigo') || (tipoInicialParam === 'CONST' ? 'p4-fila-02' : ''),
  );
  const [constEvidencias, setConstEvidencias] = useState<ConstanciaEvidencia[]>([]);
  const [resTipoResolucion, setResTipoResolucion] =
    useState<TipoResolucionInstitucional>('DIRECTORAL_ADMINISTRATIVA');
  const [resUnidadRevisionAreaId, setResUnidadRevisionAreaId] = useState<string>('');
  const [resFechaBorrador, setResFechaBorrador] = useState<string>(
    new Date().toISOString().slice(0, 10),
  );
  const [resVistos, setResVistos] = useState<string>('');
  const [resConsiderandos, setResConsiderandos] = useState<string[]>([
    'Que, la institución requiere proyectar actos administrativos internos bajo trazabilidad documental controlada en SIGD.',
  ]);
  const [resArticulos, setResArticulos] = useState<ArticuloResolucionInstitucional[]>([
    {
      numero: 1,
      titulo: 'Objeto',
      texto: 'APROBAR la propuesta descrita en el presente proyecto de resolución.',
    },
  ]);
  const [resDisposicionesFinales, setResDisposicionesFinales] = useState<string[]>([]);
  const [resReferenciasDocs, setResReferenciasDocs] = useState<ReferenciaResolucionInstitucional[]>([]);
  const [resDistribucion, setResDistribucion] = useState<string[]>(['Archivo']);
  // Campos estructurados para Informes Técnicos de Atención (INF - Bloque 6A-1)
  const [infUnidadRevisionAreaId, setInfUnidadRevisionAreaId] = useState<string>('');
  const [infProcedimientoRef, setInfProcedimientoRef] = useState<string>(
    searchParams.get('procedimiento') || '',
  );
  const [infAntecedentes, setInfAntecedentes] = useState<string>('');
  const [infDocumentosEvaluados, setInfDocumentosEvaluados] = useState<string[]>([
    'Solicitud TUPA registrada y comprobante de pago verificado',
  ]);
  const [infAnalisisTecnico, setInfAnalisisTecnico] = useState<string>('');
  const [infObservaciones, setInfObservaciones] = useState<string>('');
  const [infConclusiones, setInfConclusiones] = useState<string>('');
  const [infRecomendaciones, setInfRecomendaciones] = useState<string[]>([
    'Registrar la actuación ATENDER en RutaDoc únicamente tras la conformidad de revisión independiente.',
  ]);
  const [infReferenciasAnexos, setInfReferenciasAnexos] = useState<ReferenciaAnexoInforme[]>([]);
  const [infLimitacionAcademica, setInfLimitacionAcademica] = useState<string>(
    LIMITACION_ACADEMICA_POR_DEFECTO,
  );
  const [areaEmisoraId, setAreaEmisoraId] = useState<string>('');
  const [areaDestinatariaId, setAreaDestinatariaId] = useState<string>('');
  const [asunto, setAsunto] = useState<string>('');
  const [referencia, setReferencia] = useState<string>('');
  const [remitenteCargo, setRemitenteCargo] = useState<string>('');
  const [remitenteNombre, setRemitenteNombre] = useState<string>('');
  const [destinatarioCargo, setDestinatarioCargo] = useState<string>('');
  const [destinatarioNombre, setDestinatarioNombre] = useState<string>('');
  const [cargoEmisorEditado, setCargoEmisorEditado] = useState<boolean>(false);
  const [destinatarioEditado, setDestinatarioEditado] = useState<boolean>(false);
  const [cuerpo, setCuerpo] = useState<string>('');
  const [contenidoEstructurado, setContenidoEstructurado] =
    useState<ContenidoEstructuradoDoc | null>(null);
  const [expedienteId, setExpedienteId] = useState<string>(searchParams.get('expedienteId') || '');
  const [expedienteCutLabel, setExpedienteCutLabel] = useState<string>(searchParams.get('cut') || '');
  const [busquedaCut, setBusquedaCut] = useState<string>(searchParams.get('cut') || '');

  // Estado de vista móvil, dirty tracking, recarga y conflicto 409
  const [panelMovilActivo, setPanelMovilActivo] = useState<'EDITOR' | 'PREVIEW'>('EDITOR');
  const [snapshotBase, setSnapshotBase] = useState<string>('');
  const [hidratadoVersion, setHidratadoVersion] = useState<number>(0);
  const [recargaNonce, setRecargaNonce] = useState<number>(0);
  const [conflictoConcurrencia, setConflictoConcurrencia] = useState<string | null>(null);
  const [ultimoGuardadoTs, setUltimoGuardadoTs] = useState<string | null>(null);
  const [modalSalidaPendiente, setModalSalidaPendiente] = useState<string | null>(null);
  const baseCreacionFijadaRef = useRef<boolean>(false);
  const docHidratadoIdRef = useRef<string | null>(null);
  const ultimoRecargaNonceRef = useRef<number>(0);
  const hayCambiosSinGuardarRef = useRef<boolean>(false);

  // Reiniciar estado de sincronización al cambiar entre documentos o abrir un borrador nuevo
  useEffect(() => {
    docHidratadoIdRef.current = null;
    baseCreacionFijadaRef.current = false;
    setSnapshotBase('');
    setErrorValidacion(null);
    setMensajeExito(null);
    setConflictoConcurrencia(null);
    setUltimoGuardadoTs(null);
    if (!id) {
      const hoy = new Date().toISOString().slice(0, 10);
      setTipoCodigo((searchParams.get('tipo') || 'MEM').toUpperCase());
      setPlantillaCodigo((searchParams.get('plantilla') || 'MEMORANDO_A4_V1').toUpperCase());
      setAreaDestinatariaId('');
      setAsunto('');
      setReferencia('');
      setCuerpo('');
      setContenidoEstructurado(null);
      setExpedienteId(searchParams.get('expedienteId') || '');
      setExpedienteCutLabel(searchParams.get('cut') || '');
      setBusquedaCut(searchParams.get('cut') || '');
      setResTipoResolucion('DIRECTORAL_ADMINISTRATIVA');
      setResUnidadRevisionAreaId('');
      setResFechaBorrador(hoy);
      setResVistos('');
      setResConsiderandos([
        'Que, la institución requiere proyectar actos administrativos internos bajo trazabilidad documental controlada en SIGD.',
      ]);
      setResArticulos([
        {
          numero: 1,
          titulo: 'Objeto',
          texto: 'APROBAR la propuesta descrita en el presente proyecto de resolución.',
        },
      ]);
      setResDisposicionesFinales([]);
      setResReferenciasDocs([]);
      setResDistribucion(['Archivo']);
      setInfUnidadRevisionAreaId('');
      setInfProcedimientoRef(searchParams.get('procedimiento') || '');
      setInfAntecedentes('');
      setInfDocumentosEvaluados([
        'Solicitud TUPA registrada y comprobante de pago verificado',
      ]);
      setInfAnalisisTecnico('');
      setInfObservaciones('');
      setInfConclusiones('');
      setInfRecomendaciones([
        'Registrar la actuación ATENDER en RutaDoc únicamente tras la conformidad de revisión independiente.',
      ]);
      setInfReferenciasAnexos([]);
      setInfLimitacionAcademica(LIMITACION_ACADEMICA_POR_DEFECTO);
    }
  }, [id, searchParams]);

  const estadoActual = memorandoExistente?.estado ?? 'BORRADOR';
  const esCongelado = esEdicion && estadoActual !== 'BORRADOR';
  const esFirmadoOEmitido = estadoActual === 'FIRMADO' || estadoActual === 'EMITIDO';

  const { data: catalogoData, isLoading: cargandoCatalogo } = useCatalogoDocumentos(areaEmisoraId || undefined);
  const todosTiposCatalogo = catalogoData?.tipos ?? [];
  const tiposPermitidosArea = todosTiposCatalogo.filter((t) => {
    const baseOk =
      t.es_operativo &&
      t.puede_redactar_en_area !== false &&
      (!['REQ_INT', 'CERT_ESTUDIOS'].includes(t.codigo) || t.codigo === tipoCodigo);
    if (!baseOk) return false;
    if (!esEdicion && reglaRespuestaActiva) {
      return reglaRespuestaActiva.tiposPermitidos.includes(t.codigo.toUpperCase());
    }
    return true;
  });
  const esOficio = (memorandoExistente?.tipo_documental_codigo ?? tipoCodigo).trim().toUpperCase() === 'OFI';
  const esConstancia = (memorandoExistente?.tipo_documental_codigo ?? tipoCodigo).trim().toUpperCase() === 'CONST';
  const esResolucion = (memorandoExistente?.tipo_documental_codigo ?? tipoCodigo).trim().toUpperCase() === 'RES';
  const esInforme = (memorandoExistente?.tipo_documental_codigo ?? tipoCodigo).trim().toUpperCase() === 'INF';
  const esOficioExterno = esOficio && ofiTipoDestinatario === 'EXTERNO';
  const sinAreaDestinatariaInterna = esOficioExterno || esConstancia || esResolucion;
  const datosInformePayload = useMemo<DatosInformeTecnico | null>(() => {
    if (!esInforme) return null;
    return normalizarDatosInformeSnapshot({
      unidad_revision_area_id: infUnidadRevisionAreaId,
      procedimiento_codigo_ref: infProcedimientoRef,
      antecedentes: infAntecedentes,
      documentos_evaluados: infDocumentosEvaluados,
      analisis_tecnico: infAnalisisTecnico,
      observaciones_tecnicas: infObservaciones,
      conclusiones: infConclusiones,
      recomendaciones: infRecomendaciones,
      referencias_anexos: infReferenciasAnexos,
      limitacion_datos_academicos: infLimitacionAcademica,
    });
  }, [
    esInforme,
    infUnidadRevisionAreaId,
    infProcedimientoRef,
    infAntecedentes,
    infDocumentosEvaluados,
    infAnalisisTecnico,
    infObservaciones,
    infConclusiones,
    infRecomendaciones,
    infReferenciasAnexos,
    infLimitacionAcademica,
  ]);
  const datosOficioPayload = useMemo<DatosOficio | null>(() => {
    if (!esOficio) return null;
    return {
      tipo_destinatario: ofiTipoDestinatario,
      destinatario_entidad:
        ofiTipoDestinatario === 'EXTERNO' ? ofiEntidadDestino.trim() || null : null,
      destinatario_direccion:
        ofiTipoDestinatario === 'EXTERNO' ? ofiDireccionDestino.trim() || null : null,
      anexos: ofiAnexos.filter((a) => a.descripcion.trim().length > 0),
      referencias_documentales: ofiReferenciasDocs.filter((r) => r.numero.trim().length > 0),
      fecha_documento: ofiFechaDocumento || new Date().toISOString().slice(0, 10),
    };
  }, [
    esOficio,
    ofiTipoDestinatario,
    ofiEntidadDestino,
    ofiDireccionDestino,
    ofiAnexos,
    ofiReferenciasDocs,
    ofiFechaDocumento,
  ]);
  const datosConstanciaPayload = useMemo<DatosConstancia | null>(() => {
    if (!esConstancia) return null;
    return {
      subtipo_constancia: constSubtipo,
      solicitante_persona_id: constSolicitantePersonaId.trim() || null,
      solicitante_nombre: constSolicitanteNombre.trim(),
      solicitante_tipo_doc: constSolicitanteTipoDoc.trim() || 'DNI',
      solicitante_num_doc: constSolicitanteNumDoc.trim(),
      programa_estudio_id: constProgramaEstudioId.trim() || null,
      programa_estudio_nombre: constProgramaEstudioNombre.trim() || null,
      motivo: constMotivo.trim(),
      fecha_documento: constFechaDocumento || new Date().toISOString().slice(0, 10),
      autoridad_validadora_cargo: constAutoridadCargo.trim() || null,
      codigo_procedimiento_tupa: constCodigoTupa.trim() || null,
      evidencias_adjuntas: constEvidencias.filter(
        (ev) => ev.tipo.trim().length >= 2 && ev.referencia.trim().length >= 2,
      ),
    };
  }, [
    esConstancia,
    constSubtipo,
    constSolicitantePersonaId,
    constSolicitanteNombre,
    constSolicitanteTipoDoc,
    constSolicitanteNumDoc,
    constProgramaEstudioId,
    constProgramaEstudioNombre,
    constMotivo,
    constFechaDocumento,
    constAutoridadCargo,
    constCodigoTupa,
    constEvidencias,
  ]);
  const datosResolucionPayload = useMemo<DatosResolucionInstitucional | null>(() => {
    if (!esResolucion) return null;
    return {
      tipo_resolucion: resTipoResolucion,
      unidad_revision_area_id: resUnidadRevisionAreaId.trim() || null,
      fecha_borrador: resFechaBorrador || new Date().toISOString().slice(0, 10),
      vistos: resVistos.trim(),
      considerandos: resConsiderandos.map((c) => c.trim()).filter((c) => c.length > 0),
      articulos: resArticulos.map((a, idx) => ({
        numero: a.numero || idx + 1,
        titulo: a.titulo?.trim() || null,
        texto: a.texto.trim(),
      })),
      disposiciones_finales: resDisposicionesFinales.map((d) => d.trim()).filter((d) => d.length > 0),
      referencias_documentales: resReferenciasDocs
        .map((r) => ({
          tipo: r.tipo?.trim() || null,
          numero: r.numero.trim(),
          fecha: r.fecha?.trim() || null,
          descripcion: r.descripcion?.trim() || null,
        }))
        .filter((r) => r.numero.length >= 2),
      distribucion: resDistribucion.map((d) => d.trim()).filter((d) => d.length >= 2),
    };
  }, [
    esResolucion,
    resTipoResolucion,
    resUnidadRevisionAreaId,
    resFechaBorrador,
    resVistos,
    resConsiderandos,
    resArticulos,
    resDisposicionesFinales,
    resReferenciasDocs,
    resDistribucion,
  ]);
  const tiposEnDiseno = todosTiposCatalogo.filter((t) => t.estado_implementacion === 'EN_DISENO');
  const tipoConfigActual =
    todosTiposCatalogo.find((t) => t.codigo === tipoCodigo) ?? null;
  const plantillasDisponibles = tipoConfigActual?.plantillas_disponibles ?? [];
  const plantillaEfectiva =
    tipoCodigo === 'MEM'
      ? plantillaCodigo
      : (tipoConfigActual?.plantilla_codigo ?? `${tipoCodigo}_A4_V1`);
  const plantillaConfigActual =
    plantillasDisponibles.find((p) => p.codigo === plantillaEfectiva) ??
    plantillasDisponibles[0] ??
    null;
  const esPlantillaNsp = tipoCodigo === 'MEM' && plantillaEfectiva === 'MEMORANDO_NSP_A4_V1';
  const datosNspPayload = useMemo<DatosPlantillaNsp | null>(() => {
    if (!esPlantillaNsp) return null;
    return {
      procedimiento_tupa: nspProcedimientoTupa.trim() || null,
      fecha_citacion: nspFechaCitacion.trim() || null,
      hora_citacion: nspHoraCitacion.trim() || null,
      modalidad_citacion: nspModalidadCitacion.trim() || null,
      observacion_comision: nspObservacionComision.trim() || null,
    };
  }, [
    esPlantillaNsp,
    nspProcedimientoTupa,
    nspFechaCitacion,
    nspHoraCitacion,
    nspModalidadCitacion,
    nspObservacionComision,
  ]);
  const firmaRequeridaDoc = tipoConfigActual ? tipoConfigActual.firma_requerida : tipoCodigo !== 'PROV';
  const esEntornoLabEditor =
    esModoLaboratorio() ||
    plantillaConfigActual?.laboratorio_solo === true ||
    tipoConfigActual?.subtitulo_pdf?.toUpperCase().includes('LABORATORIO') === true;
  const metaTipo = METADATOS_POR_TIPO[tipoCodigo] ?? METADATOS_POR_TIPO.MEM;
  const tipoSeleccionadoBloqueado = Boolean(
    !esEdicion &&
      !cargandoCatalogo &&
      tipoConfigActual &&
      (!tipoConfigActual.es_operativo || tipoConfigActual.puede_redactar_en_area === false),
  );

  const { data: resultadosExpediente = [] } = useBuscarExpedientesPorCut(
    busquedaCut,
    !esCongelado && busquedaCut.trim().length >= 2,
  );

  const [errorValidacion, setErrorValidacion] = useState<string | null>(null);
  const [mensajeExito, setMensajeExito] = useState<string | null>(null);
  const [modalPdfAbierto, setModalPdfAbierto] = useState<boolean>(false);
  const [mostrarContingenciaFirma, setMostrarContingenciaFirma] = useState<boolean>(false);
  const [pdfContingenciaB64, setPdfContingenciaB64] = useState<string | null>(null);
  const [nombreArchivoContingencia, setNombreArchivoContingencia] = useState<string | null>(null);
  const [motivoContingenciaFirma, setMotivoContingenciaFirma] = useState<string>('');

  // Confirmación de numeración e idempotencia
  const [modalConfirmarNumeracion, setModalConfirmarNumeracion] = useState<boolean>(false);
  const [claveIdempotenciaActiva, setClaveIdempotenciaActiva] = useState<string>('');
  const [confirmacionMarcada, setConfirmacionMarcada] = useState<boolean>(false);

  const { data: capacidades } = useCapacidadesMemorando({
    area_id: memorandoExistente?.area_emisora_id ?? (areaEmisoraId || undefined),
    documento_id: id,
  });

  const { data: estadoMecanismo } = useEstadoMecanismoFirma(
    esEdicion && !esOficio && !esConstancia && !esResolucion && estadoActual === 'PENDIENTE_FIRMA',
  );
  const firmarLocalPadesMutation = useFirmarMemorandoLocalPades(id ?? '');
  const { estadoUsb: estadoLectorLocal, verificandoUsb: verificandoLectorLocal } = useEstadoLectorUsbBit4id(
    4000,
    esEdicion &&
      !esOficio &&
      !esConstancia &&
      !esResolucion &&
      estadoActual === 'PENDIENTE_FIRMA' &&
      !firmarLocalPadesMutation.isPending,
  );
  const { data: evidenciaFirma, isError: errorEvidencia } = useEvidenciaFirmaMemorando(
    id,
    esEdicion && !esOficio && !esConstancia && !esResolucion && esFirmadoOEmitido,
  );
  const prepararPaqueteFirmaMutation = usePrepararPaqueteFirmaDnie(id ?? '');
  const registrarContingenciaMutation = useRegistrarContingenciaFirmaEscaneada(id ?? '');
  const registrarCancelacionMutation = useRegistrarCancelacionFirma(id ?? '');
  const emitirOficialMutation = useEmitirMemorandoOficial(id ?? '');
  const recepcionMutation = useConfirmarRecepcionMemorando(id ?? '');
  const acuseMutation = useRegistrarAcuseMemorando(id ?? '');
  const { data: capacidadesDestino } = useCapacidadesMemorando({
    area_id:
      esEdicion && !esOficio && !esConstancia && !esResolucion && estadoActual === 'EMITIDO'
        ? (memorandoExistente?.area_destinataria_id ?? undefined)
        : undefined,
  });
  const { data: detalleEntrega, isError: errorEntrega } = useDetalleEntregaMemorando(
    id,
    esEdicion && !esOficio && !esConstancia && !esResolucion && estadoActual === 'EMITIDO',
  );
  const [contextoFirmaDnie, setContextoFirmaDnie] =
    useState<ContextoPreparacionFirmaMemorando | null>(null);
  const [avisoFirmaDnie, setAvisoFirmaDnie] = useState<string | null>(null);
  const [observacionRecepcion, setObservacionRecepcion] = useState<string>('');

  // Unidades emisoras habilitadas para el actor y todas las unidades destino vigentes
  const unidadesEmisorasHabilitadas = unidadesEmisorasData.filter((u) => u.actor_habilitado_emisor);
  const unidadEmisoraSeleccionada =
    unidadesEmisorasData.find((u) => u.area_id === areaEmisoraId) ?? null;
  const unidadDestinatariaSeleccionada =
    unidadesEmisorasData.find((u) => u.area_id === areaDestinatariaId) ?? null;

  // Prellenar datos reales de OrganiCore al crear (sin inventar cargos ni jefaturas)
  useEffect(() => {
    if (!esEdicion && usuario && unidadesEmisorasData.length > 0 && !areaEmisoraId) {
      const areaParam = searchParams.get('areaEmisoraId');
      const habilitadas = unidadesEmisorasData.filter((u) => u.actor_habilitado_emisor);
      const areaDefecto =
        (areaParam && unidadesEmisorasData.some((u) => u.area_id === areaParam) ? areaParam : '') ||
        habilitadas.find((u) => u.area_id === usuario.areaId)?.area_id ||
        habilitadas[0]?.area_id ||
        usuario.areaId ||
        '';

      setAreaEmisoraId(areaDefecto);
      if (!areaDestinatariaId) {
        const destinoDefecto =
          unidadesEmisorasData.find((u) => u.area_id !== areaDefecto && u.codigo === 'DIR')?.area_id ||
          unidadesEmisorasData.find((u) => u.area_id !== areaDefecto)?.area_id ||
          '';
        setAreaDestinatariaId(destinoDefecto);
      }
      setRemitenteNombre(usuario.nombreCompleto || '');
    }
  }, [esEdicion, usuario, unidadesEmisorasData, areaEmisoraId, areaDestinatariaId, searchParams]);

  // Sincronizar cargo real del actor desde OrganiCore al seleccionar unidad emisora (solo si no fue editado manualmente)
  useEffect(() => {
    if (!esEdicion && !cargoEmisorEditado && unidadEmisoraSeleccionada) {
      setRemitenteCargo(unidadEmisoraSeleccionada.cargo_actor_actual ?? '');
    }
  }, [esEdicion, cargoEmisorEditado, unidadEmisoraSeleccionada]);

  // Sincronizar titular real del área destinataria desde OrganiCore (sin inventar jefes)
  useEffect(() => {
    if (!esEdicion && !sinAreaDestinatariaInterna && !destinatarioEditado && unidadDestinatariaSeleccionada) {
      const resp = unidadDestinatariaSeleccionada.responsable_oficial_vigente;
      setDestinatarioCargo(resp?.cargo ?? '');
      setDestinatarioNombre(resp?.nombre_completo ?? '');
    }
  }, [esEdicion, sinAreaDestinatariaInterna, destinatarioEditado, unidadDestinatariaSeleccionada]);

  // Autocompletar datos reales del expediente TUPA cuando se abre una Constancia desde un expediente
  useEffect(() => {
    if (esEdicion || !esConstancia || !expedienteId || resultadosExpediente.length === 0) return;
    const exp = resultadosExpediente.find((r) => r.expediente_id === expedienteId);
    if (!exp) return;
    if (exp.solicitante_persona_id && !constSolicitantePersonaId) setConstSolicitantePersonaId(exp.solicitante_persona_id);
    if (exp.solicitante_nombre && !constSolicitanteNombre) setConstSolicitanteNombre(exp.solicitante_nombre);
    if (exp.solicitante_dni && !constSolicitanteNumDoc) setConstSolicitanteNumDoc(exp.solicitante_dni);
    if (exp.programa_estudio_id && !constProgramaEstudioId) {
      setConstProgramaEstudioId(exp.programa_estudio_id);
      setConstProgramaEstudioNombre(exp.programa_estudio_nombre ?? '');
    }
    if (exp.tupa_codigo && !constCodigoTupa) setConstCodigoTupa(exp.tupa_codigo);
    if (exp.tupa_denominacion && !constMotivo) setConstMotivo(exp.tupa_denominacion);
  }, [
    esEdicion,
    esConstancia,
    expedienteId,
    resultadosExpediente,
    constSolicitantePersonaId,
    constSolicitanteNombre,
    constSolicitanteNumDoc,
    constProgramaEstudioId,
    constCodigoTupa,
    constMotivo,
  ]);

  // Prellenar respuesta tipificada cuando se accede desde "Responder" (?responderA=<uuid>)
  useEffect(() => {
    if (esEdicion || !responderAId || !docOrigenRespuesta || !reglaRespuestaActiva) return;
    if (respuestaPrellenadaRef.current === docOrigenRespuesta.documento_interno_id) return;
    respuestaPrellenadaRef.current = docOrigenRespuesta.documento_interno_id;

    const tipoRec = reglaRespuestaActiva.tipoRecomendado.toUpperCase();
    setTipoCodigo(tipoRec);
    setPlantillaCodigo(tipoRec === 'MEM' ? 'MEMORANDO_A4_V1' : `${tipoRec}_A4_V1`);

    const numRef =
      docOrigenRespuesta.numero_documento?.trim() ||
      `${docOrigenRespuesta.tipo_documental_codigo} (${docOrigenRespuesta.documento_interno_id.slice(0, 8)})`;
    setReferencia((prev) => prev.trim() || numRef);
    setAsunto((prev) => prev.trim() || `${reglaRespuestaActiva.prefijoAsunto} ${numRef}: ${docOrigenRespuesta.asunto}`.slice(0, 240));
    if (reglaRespuestaActiva.plantillaCuerpo) {
      setCuerpo((prev) => prev.trim() || reglaRespuestaActiva.plantillaCuerpo);
    }
    if (docOrigenRespuesta.area_emisora_id) {
      setAreaDestinatariaId((prev) => prev || docOrigenRespuesta.area_emisora_id || '');
    }
    if (docOrigenRespuesta.expediente_id) {
      setExpedienteId((prev) => prev || docOrigenRespuesta.expediente_id || '');
      if (docOrigenRespuesta.expediente_cut) {
        setExpedienteCutLabel((prev) => prev || docOrigenRespuesta.expediente_cut || '');
      }
    }
    if (tipoRec === 'INF' && docOrigenRespuesta.asunto) {
      setInfAntecedentes(
        (prev) =>
          prev.trim() ||
          `Mediante ${numRef}, emitido por ${docOrigenRespuesta.area_emisora_nombre ?? docOrigenRespuesta.area_emisora_codigo}, se solicitó atención respecto a: ${docOrigenRespuesta.asunto}.`,
      );
      setInfDocumentosEvaluados((prev) =>
        prev.includes(numRef) ? prev : [numRef, ...prev.filter((d) => !d.includes('Solicitud TUPA'))],
      );
    }
  }, [esEdicion, responderAId, docOrigenRespuesta, reglaRespuestaActiva]);

  // Ajustar tipo automáticamente en creación si cambia el área y el tipo actual no está permitido
  useEffect(() => {
    if (
      !esEdicion &&
      !cargandoCatalogo &&
      tiposPermitidosArea.length > 0 &&
      !tiposPermitidosArea.some((t) => t.codigo === tipoCodigo) &&
      (!tipoConfigActual || tipoConfigActual.estado_implementacion !== 'EN_DISENO')
    ) {
      setTipoCodigo(tiposPermitidosArea[0].codigo);
    }
  }, [esEdicion, cargandoCatalogo, tiposPermitidosArea, tipoCodigo, tipoConfigActual]);

  // Cargar datos existentes en modo edición/consulta
  useEffect(() => {
    if (memorandoExistente) {
      const esMismoDoc = docHidratadoIdRef.current === memorandoExistente.documento_interno_id;
      const esRecargaForzada = recargaNonce !== ultimoRecargaNonceRef.current;
      if (esMismoDoc && !esRecargaForzada && hayCambiosSinGuardarRef.current) {
        return;
      }
      docHidratadoIdRef.current = memorandoExistente.documento_interno_id;
      ultimoRecargaNonceRef.current = recargaNonce;

      const codTipo = memorandoExistente.tipo_documental_codigo || 'MEM';
      const codPlantilla = (memorandoExistente.plantilla_codigo || 'MEMORANDO_A4_V1').toUpperCase();
      const nspExistente = memorandoExistente.datos_nsp ?? null;
      const astCargado =
        memorandoExistente.contenido_estructurado ??
        textoPlanoAContenidoEstructurado(memorandoExistente.cuerpo ?? '');
      const fechaCreacionFallback =
        memorandoExistente.creado_en?.slice(0, 10) ?? new Date().toISOString().slice(0, 10);
      setTipoCodigo(codTipo);
      setPlantillaCodigo(codPlantilla);
      setNspProcedimientoTupa(nspExistente?.procedimiento_tupa ?? '');
      setNspFechaCitacion(nspExistente?.fecha_citacion ?? '');
      setNspHoraCitacion(nspExistente?.hora_citacion ?? '');
      setNspModalidadCitacion(nspExistente?.modalidad_citacion ?? '');
      setNspObservacionComision(nspExistente?.observacion_comision ?? '');
      const ofiDet = memorandoExistente.oficio_detalle ?? null;
      const ofiDatos = memorandoExistente.datos_oficio ?? null;
      const ofiTipoDest =
        ofiDet?.tipo_destinatario ??
        ofiDatos?.tipo_destinatario ??
        (memorandoExistente.area_destinataria_id ? 'INTERNO' : 'EXTERNO');
      const ofiFecha = ofiDet?.fecha_documento ?? ofiDatos?.fecha_documento ?? fechaCreacionFallback;
      const ofiAnexosCargados = (ofiDet?.anexos ?? ofiDatos?.anexos ?? []).filter(
        (a) => a.descripcion.trim().length > 0,
      );
      const ofiRefsCargadas = (
        ofiDet?.referencias_documentales ??
        ofiDatos?.referencias_documentales ??
        []
      ).filter((r) => r.numero.trim().length > 0);
      setOfiTipoDestinatario(ofiTipoDest);
      setOfiEntidadDestino(ofiDet?.destinatario_entidad ?? ofiDatos?.destinatario_entidad ?? '');
      setOfiDireccionDestino(ofiDet?.destinatario_direccion ?? ofiDatos?.destinatario_direccion ?? '');
      setOfiFechaDocumento(ofiFecha);
      setOfiAnexos(ofiAnexosCargados);
      setOfiReferenciasDocs(ofiRefsCargadas);
      const cdDet = memorandoExistente.constancia_detalle ?? null;
      const cdDatos = memorandoExistente.datos_constancia ?? null;
      const cdFecha = cdDet?.fecha_documento ?? cdDatos?.fecha_documento ?? fechaCreacionFallback;
      const cdEvidencias = (cdDet?.evidencias_adjuntas ?? cdDatos?.evidencias_adjuntas ?? []).filter(
        (ev) => ev.tipo.trim().length >= 2 && ev.referencia.trim().length >= 2,
      );
      setConstSubtipo(cdDet?.subtipo_constancia ?? cdDatos?.subtipo_constancia ?? 'NO_ADEUDAR');
      setConstSolicitantePersonaId(cdDet?.solicitante_persona_id ?? cdDatos?.solicitante_persona_id ?? '');
      setConstSolicitanteNombre(cdDet?.solicitante_nombre ?? cdDatos?.solicitante_nombre ?? '');
      setConstSolicitanteTipoDoc(cdDet?.solicitante_tipo_doc ?? cdDatos?.solicitante_tipo_doc ?? 'DNI');
      setConstSolicitanteNumDoc(cdDet?.solicitante_num_doc ?? cdDatos?.solicitante_num_doc ?? '');
      setConstProgramaEstudioId(cdDet?.programa_estudio_id ?? cdDatos?.programa_estudio_id ?? '');
      setConstProgramaEstudioNombre(cdDet?.programa_estudio_nombre ?? cdDatos?.programa_estudio_nombre ?? '');
      setConstMotivo(cdDet?.motivo ?? cdDatos?.motivo ?? '');
      setConstFechaDocumento(cdFecha);
      setConstAutoridadCargo(
        cdDet?.autoridad_validadora_cargo ??
          cdDatos?.autoridad_validadora_cargo ??
          'Dirección General (pendiente confirmación oficial)',
      );
      setConstCodigoTupa(cdDet?.codigo_procedimiento_tupa ?? cdDatos?.codigo_procedimiento_tupa ?? '');
      setConstEvidencias(cdEvidencias);
      const resDet = memorandoExistente.resolucion_detalle ?? null;
      const resDatos = memorandoExistente.datos_resolucion ?? null;
      const resNorm =
        codTipo === 'RES'
          ? normalizarDatosResolucionSnapshot(resDet ?? resDatos, fechaCreacionFallback)
          : null;
      setResTipoResolucion(resNorm?.tipo_resolucion ?? 'DIRECTORAL_ADMINISTRATIVA');
      setResUnidadRevisionAreaId(resNorm?.unidad_revision_area_id ?? '');
      setResFechaBorrador(resNorm?.fecha_borrador ?? fechaCreacionFallback);
      setResVistos(resNorm?.vistos ?? '');
      setResConsiderandos(
        resNorm?.considerandos.length
          ? resNorm.considerandos
          : ['Que, la institución requiere proyectar actos administrativos internos bajo trazabilidad documental controlada en SIGD.'],
      );
      setResArticulos(
        resNorm?.articulos.length ? resNorm.articulos : [{ numero: 1, titulo: 'Objeto', texto: '' }],
      );
      setResDisposicionesFinales(resNorm?.disposiciones_finales ?? []);
      setResReferenciasDocs(resNorm?.referencias_documentales ?? []);
      setResDistribucion(resNorm?.distribucion ?? []);
      const infDet = memorandoExistente.informe_detalle ?? null;
      const infDatos = memorandoExistente.datos_informe ?? null;
      const infNorm =
        codTipo === 'INF' ? normalizarDatosInformeSnapshot(infDet ?? infDatos) : null;
      setInfUnidadRevisionAreaId(infNorm?.unidad_revision_area_id ?? '');
      setInfProcedimientoRef(infNorm?.procedimiento_codigo_ref ?? '');
      setInfAntecedentes(infNorm?.antecedentes ?? '');
      setInfDocumentosEvaluados(
        infNorm?.documentos_evaluados.length
          ? infNorm.documentos_evaluados
          : ['Solicitud TUPA registrada y comprobante de pago verificado'],
      );
      setInfAnalisisTecnico(infNorm?.analisis_tecnico ?? '');
      setInfObservaciones(infNorm?.observaciones_tecnicas ?? '');
      setInfConclusiones(infNorm?.conclusiones ?? '');
      setInfRecomendaciones(
        infNorm?.recomendaciones.length
          ? infNorm.recomendaciones
          : ['Registrar la actuación ATENDER en RutaDoc únicamente tras la conformidad de revisión independiente.'],
      );
      setInfReferenciasAnexos(infNorm?.referencias_anexos ?? []);
      setInfLimitacionAcademica(infNorm?.limitacion_datos_academicos ?? LIMITACION_ACADEMICA_POR_DEFECTO);
      setAreaEmisoraId(memorandoExistente.area_emisora_id);
      setAreaDestinatariaId(memorandoExistente.area_destinataria_id ?? '');
      setAsunto(memorandoExistente.asunto);
      setReferencia(memorandoExistente.referencia ?? '');
      setCuerpo(memorandoExistente.cuerpo ?? '');
      setContenidoEstructurado(astCargado);
      setRemitenteCargo(memorandoExistente.remitente_cargo ?? '');
      setRemitenteNombre(memorandoExistente.remitente_nombre ?? '');
      setDestinatarioCargo(memorandoExistente.destinatario_cargo ?? '');
      setDestinatarioNombre(memorandoExistente.destinatario_nombre ?? '');
      setExpedienteId(memorandoExistente.expediente_id ?? '');
      setExpedienteCutLabel(memorandoExistente.expediente_cut ?? '');
      setBusquedaCut(memorandoExistente.expediente_cut ?? '');
      setConflictoConcurrencia(null);
      setSnapshotBase(
        construirSnapshotFormulario({
          tipoCodigo: codTipo,
          plantillaCodigo: codPlantilla,
          datosNsp:
            codTipo === 'MEM' && codPlantilla === 'MEMORANDO_NSP_A4_V1'
              ? {
                  procedimiento_tupa: (nspExistente?.procedimiento_tupa ?? '').trim() || null,
                  fecha_citacion: (nspExistente?.fecha_citacion ?? '').trim() || null,
                  hora_citacion: (nspExistente?.hora_citacion ?? '').trim() || null,
                  modalidad_citacion: (nspExistente?.modalidad_citacion ?? '').trim() || null,
                  observacion_comision: (nspExistente?.observacion_comision ?? '').trim() || null,
                }
              : null,
          datosOficio:
            codTipo === 'OFI'
              ? {
                  tipo_destinatario: ofiTipoDest,
                  destinatario_entidad:
                    ofiTipoDest === 'EXTERNO'
                      ? (ofiDet?.destinatario_entidad ?? ofiDatos?.destinatario_entidad ?? '').trim() || null
                      : null,
                  destinatario_direccion:
                    ofiTipoDest === 'EXTERNO'
                      ? (ofiDet?.destinatario_direccion ?? ofiDatos?.destinatario_direccion ?? '').trim() || null
                      : null,
                  anexos: ofiAnexosCargados,
                  referencias_documentales: ofiRefsCargadas,
                  fecha_documento: ofiFecha,
                }
              : null,
          datosConstancia:
            codTipo === 'CONST'
              ? {
                  subtipo_constancia: cdDet?.subtipo_constancia ?? cdDatos?.subtipo_constancia ?? 'NO_ADEUDAR',
                  solicitante_persona_id: (cdDet?.solicitante_persona_id ?? cdDatos?.solicitante_persona_id ?? '').trim() || null,
                  solicitante_nombre: (cdDet?.solicitante_nombre ?? cdDatos?.solicitante_nombre ?? '').trim(),
                  solicitante_tipo_doc: (cdDet?.solicitante_tipo_doc ?? cdDatos?.solicitante_tipo_doc ?? 'DNI').trim() || 'DNI',
                  solicitante_num_doc: (cdDet?.solicitante_num_doc ?? cdDatos?.solicitante_num_doc ?? '').trim(),
                  programa_estudio_id: (cdDet?.programa_estudio_id ?? cdDatos?.programa_estudio_id ?? '').trim() || null,
                  programa_estudio_nombre: (cdDet?.programa_estudio_nombre ?? cdDatos?.programa_estudio_nombre ?? '').trim() || null,
                  motivo: (cdDet?.motivo ?? cdDatos?.motivo ?? '').trim(),
                  fecha_documento: cdFecha,
                  autoridad_validadora_cargo:
                    (cdDet?.autoridad_validadora_cargo ??
                      cdDatos?.autoridad_validadora_cargo ??
                      'Dirección General (pendiente confirmación oficial)').trim() || null,
                  codigo_procedimiento_tupa: (cdDet?.codigo_procedimiento_tupa ?? cdDatos?.codigo_procedimiento_tupa ?? '').trim() || null,
                  evidencias_adjuntas: cdEvidencias,
                }
              : null,
          datosResolucion: resNorm,
          datosInforme: infNorm,
          areaEmisoraId: memorandoExistente.area_emisora_id,
          areaDestinatariaId: memorandoExistente.area_destinataria_id ?? '',
          asunto: memorandoExistente.asunto,
          referencia: memorandoExistente.referencia ?? '',
          cuerpo: memorandoExistente.cuerpo ?? '',
          contenidoEstructurado: astCargado,
          remitenteCargo: memorandoExistente.remitente_cargo ?? '',
          remitenteNombre: memorandoExistente.remitente_nombre ?? '',
          destinatarioCargo: memorandoExistente.destinatario_cargo ?? '',
          destinatarioNombre: memorandoExistente.destinatario_nombre ?? '',
          expedienteId: memorandoExistente.expediente_id ?? '',
        }),
      );
      setHidratadoVersion((v) => v + 1);
    }
  }, [memorandoExistente, recargaNonce]);

  // En modo creación, fijar baseline inicial luego del prellenado automático de OrganiCore
  useEffect(() => {
    if (esEdicion || baseCreacionFijadaRef.current || cargandoAreas || !areaEmisoraId) return;
    const t = window.setTimeout(() => {
      if (baseCreacionFijadaRef.current) return;
      baseCreacionFijadaRef.current = true;
      setSnapshotBase(
        construirSnapshotFormulario({
          tipoCodigo,
          plantillaCodigo: plantillaEfectiva,
          datosNsp: datosNspPayload,
          datosOficio: datosOficioPayload,
          datosConstancia: datosConstanciaPayload,
          datosResolucion: datosResolucionPayload,
          datosInforme: datosInformePayload,
          areaEmisoraId,
          areaDestinatariaId,
          asunto,
          referencia,
          cuerpo,
          contenidoEstructurado,
          remitenteCargo,
          remitenteNombre,
          destinatarioCargo,
          destinatarioNombre,
          expedienteId,
        }),
      );
    }, 120);
    return () => window.clearTimeout(t);
  }, [
    esEdicion,
    cargandoAreas,
    areaEmisoraId,
    areaDestinatariaId,
    tipoCodigo,
    plantillaEfectiva,
    datosNspPayload,
    datosOficioPayload,
    datosConstanciaPayload,
    datosResolucionPayload,
    datosInformePayload,
    asunto,
    referencia,
    cuerpo,
    contenidoEstructurado,
    remitenteCargo,
    remitenteNombre,
    destinatarioCargo,
    destinatarioNombre,
    expedienteId,
  ]);

  const snapshotActual = useMemo(
    () =>
      construirSnapshotFormulario({
        tipoCodigo,
        plantillaCodigo: plantillaEfectiva,
        datosNsp: datosNspPayload,
        datosOficio: datosOficioPayload,
        datosConstancia: datosConstanciaPayload,
        datosResolucion: datosResolucionPayload,
        datosInforme: datosInformePayload,
        areaEmisoraId,
        areaDestinatariaId,
        asunto,
        referencia,
        cuerpo,
        contenidoEstructurado,
        remitenteCargo,
        remitenteNombre,
        destinatarioCargo,
        destinatarioNombre,
        expedienteId,
      }),
    [
      tipoCodigo,
      plantillaEfectiva,
      datosNspPayload,
      datosOficioPayload,
      datosConstanciaPayload,
      datosResolucionPayload,
      datosInformePayload,
      areaEmisoraId,
      areaDestinatariaId,
      asunto,
      referencia,
      cuerpo,
      contenidoEstructurado,
      remitenteCargo,
      remitenteNombre,
      destinatarioCargo,
      destinatarioNombre,
      expedienteId,
    ],
  );

  const hayCambiosSinGuardar =
    !esCongelado && snapshotBase !== '' && snapshotActual !== snapshotBase;
  hayCambiosSinGuardarRef.current = hayCambiosSinGuardar;

  // Advertencia de navegador ante cierre/recarga con cambios sin guardar
  useEffect(() => {
    if (!hayCambiosSinGuardar) return;
    const onBeforeUnload = (ev: BeforeUnloadEvent) => {
      ev.preventDefault();
      ev.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hayCambiosSinGuardar]);

  const admiteTablasDocumento = tipoCodigo.trim().toUpperCase() !== 'PROV';

  const payloadVistaPrevia = useMemo<VistaPreviaEnVivoPayload | null>(() => {
    if (!areaEmisoraId) return null;
    return {
      documento_interno_id: esEdicion ? id ?? null : null,
      tipo_documental_codigo: tipoCodigo,
      plantilla_codigo: tipoCodigo === 'MEM' ? plantillaEfectiva : undefined,
      datos_nsp: datosNspPayload,
      datos_oficio: datosOficioPayload,
      datos_constancia: datosConstanciaPayload,
      datos_resolucion: datosResolucionPayload,
      datos_informe: datosInformePayload,
      area_emisora_id: areaEmisoraId,
      area_destinataria_id: sinAreaDestinatariaInterna ? null : (areaDestinatariaId || null),
      expediente_id: expedienteId.trim() || null,
      asunto,
      referencia: referencia.trim() || null,
      cuerpo,
      contenido_estructurado: admiteTablasDocumento
        ? contenidoEstructurado
        : contenidoEstructurado
          ? eliminarTablasDeAst(contenidoEstructurado)
          : null,
      remitente_cargo: remitenteCargo.trim() || null,
      remitente_nombre: remitenteNombre.trim() || null,
      destinatario_cargo: destinatarioCargo.trim() || null,
      destinatario_nombre: destinatarioNombre.trim() || null,
    };
  }, [
    esEdicion,
    id,
    tipoCodigo,
    plantillaEfectiva,
    datosNspPayload,
    datosOficioPayload,
    datosConstanciaPayload,
    datosResolucionPayload,
    datosInformePayload,
    areaEmisoraId,
    areaDestinatariaId,
    sinAreaDestinatariaInterna,
    expedienteId,
    asunto,
    referencia,
    cuerpo,
    contenidoEstructurado,
    admiteTablasDocumento,
    remitenteCargo,
    remitenteNombre,
    destinatarioCargo,
    destinatarioNombre,
  ]);

  const navegarConConfirmacion = (destino: string) => {
    if (hayCambiosSinGuardar) {
      setModalSalidaPendiente(destino);
      return;
    }
    navigate(destino);
  };

  const recargarVersionServidor = async () => {
    setConflictoConcurrencia(null);
    setErrorValidacion(null);
    await refetchMemorando();
    setRecargaNonce((n) => n + 1);
  };

  const handleGuardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (esCongelado) return;

    setErrorValidacion(null);
    setMensajeExito(null);
    setConflictoConcurrencia(null);

    if (tipoSeleccionadoBloqueado) {
      setErrorValidacion(
        `El tipo documental ${tipoCodigo} no está habilitado para redacción en esta unidad (${tipoConfigActual?.estado_implementacion ?? 'EN_DISENO'}).`,
      );
      return;
    }
    if (!areaEmisoraId) {
      setErrorValidacion('Debe seleccionar el área emisora.');
      return;
    }
    if (!sinAreaDestinatariaInterna) {
      if (!areaDestinatariaId) {
        setErrorValidacion('Debe seleccionar el área destinataria.');
        return;
      }
      if (areaEmisoraId === areaDestinatariaId) {
        setErrorValidacion('El área destinataria no puede ser la misma área emisora.');
        return;
      }
    } else if (esOficioExterno) {
      if (ofiEntidadDestino.trim().length < 3) {
        setErrorValidacion('Debe indicar la entidad u organización destinataria del oficio externo.');
        return;
      }
      if (destinatarioCargo.trim().length < 2 && destinatarioNombre.trim().length < 2) {
        setErrorValidacion('Debe indicar el cargo o nombre completo del destinatario externo del oficio.');
        return;
      }
    } else if (esConstancia) {
      if (constSolicitanteNombre.trim().length < 2) {
        setErrorValidacion('Debe indicar el nombre completo de la persona solicitante.');
        return;
      }
      if (constSolicitanteNumDoc.trim().length < 4) {
        setErrorValidacion('Debe indicar el número de documento de identidad del solicitante.');
        return;
      }
      if (constMotivo.trim().length < 4) {
        setErrorValidacion('Debe precisar el motivo de la constancia (mínimo 4 caracteres).');
        return;
      }
    } else if (esResolucion) {
      if (resVistos.trim().length < 10) {
        setErrorValidacion('La sección VISTO de la resolución debe tener al menos 10 caracteres.');
        return;
      }
      const consValidos = resConsiderandos.map((c) => c.trim()).filter((c) => c.length >= 10);
      if (consValidos.length === 0 || consValidos.length !== resConsiderandos.length) {
        setErrorValidacion('Todos los considerandos de la resolución deben tener al menos 10 caracteres.');
        return;
      }
      const artsInvalidos = resArticulos.some((a) => a.texto.trim().length < 10);
      if (resArticulos.length === 0 || artsInvalidos) {
        setErrorValidacion('Todos los artículos resolutivos deben tener al menos 10 caracteres.');
        return;
      }
    } else if (esInforme) {
      if (infAntecedentes.trim().length < 10) {
        setErrorValidacion('La sección de antecedentes del informe técnico debe tener al menos 10 caracteres.');
        return;
      }
      if ((datosInformePayload?.documentos_evaluados.length ?? 0) === 0) {
        setErrorValidacion('Debe detallar al menos un documento evaluado en el informe técnico.');
        return;
      }
      if (infAnalisisTecnico.trim().length < 15) {
        setErrorValidacion('El análisis técnico del informe debe tener al menos 15 caracteres.');
        return;
      }
      if (infConclusiones.trim().length < 10) {
        setErrorValidacion('Las conclusiones del informe técnico deben tener al menos 10 caracteres.');
        return;
      }
      if ((datosInformePayload?.recomendaciones.length ?? 0) === 0) {
        setErrorValidacion('Debe incluir al menos una recomendación en el informe técnico.');
        return;
      }
    }
    if (tipoConfigActual?.requiere_expediente && !expedienteId.trim()) {
      setErrorValidacion(
        `El tipo documental ${tipoCodigo} (${metaTipo.tituloBase}) requiere seleccionar un expediente por CUT.`,
      );
      return;
    }
    if (asunto.trim().length < 5) {
      setErrorValidacion('El asunto debe contener al menos 5 caracteres.');
      return;
    }
    const cuerpoParaGuardar = esResolucion
      ? (cuerpo.trim().length >= 10
          ? cuerpo.trim()
          : `ASUNTO: ${asunto.trim()}\nVISTO: ${resVistos.trim()}\nCONSIDERANDO: ${resConsiderandos[0]?.trim() ?? ''}\nSE RESUELVE: Artículo 1.- ${resArticulos[0]?.texto.trim() ?? ''}`)
      : esInforme
        ? (cuerpo.trim().length >= 10
            ? cuerpo.trim()
            : `ASUNTO: ${asunto.trim()}\nANTECEDENTES: ${infAntecedentes.trim()}\nANÁLISIS TÉCNICO: ${infAnalisisTecnico.trim()}\nCONCLUSIONES: ${infConclusiones.trim()}`)
        : cuerpo.trim();

    if (!esResolucion && !esInforme && cuerpoParaGuardar.length < 10) {
      setErrorValidacion(`El contenido del ${metaTipo.palabraCorto} debe contener al menos 10 caracteres.`);
      return;
    }

    const astEnviar = contenidoEstructurado
      ? (admiteTablasDocumento ? contenidoEstructurado : eliminarTablasDeAst(contenidoEstructurado))
      : textoPlanoAContenidoEstructurado(cuerpoParaGuardar);

    try {
      if (esEdicion && id) {
        const res = await actualizarMutation.mutateAsync({
          area_destinataria_id: sinAreaDestinatariaInterna ? null : areaDestinatariaId,
          asunto: asunto.trim(),
          referencia: referencia.trim() || null,
          cuerpo: cuerpoParaGuardar,
          contenido_estructurado: astEnviar,
          remitente_cargo: remitenteCargo.trim() || null,
          remitente_nombre: remitenteNombre.trim() || null,
          destinatario_cargo: destinatarioCargo.trim() || null,
          destinatario_nombre: destinatarioNombre.trim() || null,
          expediente_id: expedienteId.trim() || null,
          plantilla_codigo: tipoCodigo === 'MEM' ? plantillaEfectiva : undefined,
          datos_nsp: datosNspPayload,
          datos_oficio: esOficio ? datosOficioPayload : undefined,
          datos_constancia: esConstancia ? datosConstanciaPayload : undefined,
          datos_resolucion: esResolucion ? datosResolucionPayload : undefined,
          datos_informe: esInforme ? datosInformePayload : undefined,
          version_esperada: esResolucion
            ? (memorandoExistente?.resolucion_detalle?.version_documental ?? null)
            : esInforme
              ? (memorandoExistente?.informe_detalle?.version_documental ?? null)
              : undefined,
          sha256_esperado: memorandoExistente?.sha256_preliminar ?? null,
          actualizado_en_esperado: memorandoExistente?.actualizado_en ?? null,
        });
        const actAst = res.memorando.contenido_estructurado ?? astEnviar;
        const plantillaGuardada = (res.memorando.plantilla_codigo || plantillaEfectiva).toUpperCase();
        const cuerpoGuardado = res.memorando.cuerpo ?? cuerpoParaGuardar;
        const fechaFallbackGuardado =
          res.memorando.creado_en?.slice(0, 10) ?? resFechaBorrador ?? new Date().toISOString().slice(0, 10);
        const resGuardadoNorm = esResolucion
          ? normalizarDatosResolucionSnapshot(
              res.memorando.resolucion_detalle ?? res.memorando.datos_resolucion ?? datosResolucionPayload,
              fechaFallbackGuardado,
            )
          : null;
        if (esResolucion && resGuardadoNorm) {
          setResTipoResolucion(resGuardadoNorm.tipo_resolucion);
          setResUnidadRevisionAreaId(resGuardadoNorm.unidad_revision_area_id ?? '');
          setResFechaBorrador(resGuardadoNorm.fecha_borrador ?? fechaFallbackGuardado);
          setResVistos(resGuardadoNorm.vistos);
          setResConsiderandos(resGuardadoNorm.considerandos);
          setResArticulos(resGuardadoNorm.articulos);
          setResDisposicionesFinales(resGuardadoNorm.disposiciones_finales);
          setResReferenciasDocs(resGuardadoNorm.referencias_documentales);
          setResDistribucion(resGuardadoNorm.distribucion);
        }
        const infGuardadoNorm = esInforme
          ? normalizarDatosInformeSnapshot(
              res.memorando.informe_detalle ?? res.memorando.datos_informe ?? datosInformePayload,
            )
          : null;
        if (esInforme && infGuardadoNorm) {
          setInfUnidadRevisionAreaId(infGuardadoNorm.unidad_revision_area_id ?? '');
          setInfProcedimientoRef(infGuardadoNorm.procedimiento_codigo_ref ?? '');
          setInfAntecedentes(infGuardadoNorm.antecedentes);
          setInfDocumentosEvaluados(infGuardadoNorm.documentos_evaluados);
          setInfAnalisisTecnico(infGuardadoNorm.analisis_tecnico);
          setInfObservaciones(infGuardadoNorm.observaciones_tecnicas ?? '');
          setInfConclusiones(infGuardadoNorm.conclusiones);
          setInfRecomendaciones(infGuardadoNorm.recomendaciones);
          setInfReferenciasAnexos(infGuardadoNorm.referencias_anexos);
          setInfLimitacionAcademica(infGuardadoNorm.limitacion_datos_academicos ?? LIMITACION_ACADEMICA_POR_DEFECTO);
        }
        setPlantillaCodigo(plantillaGuardada);
        setCuerpo(cuerpoGuardado);
        setContenidoEstructurado(actAst);
        setAsunto(res.memorando.asunto);
        setReferencia(res.memorando.referencia ?? '');
        setAreaDestinatariaId(res.memorando.area_destinataria_id ?? '');
        setRemitenteCargo(res.memorando.remitente_cargo ?? '');
        setRemitenteNombre(res.memorando.remitente_nombre ?? '');
        setDestinatarioCargo(res.memorando.destinatario_cargo ?? '');
        setDestinatarioNombre(res.memorando.destinatario_nombre ?? '');
        setExpedienteId(res.memorando.expediente_id ?? '');
        setExpedienteCutLabel(res.memorando.expediente_cut ?? '');
        setSnapshotBase(
          construirSnapshotFormulario({
            tipoCodigo,
            plantillaCodigo: plantillaGuardada,
            datosNsp:
              tipoCodigo === 'MEM' && plantillaGuardada === 'MEMORANDO_NSP_A4_V1'
                ? (res.memorando.datos_nsp ?? datosNspPayload)
                : null,
            datosOficio: esOficio ? (res.memorando.datos_oficio ?? datosOficioPayload) : null,
            datosConstancia: esConstancia ? (res.memorando.datos_constancia ?? datosConstanciaPayload) : null,
            datosResolucion: resGuardadoNorm,
            datosInforme: infGuardadoNorm,
            areaEmisoraId,
            areaDestinatariaId: res.memorando.area_destinataria_id ?? '',
            asunto: res.memorando.asunto,
            referencia: res.memorando.referencia ?? '',
            cuerpo: cuerpoGuardado,
            contenidoEstructurado: actAst,
            remitenteCargo: res.memorando.remitente_cargo ?? '',
            remitenteNombre: res.memorando.remitente_nombre ?? '',
            destinatarioCargo: res.memorando.destinatario_cargo ?? '',
            destinatarioNombre: res.memorando.destinatario_nombre ?? '',
            expedienteId: res.memorando.expediente_id ?? '',
          }),
        );
        setUltimoGuardadoTs(
          new Date().toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' }),
        );
        setMensajeExito(`Borrador de ${metaTipo.palabraCorto} actualizado correctamente.`);
      } else {
        const res = await crearMutation.mutateAsync({
          tipo_documental_codigo: tipoCodigo,
          plantilla_codigo: tipoCodigo === 'MEM' ? plantillaEfectiva : undefined,
          datos_nsp: datosNspPayload,
          datos_oficio: esOficio ? datosOficioPayload : undefined,
          datos_constancia: esConstancia ? datosConstanciaPayload : undefined,
          datos_resolucion: esResolucion ? datosResolucionPayload : undefined,
          datos_informe: esInforme ? datosInformePayload : undefined,
          area_emisora_id: areaEmisoraId,
          area_destinataria_id: sinAreaDestinatariaInterna ? null : areaDestinatariaId,
          asunto: asunto.trim(),
          referencia: referencia.trim() || null,
          cuerpo: cuerpoParaGuardar,
          contenido_estructurado: astEnviar,
          remitente_cargo: remitenteCargo.trim() || null,
          remitente_nombre: remitenteNombre.trim() || null,
          destinatario_cargo: destinatarioCargo.trim() || null,
          destinatario_nombre: destinatarioNombre.trim() || null,
          expediente_id: expedienteId.trim() || null,
          ...(responderAId ? { documento_origen_id: responderAId } : {}),
        });
        setSnapshotBase(snapshotActual);
        setUltimoGuardadoTs(
          new Date().toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' }),
        );
        setMensajeExito(`Borrador de ${res.documento.tipo_documental_nombre} creado con éxito.`);
        navigate(`/documentos/institucionales/${res.documento.documento_interno_id}`, { replace: true });
      }
    } catch (err: unknown) {
      if (err instanceof ApiHttpError && err.status === 409) {
        setConflictoConcurrencia(err.message);
      }
      const msg = err instanceof Error ? err.message : 'Error al guardar el borrador.';
      setErrorValidacion(msg);
    }
  };

  const abrirModalNumeracion = () => {
    setErrorValidacion(null);
    setConfirmacionMarcada(false);
    setClaveIdempotenciaActiva(crypto.randomUUID());
    setModalConfirmarNumeracion(true);
  };

  const ejecutarPrepararParaFirma = async () => {
    if (!id || !confirmacionMarcada) return;
    setErrorValidacion(null);

    try {
      const res = await prepararMutation.mutateAsync({
        payload: {
          confirmar_numeracion: true,
          sha256_esperado: memorandoExistente?.sha256_preliminar ?? null,
        },
        idempotencyKey: claveIdempotenciaActiva,
      });
      setModalConfirmarNumeracion(false);
      setMensajeExito(
        `Documento numerado (${res.memorando.numero_documento}) y congelado en estado PENDIENTE_FIRMA.`,
      );
    } catch (err: unknown) {
      setModalConfirmarNumeracion(false);
      const msg =
        err instanceof Error ? err.message : `No fue posible preparar el ${metaTipo.palabraCorto} para firma.`;
      setErrorValidacion(msg);
    }
  };

  const manejarPrepararPaqueteDnie = async () => {
    if (!id) return;
    setErrorValidacion(null);
    setAvisoFirmaDnie(null);
    try {
      const ctx = await prepararPaqueteFirmaMutation.mutateAsync();
      setContextoFirmaDnie(ctx);
      setAvisoFirmaDnie(
        `Paquete firmable preparado con CVD reservado ${ctx.cvd_reservado} (inactivo públicamente hasta emisión oficial). Esperando agente firmador local con lector ${estadoMecanismo?.lector_esperado ?? 'Bit4id miniLector EVO'}.`,
      );
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'No fue posible generar el paquete firmable con QR/CVD para DNIe.';
      setErrorValidacion(msg);
    }
  };

  const manejarReportarFaltaHardware = async () => {
    if (!id) return;
    setErrorValidacion(null);
    try {
      await registrarCancelacionMutation.mutateAsync({
        preparacion_id: contextoFirmaDnie?.preparacion_id,
        codigo_evento: 'COMPONENTE_NO_DISPONIBLE',
        detalle:
          'Firmador local ReFirma / lector Bit4id miniLector EVO no disponible en la estación de trabajo. Correlativo y borrador preservados.',
      });
      setAvisoFirmaDnie(
        'Incidencia auditada correctamente. El memorando permanece en PENDIENTE_FIRMA y su correlativo oficial se ha preservado.',
      );
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'No se pudo auditar la incidencia de hardware.';
      setErrorValidacion(msg);
    }
  };

  const manejarFirmarConLectorLocal = async () => {
    if (!id) return;
    setErrorValidacion(null);
    setAvisoFirmaDnie(null);
    setMensajeExito(null);
    try {
      const claveIdem = `local-ksp-${id}-${Date.now()}`;
      const res = await firmarLocalPadesMutation.mutateAsync({
        payload: {
          thumbprint: estadoLectorLocal.certificadoChip?.thumbprint || undefined,
          clave_idempotencia: claveIdem,
        },
        idempotencyKey: claveIdem,
      });
      setMensajeExito(
        `${res.mensaje} (CVD: ${res.evidencia.cvd} · Proveedor: ${res.evidencia.proveedor_firma})`,
      );
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string; detail?: string } }; message?: string };
      const msg =
        e?.response?.data?.message ||
        e?.response?.data?.detail ||
        e?.message ||
        'No fue posible completar la firma digital PAdES con el lector DNIe local.';
      setErrorValidacion(msg);
    }
  };

  const manejarRegistrarContingenciaEscaneada = async () => {
    if (!id) return;
    setErrorValidacion(null);
    setAvisoFirmaDnie(null);
    setMensajeExito(null);
    if (!pdfContingenciaB64) {
      setErrorValidacion('Seleccione primero el archivo PDF firmado y sellado manualmente.');
      return;
    }
    if (motivoContingenciaFirma.trim().length < 8) {
      setErrorValidacion('Detalle el motivo de la contingencia sin lector digital (mínimo 8 caracteres).');
      return;
    }
    try {
      const claveIdem = `contingencia-${id}-${Date.now()}`;
      const base64Limpio = pdfContingenciaB64.replace(/^data:[^;]+;base64,/i, '');
      const res = await registrarContingenciaMutation.mutateAsync({
        payload: {
          pdf_escaneado_b64: base64Limpio,
          motivo_contingencia: motivoContingenciaFirma.trim(),
          clave_idempotencia: claveIdem,
        },
        idempotencyKey: claveIdem,
      });
      setMostrarContingenciaFirma(false);
      setPdfContingenciaB64(null);
      setNombreArchivoContingencia(null);
      setMotivoContingenciaFirma('');
      setMensajeExito(`${res.mensaje} (CVD reservado: ${res.evidencia.cvd})`);
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string; detail?: string } }; message?: string };
      const msg =
        e?.response?.data?.message ||
        e?.response?.data?.detail ||
        e?.message ||
        'No se pudo registrar el PDF escaneado de contingencia.';
      setErrorValidacion(msg);
    }
  };

  const manejarEmitirOficialmente = async () => {
    if (!id) return;
    setErrorValidacion(null);
    setMensajeExito(null);
    try {
      const res = await emitirOficialMutation.mutateAsync({
        sha256_firmado_esperado: memorandoExistente?.sha256_firmado ?? null,
        idempotencyKey: `emitir-${id}-${memorandoExistente?.sha256_firmado?.slice(0, 12) ?? 'v1'}`,
      });
      setMensajeExito(
        `${res.mensaje} Entrega registrada en estado ${res.entrega.estado_entrega}.`,
      );
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'No fue posible emitir oficialmente el memorando.';
      setErrorValidacion(msg);
    }
  };

  const manejarConfirmarRecepcion = async () => {
    if (!id) return;
    setErrorValidacion(null);
    setMensajeExito(null);
    try {
      const res = await recepcionMutation.mutateAsync({ observacion: observacionRecepcion });
      setMensajeExito(`Recepción confirmada (${res.entrega.estado_entrega}).`);
      setObservacionRecepcion('');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo confirmar la recepción.';
      setErrorValidacion(msg);
    }
  };

  const manejarRegistrarAcuse = async () => {
    if (!id) return;
    setErrorValidacion(null);
    setMensajeExito(null);
    try {
      const res = await acuseMutation.mutateAsync({ observacion: observacionRecepcion });
      setMensajeExito(`Acuse formal de recibo registrado (${res.entrega.estado_entrega}).`);
      setObservacionRecepcion('');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo registrar el acuse de recibo.';
      setErrorValidacion(msg);
    }
  };

  const manejarConsolidarSinFirma = async () => {
    if (!id) return;
    setErrorValidacion(null);
    setMensajeExito(null);
    try {
      const res = await consolidarMutation.mutateAsync({
        payload: { sha256_esperado: memorandoExistente?.sha256_preliminar ?? null },
        idempotencyKey: crypto.randomUUID(),
      });
      setMensajeExito(res.mensaje);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No fue posible consolidar el documento.';
      setErrorValidacion(msg);
    }
  };

  const guardando = crearMutation.isPending || actualizarMutation.isPending || consolidarMutation.isPending;
  const puedePrepararFirma =
    esEdicion &&
    !esCongelado &&
    Boolean(capacidades?.puede_preparar_firma) &&
    !capacidades?.bloqueado_por_gobernanza;
  const puedeEmitirOficialEnUi =
    estadoActual === 'FIRMADO' &&
    Boolean(capacidades?.puede_emitir_oficial) &&
    Boolean(capacidades?.emision_oficial_habilitada) &&
    !capacidades?.bloqueado_por_gobernanza &&
    evidenciaFirma?.nivel_confianza === 'OFICIAL_RENIEC';
  const perteneceUnidadDestinataria = Boolean(
    capacidadesDestino?.puede_redactar || capacidadesDestino?.puede_revisar,
  );

  if (esEdicion && cargandoDoc) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-16 text-center">
        <div className="w-8 h-8 border-3 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
        <p className="text-xs text-slate-600">Cargando documento institucional...</p>
      </div>
    );
  }

  return (
    <div className="max-w-[1480px] mx-auto px-4 sm:px-6 py-6 pb-24">
      {/* Barra de Navegación Superior y Estado de Guardado */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => navegarConConfirmacion('/documentos/institucionales')}
            className="inline-flex items-center text-xs font-medium text-slate-500 hover:text-slate-800 transition"
          >
            <svg className="w-4 h-4 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
            </svg>
            Volver a Documentos
          </button>
          {expedienteId && (
            <button
              type="button"
              onClick={() => navegarConConfirmacion(`/expedientes/${expedienteId}`)}
              className="inline-flex items-center text-xs font-semibold text-blue-700 hover:text-blue-900 underline"
            >
              Ir al expediente {expedienteCutLabel || 'vinculado'} →
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Indicador de Estado de Guardado / Edición */}
          {!esCongelado && (
            <span
              data-testid="estado-guardado-badge"
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded text-[11px] font-semibold border ${
                conflictoConcurrencia
                  ? 'bg-red-100 text-red-900 border-red-300'
                  : guardando
                    ? 'bg-blue-100 text-blue-900 border-blue-200'
                    : hayCambiosSinGuardar
                      ? 'bg-amber-100 text-amber-900 border-amber-300'
                      : 'bg-emerald-50 text-emerald-800 border-emerald-200'
              }`}
            >
              {conflictoConcurrencia ? (
                <>
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Conflicto de concurrencia
                </>
              ) : guardando ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Guardando...
                </>
              ) : hayCambiosSinGuardar ? (
                <>
                  <Clock className="w-3.5 h-3.5" />
                  Cambios sin guardar
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {esEdicion
                    ? ultimoGuardadoTs
                      ? `Guardado (${ultimoGuardadoTs})`
                      : 'Sin cambios pendientes'
                    : 'Borrador nuevo'}
                </>
              )}
            </span>
          )}

          <span
            className={`inline-flex items-center px-2.5 py-0.5 rounded text-[11px] font-bold border ${
              estadoActual === 'EMITIDO'
                ? 'bg-emerald-100 text-emerald-900 border-emerald-200'
                : estadoActual === 'FIRMADO'
                  ? 'bg-sky-100 text-sky-900 border-sky-200'
                  : esCongelado
                    ? 'bg-indigo-100 text-indigo-900 border-indigo-200'
                    : 'bg-amber-100 text-amber-900 border-amber-200'
            }`}
          >
            {estadoActual}
          </span>
          {memorandoExistente?.numero_documento ? (
            <span className="font-mono text-xs font-semibold text-indigo-800 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200">
              {memorandoExistente.numero_documento}
            </span>
          ) : (
            <span className="text-xs text-slate-400">Sin numeración oficial</span>
          )}
        </div>
      </div>

      {/* Selector Móvil / Tablet entre Panel Editor y Vista Previa A4 */}
      <div className="lg:hidden mb-4 inline-flex w-full rounded-lg border border-slate-300 bg-slate-100 p-1">
        <button
          type="button"
          data-testid="tab-panel-editor"
          onClick={() => setPanelMovilActivo('EDITOR')}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-xs font-semibold transition ${
            panelMovilActivo === 'EDITOR'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <FileEdit className="w-3.5 h-3.5" />
          Editor y Campos
        </button>
        <button
          type="button"
          data-testid="tab-panel-preview"
          onClick={() => setPanelMovilActivo('PREVIEW')}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-xs font-semibold transition ${
            panelMovilActivo === 'PREVIEW'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Eye className="w-3.5 h-3.5" />
          Vista Previa A4
        </button>
      </div>

      {/* Contenedor Dual en Escritorio (Izquierda: Campos + Editor | Derecha: PDF A4 en tiempo real) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* PANEL IZQUIERDO */}
        <div
          className={`lg:col-span-6 ${
            panelMovilActivo === 'EDITOR' ? 'block' : 'hidden lg:block'
          }`}
        >
          {/* Tarjeta Principal */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              {estadoActual === 'EMITIDO'
                ? `${metaTipo.tituloBase} emitido`
                : estadoActual === 'FIRMADO'
                  ? `${metaTipo.tituloBase} firmado`
                  : esCongelado
                    ? `${metaTipo.tituloBase} preparado para firma`
                    : esEdicion
                      ? `Editar ${metaTipo.tituloBase.toLowerCase()}`
                      : `Nuevo ${metaTipo.tituloBase.toLowerCase()}`}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {esFirmadoOEmitido
                ? estadoActual === 'EMITIDO'
                  ? 'Documento institucional emitido.'
                  : 'Documento suscrito digitalmente.'
                : estadoActual === 'PENDIENTE_REVISION'
                  ? 'En revisión antes de su numeración.'
                  : esCongelado
                    ? 'Versión numerada lista para firma.'
                    : 'Borrador editable sin numeración oficial.'}
            </p>
          </div>
          {memorandoExistente?.numero_documento && (
            <span className="font-mono text-xs font-semibold text-slate-800 bg-white px-2.5 py-1 rounded-md border border-slate-200">
              {memorandoExistente.numero_documento}
            </span>
          )}
        </div>

        {/* Avisos de Gobernanza y Permisos (diferenciados según si el tipo requiere firma) */}
        {!esCongelado && (
          <div className="mx-6 mt-6 space-y-2">
            {tipoSeleccionadoBloqueado && (
              <div className="p-3.5 bg-rose-50 border border-rose-300 rounded-lg text-rose-950 text-xs">
                <p className="font-bold">Tipo documental no habilitado para esta unidad ({tipoCodigo})</p>
                <p className="mt-0.5">
                  {tipoConfigActual?.estado_implementacion === 'EN_DISENO'
                    ? `El tipo ${tipoCodigo} se encuentra en estado EN DISEÑO y no puede crearse ni emitirse oficialmente todavía.`
                    : `La política de su unidad no autoriza la redacción de documentos de tipo ${tipoCodigo}.`}
                </p>
              </div>
            )}
            {!esOficio && !esConstancia && !esResolucion && firmaRequeridaDoc && capacidades?.bloqueado_por_gobernanza && (
              <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-lg text-amber-950 text-xs">
                <p className="font-bold">Preparación para firma bloqueada por gobernanza de siglas</p>
                <p className="mt-0.5">{capacidades.motivo_bloqueo_sigla}</p>
              </div>
            )}
            {!esOficio && !esConstancia && !esResolucion && firmaRequeridaDoc && capacidades && !capacidades.puede_preparar_firma && (
              <div className="p-3.5 bg-slate-100 border border-slate-300 rounded-lg text-slate-800 text-xs">
                <p className="font-semibold">Perfil restringido a redacción/consulta para {tipoCodigo}</p>
                <p className="mt-0.5">
                  {capacidades.motivo_no_preparar_firma}
                </p>
              </div>
            )}
            {!esResolucion && !firmaRequeridaDoc && tipoConfigActual && tipoConfigActual.puede_preparar_o_emitir === false && (
              <div className="p-3.5 bg-slate-100 border border-slate-300 rounded-lg text-slate-800 text-xs">
                <p className="font-semibold">Perfil habilitado solo para borrador de {tipoCodigo}</p>
                <p className="mt-0.5">
                  Puede redactar este {metaTipo.palabraCorto}, pero su consolidación final sin firma corresponde a un perfil autorizado en custodia (ej. Secretario o Director).
                </p>
              </div>
            )}
          </div>
        )}

        {/* Panel Específico de Flujo y Trazabilidad de Oficios (Bloque 5B-1) */}
        {esEdicion && id && esOficio && (
          <PanelFlujoOficio
            documentoId={id}
            areaEmisoraId={memorandoExistente?.area_emisora_id ?? areaEmisoraId}
            estadoActual={estadoActual}
            numeroDocumento={memorandoExistente?.numero_documento}
            sha256Preliminar={memorandoExistente?.sha256_preliminar}
            onMensajeExito={(msg) => {
              setErrorValidacion(null);
              setMensajeExito(msg);
            }}
            onError={(msg) => {
              setMensajeExito(null);
              setErrorValidacion(msg);
            }}
          />
        )}

        {/* Panel Específico de Verificaciones y Bloqueos de Constancias (Bloque 5B-2) */}
        {esEdicion && id && esConstancia && (
          <div className="mx-6 mt-4">
            <PanelFlujoConstancia
              documentoId={id}
              estadoDocumentoInterno={estadoActual}
              areaEmisoraId={memorandoExistente?.area_emisora_id ?? areaEmisoraId}
              detalleInicial={memorandoExistente?.constancia_detalle}
              historialInicial={memorandoExistente?.constancia_historial}
              onRecargarDocumento={async () => {
                await refetchMemorando();
              }}
              onActualizarMensaje={(msg) => {
                if (msg.tipo === 'ok') {
                  setErrorValidacion(null);
                  setMensajeExito(msg.texto);
                } else {
                  setMensajeExito(null);
                  setErrorValidacion(msg.texto);
                }
              }}
            />
          </div>
        )}

        {/* Panel Específico de Flujo y Revisión de Resoluciones Institucionales (Bloque 5B-3 Fase 2A) */}
        {esEdicion && id && esResolucion && (
          <div className="mx-6 mt-4">
            <PanelFlujoResolucion
              documentoId={id}
              estadoDocumentoInterno={estadoActual}
              areaEmisoraId={memorandoExistente?.area_emisora_id ?? areaEmisoraId}
              creadoPorId={memorandoExistente?.creado_por ?? ''}
              usuarioActualId={usuario?.id ?? null}
              detalleInicial={memorandoExistente?.resolucion_detalle}
              historialInicial={memorandoExistente?.resolucion_historial}
              onRecargarDocumento={async () => {
                await refetchMemorando();
              }}
              onActualizarMensaje={(msg) => {
                if (msg.tipo === 'ok') {
                  setErrorValidacion(null);
                  setMensajeExito(msg.texto);
                } else {
                  setMensajeExito(null);
                  setErrorValidacion(msg.texto);
                }
              }}
            />
          </div>
        )}

        {/* Panel Específico de Flujo y Revisión SoD de Informes Técnicos de Atención (Bloque 6A-1) */}
        {esEdicion && id && esInforme && (
          <div className="mx-6 mt-4">
            <PanelFlujoInformeTecnico
              documentoId={id}
              areaEmisoraId={memorandoExistente?.area_emisora_id ?? areaEmisoraId}
              creadoPorId={memorandoExistente?.creado_por ?? ''}
              usuarioActualId={usuario?.id ?? null}
              detalleInicial={memorandoExistente?.informe_detalle}
              historialInicial={memorandoExistente?.informe_historial}
              onRecargarDocumento={async () => {
                await refetchMemorando();
              }}
              onActualizarMensaje={(msg) => {
                if (msg.tipo === 'ok') {
                  setErrorValidacion(null);
                  setMensajeExito(msg.texto);
                } else {
                  setMensajeExito(null);
                  setErrorValidacion(msg.texto);
                }
              }}
            />
          </div>
        )}

        {/* Panel honesto de Firma Digital DNIe en estado PENDIENTE_FIRMA */}
        {!esOficio && !esConstancia && !esResolucion && estadoActual === 'PENDIENTE_FIRMA' && (
          <div className="mx-6 mt-6 p-4 bg-indigo-50 border border-indigo-200 rounded-lg text-indigo-950 text-xs space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <p className="font-bold">Firma Digital con DNI electrónico — Estado del mecanismo</p>
                <p className="mt-0.5 text-indigo-900">
                  Lector PC/SC local:{' '}
                  <span className="font-semibold">
                    {estadoLectorLocal.lectorConectado
                      ? `${estadoLectorLocal.lectorNombre ?? 'BIT4ID miniLector EVO v2'}${
                          estadoLectorLocal.tarjetaDetectada
                            ? estadoLectorLocal.certificadoChip
                              ? ` · DNIe ${estadoLectorLocal.certificadoChip.dni} (${estadoLectorLocal.certificadoChip.nombreCompleto})`
                              : ' · Tarjeta detectada'
                            : ' · Sin tarjeta DNIe en ranura'
                        }`
                      : estadoMecanismo?.lector_esperado ?? 'Bit4id miniLector EVO (Windows PC/SC / KSP)'}
                  </span>
                </p>
              </div>
              <span
                className={`inline-flex items-center px-2.5 py-1 rounded text-[11px] font-bold border ${
                  estadoLectorLocal.lectorConectado && estadoLectorLocal.tarjetaDetectada
                    ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                    : estadoLectorLocal.lectorConectado
                      ? 'bg-sky-100 text-sky-900 border-sky-300'
                      : estadoMecanismo?.pasarela_refirma_configurada
                        ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                        : 'bg-amber-100 text-amber-900 border-amber-300'
                }`}
              >
                {estadoLectorLocal.lectorConectado && estadoLectorLocal.tarjetaDetectada
                  ? 'Lector PC/SC + DNIe listos'
                  : estadoLectorLocal.lectorConectado
                    ? 'Lector conectado (inserte DNIe)'
                    : verificandoLectorLocal
                      ? 'Sondeando lector USB...'
                      : 'Lector PC/SC no conectado'}
              </span>
            </div>

            <details className="rounded-lg border border-indigo-200/80 bg-white/80 px-3 py-2 text-[11px] text-slate-700">
              <summary className="cursor-pointer font-medium text-indigo-900 select-none">
                Detalles técnicos de seguridad PIN y verificación PAdES
              </summary>
              <div className="mt-2 space-y-1 pt-2 border-t border-slate-100">
                <p>
                  <span className="font-semibold text-slate-900">Seguridad PIN:</span> El PIN del DNIe se
                  ingresa únicamente en el componente criptográfico local; el servidor nunca lo solicita ni almacena.
                </p>
                <p>
                  <span className="font-semibold text-slate-900">Verificador PAdES:</span>{' '}
                  {estadoMecanismo?.verificador_pades_activo
                    ? 'Activo (ByteRange, CMS/PKCS#7, X.509, DNI e integridad PDF).'
                    : 'Cargando estado...'}
                </p>
                {estadoMecanismo?.observaciones?.map((obs, idx) => (
                  <p key={idx} className="text-amber-900">
                    • {obs}
                  </p>
                ))}
              </div>
            </details>

            {contextoFirmaDnie && (
              <div className="bg-white border border-indigo-300 rounded p-3 space-y-1 text-[11px]">
                <p className="font-bold text-indigo-950">Paquete firmable preparado (CVD reservado)</p>
                <p>
                  CVD reservado:{' '}
                  <code className="font-mono font-bold text-indigo-800">{contextoFirmaDnie.cvd_reservado}</code>{' '}
                  <span className="text-amber-800">({contextoFirmaDnie.cvd_estado_publico})</span>
                </p>
                <p>
                  Firmante autorizado por sesión:{' '}
                  <span className="font-semibold">
                    {contextoFirmaDnie.firmante_autorizado.nombre_completo}
                  </span>{' '}
                  (DNI {contextoFirmaDnie.firmante_autorizado.dni})
                </p>
                <p>
                  SHA-256 PDF firmable:{' '}
                  <code className="font-mono">{contextoFirmaDnie.sha256_firmable_cvd}</code>
                </p>
              </div>
            )}

            {avisoFirmaDnie && (
              <div className="p-2.5 bg-amber-50 border border-amber-300 rounded text-amber-950 text-[11px]">
                {avisoFirmaDnie}
              </div>
            )}

            {estadoLectorLocal.escritorioInteractivoVisible === false && (
              <div className="p-2.5 bg-amber-50 border border-amber-300 rounded text-amber-950 text-[11px] space-y-1">
                <p className="font-bold">
                  Atención: servidor SIGD en escritorio aislado ({estadoLectorLocal.escritorioWindows ?? 'no-interactivo'})
                </p>
                <p>
                  Windows no puede mostrar el cuadro de PIN en su pantalla cuando el servidor corre en segundo plano desde un escritorio oculto.
                  Detenga esa consola e inicie SIGD directamente desde su ventana PowerShell con{' '}
                  <code className="font-mono font-semibold">npm --prefix backend run lab:start</code>.
                </p>
              </div>
            )}

            {firmarLocalPadesMutation.isPending && (
              <div className="p-2.5 bg-sky-50 border border-sky-300 rounded text-sky-950 text-[11px]">
                Esperando ingreso de PIN en la ventana <strong>Seguridad de Windows</strong>. Si no aparece al frente,
                revise el icono parpadeante en la barra de tareas de Windows.
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={manejarFirmarConLectorLocal}
                disabled={
                  firmarLocalPadesMutation.isPending ||
                  !capacidades?.puede_preparar_firma ||
                  !estadoLectorLocal.lectorConectado ||
                  !estadoLectorLocal.tarjetaDetectada
                }
                className="inline-flex items-center px-3 py-1.5 rounded text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:text-slate-600 transition cursor-pointer"
              >
                {firmarLocalPadesMutation.isPending
                  ? 'Solicitando PIN en Windows y firmando PDF...'
                  : '✍️ Firmar con Lector DNIe Local (Windows KSP)'}
              </button>
              <button
                type="button"
                onClick={manejarPrepararPaqueteDnie}
                disabled={prepararPaqueteFirmaMutation.isPending || !capacidades?.puede_preparar_firma}
                className="inline-flex items-center px-3 py-1.5 rounded text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 disabled:bg-slate-300 disabled:text-slate-600 transition"
              >
                {prepararPaqueteFirmaMutation.isPending
                  ? 'Preparando paquete PDF+CVD...'
                  : 'Preparar paquete PDF+CVD para DNIe'}
              </button>
              <button
                type="button"
                onClick={() => setMostrarContingenciaFirma((prev) => !prev)}
                disabled={registrarContingenciaMutation.isPending || !capacidades?.puede_preparar_firma}
                className="inline-flex items-center px-3 py-1.5 rounded text-xs font-medium text-amber-950 bg-amber-50 border border-amber-300 hover:bg-amber-100 disabled:bg-slate-200 transition cursor-pointer"
              >
                📎 Subir PDF firmado/sellado (Contingencia)
              </button>
              <button
                type="button"
                onClick={manejarReportarFaltaHardware}
                disabled={registrarCancelacionMutation.isPending}
                className="inline-flex items-center px-3 py-1.5 rounded text-xs font-medium text-indigo-900 bg-white border border-indigo-300 hover:bg-indigo-100 transition"
              >
                Registrar incidencia: sin lector / agente local
              </button>
            </div>

            {mostrarContingenciaFirma && (
              <div className="bg-amber-50/90 border border-amber-300 rounded p-3 space-y-2 text-[11px] text-amber-950">
                <p className="font-bold">Contingencia sin lector digital: adjuntar PDF firmado y sellado físicamente</p>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) {
                      setPdfContingenciaB64(null);
                      setNombreArchivoContingencia(null);
                      return;
                    }
                    if (file.size > 15 * 1024 * 1024) {
                      setErrorValidacion('El PDF escaneado supera el límite permitido de 15 MB.');
                      return;
                    }
                    setNombreArchivoContingencia(file.name);
                    const reader = new FileReader();
                    reader.onload = () => {
                      const result = typeof reader.result === 'string' ? reader.result : '';
                      setPdfContingenciaB64(result || null);
                    };
                    reader.readAsDataURL(file);
                  }}
                  className="block w-full text-[11px] text-slate-800"
                />
                {nombreArchivoContingencia && (
                  <p className="font-semibold text-emerald-900">
                    Archivo seleccionado: {nombreArchivoContingencia}
                  </p>
                )}
                <input
                  type="text"
                  value={motivoContingenciaFirma}
                  onChange={(e) => setMotivoContingenciaFirma(e.target.value)}
                  placeholder="Detalle el motivo de contingencia (mín. 8 caracteres)"
                  className="w-full rounded border border-amber-300 bg-white px-2.5 py-1.5 text-slate-900"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setMostrarContingenciaFirma(false)}
                    className="px-2.5 py-1 rounded border border-slate-300 bg-white text-slate-700"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={manejarRegistrarContingenciaEscaneada}
                    disabled={registrarContingenciaMutation.isPending}
                    className="px-3 py-1 rounded bg-amber-700 text-white font-semibold hover:bg-amber-800 disabled:bg-slate-300 cursor-pointer"
                  >
                    {registrarContingenciaMutation.isPending ? 'Registrando PDF...' : 'Guardar PDF escaneado y firmar'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Evidencia criptográfica PAdES en estado FIRMADO o EMITIDO */}
        {!esOficio && !esConstancia && !esResolucion && esFirmadoOEmitido && (
          <div className="mx-6 mt-6 p-4 bg-sky-50 border border-sky-200 rounded-lg text-sky-950 text-xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold">
                Evidencia de Firma Digital PAdES ({estadoActual})
              </p>
              {evidenciaFirma && (
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold border ${
                    evidenciaFirma.nivel_confianza === 'OFICIAL_RENIEC'
                      ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                      : 'bg-amber-100 text-amber-900 border-amber-300'
                  }`}
                >
                  {evidenciaFirma.nivel_confianza}
                </span>
              )}
            </div>

            {evidenciaFirma ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-white/90 border border-sky-200 rounded p-3 text-[11px] text-slate-700">
                <div>
                  <span className="font-semibold text-slate-900">Firmante autorizado:</span>{' '}
                  {evidenciaFirma.firmante_nombre} (DNI {evidenciaFirma.firmante_dni})
                </div>
                <div>
                  <span className="font-semibold text-slate-900">Fecha sello firma:</span>{' '}
                  {new Date(evidenciaFirma.fecha_sello_firma).toLocaleString('es-PE')}
                </div>
                <div>
                  <span className="font-semibold text-slate-900">Emisor certificado:</span>{' '}
                  {evidenciaFirma.certificado_emisor}
                </div>
                <div>
                  <span className="font-semibold text-slate-900">Algoritmo / Proveedor:</span>{' '}
                  {evidenciaFirma.algoritmo_firma} · {evidenciaFirma.proveedor_firma}
                </div>
                <div>
                  <span className="font-semibold text-slate-900">Huella certificado (SHA-256):</span>{' '}
                  <code className="font-mono">{evidenciaFirma.certificado_thumbprint.slice(0, 20)}…</code>
                </div>
                <div>
                  <span className="font-semibold text-slate-900">CVD / Validación pública:</span>{' '}
                  <code className="font-mono font-semibold">{evidenciaFirma.cvd}</code>{' '}
                  ({evidenciaFirma.cvd_estado_publico})
                </div>
                <div className="sm:col-span-2">
                  <span className="font-semibold text-slate-900">SHA-256 PDF firmado inmutable:</span>{' '}
                  <code className="font-mono break-all">{evidenciaFirma.sha256_firmado}</code>
                </div>
              </div>
            ) : errorEvidencia ? (
              <p className="text-[11px] text-amber-900">
                No se pudo recuperar el detalle extendido de evidencia (verifique que Migración 59 esté aplicada).
              </p>
            ) : (
              <p className="text-[11px] text-slate-600">Cargando evidencia criptográfica...</p>
            )}

            {estadoActual === 'FIRMADO' && (
              <div className="pt-2 border-t border-sky-200 space-y-2">
                {puedeEmitirOficialEnUi ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] text-emerald-900 font-medium">
                      Condiciones normativas y firma oficial verificadas. Puede completar la emisión y envío institucional hacia{' '}
                      <span className="font-bold">{memorandoExistente?.area_destinataria_nombre}</span>.
                    </p>
                    <button
                      type="button"
                      onClick={manejarEmitirOficialmente}
                      disabled={emitirOficialMutation.isPending}
                      className="inline-flex items-center px-4 py-1.5 rounded text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 transition shadow-sm"
                    >
                      {emitirOficialMutation.isPending
                        ? 'Emitiendo y poniendo a disposición...'
                        : 'Emitir Oficialmente y Entregar a Destino'}
                    </button>
                  </div>
                ) : (
                  <div className="inline-flex flex-wrap items-center gap-2 px-3 py-1.5 bg-amber-50/80 border border-amber-200 rounded-md text-[11px] text-amber-900">
                    <span className="font-semibold">Emisión oficial pendiente:</span>
                    {capacidades?.bloqueado_por_gobernanza && (
                      <span>{capacidades.motivo_bloqueo_sigla}</span>
                    )}
                    {!capacidades?.emision_oficial_habilitada && !capacidades?.bloqueado_por_gobernanza && (
                      <span>Infraestructura de entrega pendiente de activación.</span>
                    )}
                    {evidenciaFirma && evidenciaFirma.nivel_confianza !== 'OFICIAL_RENIEC' && (
                      <span>Requiere certificado oficial RENIEC (actual: {evidenciaFirma.nivel_confianza}).</span>
                    )}
                  </div>
                )}
              </div>
            )}

            {estadoActual === 'EMITIDO' && (
              <div className="pt-3 border-t border-sky-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold text-emerald-950">
                    Entrega Institucional y Trazabilidad ({memorandoExistente?.area_emisora_codigo} → {memorandoExistente?.area_destinataria_codigo})
                  </p>
                  {detalleEntrega && (
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold border ${
                        detalleEntrega.estado_entrega === 'ACUSADO'
                          ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                          : detalleEntrega.estado_entrega === 'RECIBIDO'
                            ? 'bg-sky-100 text-sky-900 border-sky-300'
                            : 'bg-amber-100 text-amber-900 border-amber-300'
                      }`}
                    >
                      {detalleEntrega.estado_entrega}
                    </span>
                  )}
                </div>

                {detalleEntrega ? (
                  <div className="space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-white border border-sky-200 rounded p-3 text-[11px] text-slate-700">
                      <div>
                        <span className="font-semibold text-slate-900">Enviado por:</span>{' '}
                        {detalleEntrega.enviado_por_nombre ?? detalleEntrega.enviado_por} ({new Date(detalleEntrega.enviado_en).toLocaleString('es-PE')})
                      </div>
                      <div>
                        <span className="font-semibold text-slate-900">Unidad destinataria:</span>{' '}
                        {detalleEntrega.area_destinataria_nombre} ({detalleEntrega.area_destinataria_codigo})
                      </div>
                      {detalleEntrega.recibido_en && (
                        <div>
                          <span className="font-semibold text-slate-900">Recepción confirmada:</span>{' '}
                          {detalleEntrega.recibido_por_nombre ?? detalleEntrega.recibido_por} ({new Date(detalleEntrega.recibido_en).toLocaleString('es-PE')})
                        </div>
                      )}
                      {detalleEntrega.acuse_en && (
                        <div>
                          <span className="font-semibold text-slate-900">Acuse de recibo:</span>{' '}
                          {detalleEntrega.acuse_por_nombre ?? detalleEntrega.acuse_por} ({new Date(detalleEntrega.acuse_en).toLocaleString('es-PE')})
                        </div>
                      )}
                      {detalleEntrega.observacion_recepcion && (
                        <div className="sm:col-span-2">
                          <span className="font-semibold text-slate-900">Observación de recepción:</span>{' '}
                          {detalleEntrega.observacion_recepcion}
                        </div>
                      )}
                    </div>

                    {detalleEntrega.eventos && detalleEntrega.eventos.length > 0 && (
                      <div className="bg-white border border-slate-200 rounded p-3">
                        <p className="text-[11px] font-bold text-slate-800 mb-1.5">
                          Línea de trazabilidad inmutable (WORM)
                        </p>
                        <ul className="space-y-1 text-[11px] text-slate-600">
                          {detalleEntrega.eventos.map((ev) => (
                            <li key={ev.evento_entrega_id} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-1 last:border-0 last:pb-0">
                              <span>
                                <span className="font-mono font-semibold text-slate-800">{ev.tipo_evento}</span>
                                {' · '}
                                {ev.actor_nombre ?? ev.actor_usuario_id}
                                {ev.area_actor_nombre ? ` (${ev.area_actor_nombre})` : ''}
                              </span>
                              <span className="text-[10px] text-slate-400">
                                {new Date(ev.registrado_en).toLocaleString('es-PE')}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {perteneceUnidadDestinataria && detalleEntrega.estado_entrega !== 'ACUSADO' && (
                      <div className="bg-emerald-50 border border-emerald-200 rounded p-3 space-y-2">
                        <p className="text-[11px] font-bold text-emerald-950">
                          Acciones de Recepción Institucional ({detalleEntrega.area_destinataria_nombre})
                        </p>
                        <input
                          type="text"
                          value={observacionRecepcion}
                          onChange={(e) => setObservacionRecepcion(e.target.value)}
                          placeholder="Observación opcional de recepción o acuse..."
                          maxLength={500}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-emerald-300 rounded focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        />
                        <div className="flex flex-wrap gap-2">
                          {detalleEntrega.estado_entrega === 'PUESTO_A_DISPOSICION' && (
                            <button
                              type="button"
                              onClick={manejarConfirmarRecepcion}
                              disabled={recepcionMutation.isPending}
                              className="px-3 py-1.5 rounded text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 transition"
                            >
                              {recepcionMutation.isPending ? 'Confirmando...' : 'Confirmar Recepción'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={manejarRegistrarAcuse}
                            disabled={acuseMutation.isPending}
                            className="px-3 py-1.5 rounded text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 transition"
                          >
                            {acuseMutation.isPending ? 'Registrando acuse...' : 'Registrar Acuse de Recibo'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : errorEntrega ? (
                  <p className="text-[11px] text-amber-900">
                    Registro de entrega pendiente (Migración 60 requerida en base operativa).
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-600">Cargando trazabilidad de entrega...</p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Mensajes de Error, Conflicto Concurrente y Éxito */}
        {conflictoConcurrencia && (
          <div
            className="mx-6 mt-4 p-4 bg-amber-50 border border-amber-300 rounded-lg text-amber-950 text-xs space-y-2"
            data-testid="alerta-conflicto-concurrencia"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Conflicto de edición concurrente detectado (HTTP 409)</p>
                <p className="mt-0.5">{conflictoConcurrencia}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={recargarVersionServidor}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold transition"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Recargar última versión del servidor
            </button>
          </div>
        )}

        {errorValidacion && (
          <div className="mx-6 mt-4 p-4 bg-red-50 border border-red-200 rounded-lg text-red-800 text-xs">
            <p className="font-semibold">Atención</p>
            <p className="mt-0.5">{errorValidacion}</p>
          </div>
        )}

        {mensajeExito && (
          <div className="mx-6 mt-4 p-4 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-xs">
            <p className="font-semibold">{mensajeExito}</p>
          </div>
        )}

        <form onSubmit={handleGuardar} className="p-6 space-y-6">
          {!esEdicion && docOrigenRespuesta && reglaRespuestaActiva && (
            <div className="rounded-xl border border-slate-300 bg-slate-50 p-4 text-xs text-slate-900 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold uppercase tracking-wide text-slate-900">
                  {reglaRespuestaActiva.tituloRegla} ({docOrigenRespuesta.numero_documento || docOrigenRespuesta.tipo_documental_codigo})
                </span>
                <span className="rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-800">
                  Permitidos: {reglaRespuestaActiva.tiposPermitidos.join(' / ')}
                </span>
              </div>
              <p className="text-slate-700">{reglaRespuestaActiva.descripcionRegla}</p>
              <p className="text-[11px] text-slate-600">
                <strong className="text-slate-800">Referencia obligatoria:</strong>{' '}
                {docOrigenRespuesta.numero_documento || docOrigenRespuesta.asunto}
              </p>
            </div>
          )}

          {/* Fila 0: Tipo y Formato Documental */}
          <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="tipo-documental-select" className="block text-xs font-semibold text-slate-700 mb-1">
                  Tipo de documento <span className="text-red-500">*</span>
                </label>
                <select
                  id="tipo-documental-select"
                  value={tipoCodigo}
                  onChange={(e) => {
                    const nuevo = e.target.value;
                    setTipoCodigo(nuevo);
                    if (nuevo.trim().toUpperCase() !== 'MEM') {
                      setPlantillaCodigo(`${nuevo.trim().toUpperCase()}_A4_V1`);
                    }
                    if (nuevo.trim().toUpperCase() === 'PROV' && contenidoEstructurado) {
                      setContenidoEstructurado(eliminarTablasDeAst(contenidoEstructurado));
                    }
                  }}
                  disabled={esEdicion || esCongelado || cargandoCatalogo}
                  className="w-full text-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-100"
                >
                  {cargandoCatalogo ? (
                    <option value={tipoCodigo}>Cargando tipos...</option>
                  ) : (
                    <>
                      {tiposPermitidosArea.map((t) => (
                        <option key={t.codigo} value={t.codigo}>
                          {t.codigo} — {t.nombre}
                        </option>
                      ))}
                      {tipoSeleccionadoBloqueado && tipoConfigActual && (
                        <option value={tipoConfigActual.codigo} disabled>
                          {tipoConfigActual.codigo} — {tipoConfigActual.nombre}
                        </option>
                      )}
                    </>
                  )}
                </select>
              </div>
              {tipoCodigo === 'MEM' && plantillasDisponibles.length > 1 ? (
                <div>
                  <label
                    htmlFor="plantilla-documental-select"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Formato del documento
                  </label>
                  <select
                    id="plantilla-documental-select"
                    value={plantillaEfectiva}
                    onChange={(e) => {
                      const nuevaPlantilla = e.target.value.toUpperCase();
                      setPlantillaCodigo(nuevaPlantilla);
                      if (
                        nuevaPlantilla === 'MEMORANDO_NSP_A4_V1' &&
                        cuerpo.trim().length === 0 &&
                        !esCongelado
                      ) {
                        const plantillaBaseNsp =
                          'PRIMERO.- Dejar constancia documentada de la inasistencia registrada (NSP) respecto a la citación de evaluación programada.\n\nSEGUNDO.- Elevar el presente documento a la instancia competente para la evaluación procedimental correspondiente conforme al TUPA vigente.';
                        setCuerpo(plantillaBaseNsp);
                        setContenidoEstructurado(textoPlanoAContenidoEstructurado(plantillaBaseNsp));
                        setHidratadoVersion((v) => v + 1);
                      }
                    }}
                    disabled={esCongelado || cargandoCatalogo}
                    className="w-full text-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-100"
                  >
                    {plantillasDisponibles
                      .filter(
                        (pl) =>
                          pl.codigo !== 'MEMORANDO_A4_V2' || plantillaEfectiva === 'MEMORANDO_A4_V2',
                      )
                      .map((pl) => (
                        <option key={`${pl.codigo}-v${pl.version}`} value={pl.codigo}>
                          {pl.codigo === 'MEMORANDO_A4_V1' || pl.codigo === 'MEMORANDO_A4_V2'
                            ? 'Memorando General'
                            : pl.codigo === 'MEMORANDO_NSP_A4_V1'
                              ? 'Memorando de Inasistencia (NSP)'
                              : pl.etiqueta_ui}
                        </option>
                      ))}
                  </select>
                </div>
              ) : (
                <div className="flex items-end pb-1.5 text-[11px] text-slate-500">
                  {tipoConfigActual?.requiere_expediente
                    ? 'Requiere vinculación a un expediente administrativo.'
                    : firmaRequeridaDoc
                      ? 'Documento numerado con firma digital.'
                      : 'Consolidación interna sin firma digital.'}
                </div>
              )}
            </div>
          </div>

          {/* Fila 1: Área Emisora y Área Destinataria */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="area-emisora-select" className="block text-xs font-semibold text-slate-700 mb-1">
                Área Emisora (Unidad Habilitada) <span className="text-red-500">*</span>
              </label>
              <select
                id="area-emisora-select"
                value={areaEmisoraId}
                onChange={(e) => {
                  setAreaEmisoraId(e.target.value);
                  setCargoEmisorEditado(false);
                }}
                disabled={esEdicion || cargandoAreas || esCongelado}
                className="w-full text-xs rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-slate-800 disabled:opacity-75 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white transition"
              >
                {cargandoAreas ? (
                  <option value="">Cargando unidades...</option>
                ) : (
                  (esEdicion
                    ? unidadesEmisorasData
                    : unidadesEmisorasHabilitadas.length > 0
                      ? unidadesEmisorasHabilitadas
                      : unidadesEmisorasData
                  ).map((a) => (
                    <option key={a.area_id} value={a.area_id}>
                      {a.nombre} ({a.codigo})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label htmlFor="area-destinataria-select" className="block text-xs font-semibold text-slate-700 mb-1">
                Área Destinataria {!sinAreaDestinatariaInterna && <span className="text-red-500">*</span>}
              </label>
              {esOficioExterno ? (
                <div className="w-full text-xs rounded-lg border border-slate-300 bg-slate-100 px-3 py-2 text-slate-700">
                  Destinatario externo configurado en el bloque de Oficio Institucional.
                </div>
              ) : esConstancia ? (
                <div className="w-full text-xs rounded-lg border border-slate-300 bg-slate-100 px-3 py-2 text-slate-700">
                  Beneficiario / solicitante configurado en el bloque de Constancia Institucional.
                </div>
              ) : esResolucion ? (
                <div className="w-full text-xs rounded-lg border border-slate-300 bg-slate-100 px-3 py-2 text-slate-700">
                  Unidad de revisión provisional y distribución configuradas en el bloque de Resolución Institucional.
                </div>
              ) : (
                <select
                  id="area-destinataria-select"
                  value={areaDestinatariaId}
                  onChange={(e) => {
                    setAreaDestinatariaId(e.target.value);
                    setDestinatarioEditado(false);
                  }}
                  disabled={cargandoAreas || esCongelado}
                  className="w-full text-xs rounded-lg border border-slate-300 px-3 py-2 text-slate-800 disabled:bg-slate-50 disabled:opacity-75 focus:outline-none focus:ring-2 focus:ring-blue-500 transition"
                >
                  <option value="">-- Seleccione área de destino --</option>
                  {unidadesEmisorasData
                    .filter((a) => a.area_id !== areaEmisoraId)
                    .map((a) => (
                      <option key={a.area_id} value={a.area_id}>
                        {a.nombre} ({a.codigo})
                      </option>
                    ))}
                </select>
              )}
            </div>
          </div>

          {esConstancia && (
            <PanelCamposConstancia
              subtipo={constSubtipo}
              onChangeSubtipo={setConstSubtipo}
              solicitanteNombre={constSolicitanteNombre}
              onChangeSolicitanteNombre={setConstSolicitanteNombre}
              solicitanteTipoDoc={constSolicitanteTipoDoc}
              onChangeSolicitanteTipoDoc={setConstSolicitanteTipoDoc}
              solicitanteNumDoc={constSolicitanteNumDoc}
              onChangeSolicitanteNumDoc={setConstSolicitanteNumDoc}
              programaEstudioId={constProgramaEstudioId}
              onChangeProgramaEstudioId={(pid, pnom) => {
                setConstProgramaEstudioId(pid);
                setConstProgramaEstudioNombre(pnom);
              }}
              programaEstudioNombre={constProgramaEstudioNombre}
              motivo={constMotivo}
              onChangeMotivo={setConstMotivo}
              fechaDocumento={constFechaDocumento}
              onChangeFechaDocumento={setConstFechaDocumento}
              autoridadValidadoraCargo={constAutoridadCargo}
              onChangeAutoridadValidadoraCargo={setConstAutoridadCargo}
              codigoProcedimientoTupa={constCodigoTupa}
              onChangeCodigoProcedimientoTupa={setConstCodigoTupa}
              evidencias={constEvidencias}
              onChangeEvidencias={setConstEvidencias}
              readOnly={esCongelado}
              esEntornoLaboratorio={esEntornoLabEditor}
            />
          )}

          {esResolucion && (
            <PanelCamposResolucion
              tipoResolucion={resTipoResolucion}
              onChangeTipoResolucion={setResTipoResolucion}
              unidadRevisionAreaId={resUnidadRevisionAreaId}
              onChangeUnidadRevisionAreaId={setResUnidadRevisionAreaId}
              fechaBorrador={resFechaBorrador}
              onChangeFechaBorrador={setResFechaBorrador}
              vistos={resVistos}
              onChangeVistos={setResVistos}
              considerandos={resConsiderandos}
              onChangeConsiderandos={setResConsiderandos}
              articulos={resArticulos}
              onChangeArticulos={setResArticulos}
              disposicionesFinales={resDisposicionesFinales}
              onChangeDisposicionesFinales={setResDisposicionesFinales}
              referenciasDocumentales={resReferenciasDocs}
              onChangeReferenciasDocumentales={setResReferenciasDocs}
              distribucion={resDistribucion}
              onChangeDistribucion={setResDistribucion}
              unidadesDisponibles={unidadesEmisorasData}
              readOnly={esCongelado}
              esEntornoLaboratorio={esEntornoLabEditor}
            />
          )}

          {esInforme && (
            <PanelCamposInformeTecnico
              unidadRevisionAreaId={infUnidadRevisionAreaId}
              onChangeUnidadRevisionAreaId={setInfUnidadRevisionAreaId}
              procedimientoCodigoRef={infProcedimientoRef}
              onChangeProcedimientoCodigoRef={setInfProcedimientoRef}
              antecedentes={infAntecedentes}
              onChangeAntecedentes={setInfAntecedentes}
              documentosEvaluados={infDocumentosEvaluados}
              onChangeDocumentosEvaluados={setInfDocumentosEvaluados}
              analisisTecnico={infAnalisisTecnico}
              onChangeAnalisisTecnico={setInfAnalisisTecnico}
              observacionesTecnicas={infObservaciones}
              onChangeObservacionesTecnicas={setInfObservaciones}
              conclusiones={infConclusiones}
              onChangeConclusiones={setInfConclusiones}
              recomendaciones={infRecomendaciones}
              onChangeRecomendaciones={setInfRecomendaciones}
              referenciasAnexos={infReferenciasAnexos}
              onChangeReferenciasAnexos={setInfReferenciasAnexos}
              limitacionDatosAcademicos={infLimitacionAcademica}
              onChangeLimitacionDatosAcademicos={setInfLimitacionAcademica}
              unidadesDisponibles={unidadesEmisorasData}
              readOnly={esCongelado}
              esEntornoLaboratorio={esEntornoLabEditor}
            />
          )}

          {esOficio && (
            <PanelCamposOficio
              tipoDestinatario={ofiTipoDestinatario}
              onChangeTipoDestinatario={(v) => {
                setOfiTipoDestinatario(v);
                if (v === 'INTERNO') {
                  setDestinatarioEditado(false);
                } else {
                  setDestinatarioEditado(true);
                }
              }}
              destinatarioEntidad={ofiEntidadDestino}
              onChangeDestinatarioEntidad={setOfiEntidadDestino}
              destinatarioDireccion={ofiDireccionDestino}
              onChangeDestinatarioDireccion={setOfiDireccionDestino}
              fechaDocumento={ofiFechaDocumento}
              onChangeFechaDocumento={setOfiFechaDocumento}
              anexos={ofiAnexos}
              onChangeAnexos={setOfiAnexos}
              referenciasDocs={ofiReferenciasDocs}
              onChangeReferenciasDocs={setOfiReferenciasDocs}
              readOnly={esCongelado}
              esEntornoLaboratorio={esEntornoLabEditor}
            />
          )}

          {/* Resumen compacto de Redactor y Firmante */}
          {unidadEmisoraSeleccionada && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-lg border border-slate-200 bg-slate-50/70 text-[11px]">
              <div>
                <p className="font-semibold text-slate-500 uppercase tracking-wider text-[10px]">
                  Redactor
                </p>
                <p className="text-slate-800 font-semibold mt-0.5">
                  {usuario?.nombreCompleto ?? 'Usuario en sesión'}
                </p>
                {unidadEmisoraSeleccionada.cargo_actor_actual && (
                  <p className="text-slate-500">{unidadEmisoraSeleccionada.cargo_actor_actual}</p>
                )}
              </div>
              <div>
                <p className="font-semibold text-slate-500 uppercase tracking-wider text-[10px]">
                  Firmante autorizado
                </p>
                {!firmaRequeridaDoc ? (
                  <p className="text-slate-600 mt-0.5">Sin firma digital requerida</p>
                ) : unidadEmisoraSeleccionada.firmantes_habilitados.length > 0 ? (
                  <ul className="mt-0.5 space-y-0.5 text-slate-800">
                    {unidadEmisoraSeleccionada.firmantes_habilitados.map((f) => (
                      <li key={f.usuario_id} className="font-medium">
                        {f.nombre_completo}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-amber-800 mt-0.5">
                    Sin firmante asignado en {unidadEmisoraSeleccionada.codigo}.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Fila 2: Remitente y Destinatario (Cargos reales de OrganiCore) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 bg-slate-50 rounded-lg border border-slate-200">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1 uppercase tracking-wider">
                {metaTipo.labelRemitente}
              </label>
              <input
                type="text"
                placeholder={metaTipo.placeholderCargoEmisor}
                value={remitenteCargo}
                onChange={(e) => {
                  setCargoEmisorEditado(true);
                  setRemitenteCargo(e.target.value);
                }}
                disabled={esCongelado}
                className="w-full text-xs rounded border border-slate-300 px-2.5 py-1.5 mb-2 disabled:bg-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
              <input
                type="text"
                placeholder="Nombre del remitente (opcional)"
                value={remitenteNombre}
                onChange={(e) => setRemitenteNombre(e.target.value)}
                disabled={esCongelado}
                className="w-full text-xs rounded border border-slate-300 px-2.5 py-1.5 disabled:bg-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1 uppercase tracking-wider">
                {metaTipo.labelDestinatario}
              </label>
              <input
                type="text"
                placeholder={metaTipo.placeholderCargoDestino}
                value={destinatarioCargo}
                onChange={(e) => {
                  setDestinatarioEditado(true);
                  setDestinatarioCargo(e.target.value);
                }}
                disabled={esCongelado}
                className="w-full text-xs rounded border border-slate-300 px-2.5 py-1.5 mb-2 disabled:bg-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
              <input
                type="text"
                placeholder="Nombre del destinatario (opcional)"
                value={destinatarioNombre}
                onChange={(e) => {
                  setDestinatarioEditado(true);
                  setDestinatarioNombre(e.target.value);
                }}
                disabled={esCongelado}
                className="w-full text-xs rounded border border-slate-300 px-2.5 py-1.5 disabled:bg-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
              {unidadDestinatariaSeleccionada && !unidadDestinatariaSeleccionada.responsable_oficial_vigente && (
                <p className="text-[10px] text-slate-500 mt-1">
                  Sin jefatura o titular designado en OrganiCore para {unidadDestinatariaSeleccionada.codigo}.
                </p>
              )}
            </div>
          </div>

          {/* Fila 3: Asunto y Referencia */}
          <div>
            <label htmlFor="asunto-input" className="block text-xs font-semibold text-slate-700 mb-1">
              Asunto <span className="text-red-500">*</span>
            </label>
            <input
              id="asunto-input"
              type="text"
              placeholder={metaTipo.placeholderAsunto}
              value={asunto}
              onChange={(e) => setAsunto(e.target.value)}
              maxLength={500}
              disabled={esCongelado}
              className="w-full text-xs rounded-lg border border-slate-300 px-3 py-2 text-slate-800 disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-500 transition"
            />
            <div className="flex justify-between text-[11px] text-slate-400 mt-1">
              <span>Mínimo 5 caracteres</span>
              <span>{asunto.length}/500</span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="referencia-input" className="block text-xs font-semibold text-slate-700 mb-1">
                Referencia Documental (Opcional)
              </label>
              <input
                id="referencia-input"
                type="text"
                placeholder="Ej. Oficio Múltiple N.º 012-2026-DREU"
                value={referencia}
                onChange={(e) => setReferencia(e.target.value)}
                maxLength={255}
                disabled={esCongelado}
                className="w-full text-xs rounded-lg border border-slate-300 px-3 py-2 text-slate-800 disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-500 transition"
              />
            </div>

            <div>
              <label htmlFor="expediente-cut-search" className="block text-xs font-semibold text-slate-700 mb-1">
                Expediente Relacionado por CUT {tipoConfigActual?.requiere_expediente ? '(Obligatorio)' : '(Opcional)'}
              </label>
              {expedienteId ? (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs">
                  <span className="font-mono font-semibold text-blue-900">
                    {expedienteCutLabel || expedienteId}
                  </span>
                  {!esCongelado && (
                    <button
                      type="button"
                      onClick={() => {
                        setExpedienteId('');
                        setExpedienteCutLabel('');
                        setBusquedaCut('');
                      }}
                      className="text-[11px] font-semibold text-blue-700 hover:text-blue-900 underline"
                    >
                      Desvincular
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5">
                  <input
                    id="expediente-cut-search"
                    type="text"
                    placeholder="Buscar por CUT o trámite (ej. EXP-2026-...)"
                    value={busquedaCut}
                    onChange={(e) => setBusquedaCut(e.target.value)}
                    disabled={esCongelado}
                    className="w-full text-xs rounded-lg border border-slate-300 px-3 py-2 text-slate-800 disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-500 transition"
                  />
                  {resultadosExpediente.length > 0 && !esCongelado && (
                    <div className="max-h-36 overflow-y-auto rounded-lg border border-slate-200 bg-white divide-y divide-slate-100 shadow-sm">
                      {resultadosExpediente.map((exp) => (
                        <button
                          key={exp.expediente_id}
                          type="button"
                          onClick={() => {
                            setExpedienteId(exp.expediente_id);
                            setExpedienteCutLabel(exp.codigo_expediente);
                            setBusquedaCut(exp.codigo_expediente);
                            if (esConstancia) {
                              if (exp.solicitante_persona_id) setConstSolicitantePersonaId(exp.solicitante_persona_id);
                              if (exp.solicitante_nombre && !constSolicitanteNombre) setConstSolicitanteNombre(exp.solicitante_nombre);
                              if (exp.solicitante_dni && !constSolicitanteNumDoc) setConstSolicitanteNumDoc(exp.solicitante_dni);
                              if (exp.programa_estudio_id && !constProgramaEstudioId) {
                                setConstProgramaEstudioId(exp.programa_estudio_id);
                                setConstProgramaEstudioNombre(exp.programa_estudio_nombre ?? '');
                              }
                              if (exp.tupa_codigo && !constCodigoTupa) setConstCodigoTupa(exp.tupa_codigo);
                              if (exp.tupa_denominacion && !constMotivo) setConstMotivo(exp.tupa_denominacion);
                            }
                          }}
                          className="w-full text-left px-3 py-1.5 hover:bg-blue-50 text-[11px] flex items-center justify-between gap-2"
                        >
                          <span className="font-mono font-bold text-blue-900">{exp.codigo_expediente}</span>
                          <span className="truncate text-slate-600">{exp.tupa_denominacion || exp.estado_actual}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Fila 3.5: Datos específicos exclusivos para Memorándum NSP */}
          {esPlantillaNsp && (
            <div
              data-testid="panel-datos-nsp"
              className="rounded-lg border border-amber-200 bg-amber-50/40 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-amber-900">
                  Constancia técnica de inasistencia (NSP)
                </h3>
                <span className="text-[11px] text-amber-800">
                  Solo datos documentales pertinentes (MEMORANDO_NSP_A4_V1)
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="nsp-procedimiento-tupa"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Procedimiento TUPA / Evaluación
                  </label>
                  <input
                    id="nsp-procedimiento-tupa"
                    type="text"
                    maxLength={300}
                    disabled={esCongelado}
                    value={nspProcedimientoTupa}
                    onChange={(e) => setNspProcedimientoTupa(e.target.value)}
                    placeholder="Ej. Convalidación de estudios o evaluación extraordinaria"
                    className="w-full text-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label
                    htmlFor="nsp-fecha-citacion"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Fecha de citación
                  </label>
                  <input
                    id="nsp-fecha-citacion"
                    type="text"
                    maxLength={120}
                    disabled={esCongelado}
                    value={nspFechaCitacion}
                    onChange={(e) => setNspFechaCitacion(e.target.value)}
                    placeholder="Ej. 18 de noviembre de 2026"
                    className="w-full text-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-100"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="nsp-hora-citacion"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      Hora
                    </label>
                    <input
                      id="nsp-hora-citacion"
                      type="text"
                      maxLength={60}
                      disabled={esCongelado}
                      value={nspHoraCitacion}
                      onChange={(e) => setNspHoraCitacion(e.target.value)}
                      placeholder="Ej. 10:00 h"
                      className="w-full text-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="nsp-modalidad-citacion"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      Modalidad
                    </label>
                    <input
                      id="nsp-modalidad-citacion"
                      type="text"
                      maxLength={120}
                      disabled={esCongelado}
                      value={nspModalidadCitacion}
                      onChange={(e) => setNspModalidadCitacion(e.target.value)}
                      placeholder="Presencial / Aula"
                      className="w-full text-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-100"
                    />
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <label
                    htmlFor="nsp-observacion-comision"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Observación técnica de la comisión
                  </label>
                  <input
                    id="nsp-observacion-comision"
                    type="text"
                    maxLength={500}
                    disabled={esCongelado}
                    value={nspObservacionComision}
                    onChange={(e) => setNspObservacionComision(e.target.value)}
                    placeholder="Ej. El solicitante no acudió dentro del margen horario programado."
                    className="w-full text-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-100"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Fila 4: Editor Enriquecido Dinámico según Tipo Documental (para RES se usa el panel estructurado) */}
          {!esResolucion && (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  {metaTipo.labelCuerpo} <span className="text-red-500">*</span>
                </label>
                <span className="text-[11px] text-slate-400">
                  {admiteTablasDocumento ? 'Texto enriquecido y tablas' : 'Texto enriquecido (sin tablas)'}
                </span>
              </div>
              <EditorDocumentalEnriquecido
                valueJson={contenidoEstructurado}
                fallbackText={cuerpo}
                documentKey={`${id ?? 'nuevo'}::${memorandoExistente?.actualizado_en ?? ''}::${hidratadoVersion}::${recargaNonce}`}
                readOnly={esCongelado}
                admiteTablas={admiteTablasDocumento}
                placeholder={metaTipo.placeholderCuerpo}
                maxChars={20000}
                onChange={({ json, text }) => {
                  setContenidoEstructurado(json);
                  setCuerpo(text);
                }}
              />
            </div>
          )}

          {/* Detalles técnicos y trazabilidad en acordeón colapsable */}
          <details
            data-testid="acordeon-detalles-tecnicos-doc"
            className="rounded-lg border border-slate-200 bg-slate-50/60"
          >
            <summary className="px-3.5 py-2 cursor-pointer text-[11px] font-semibold text-slate-600 hover:text-slate-900 flex items-center justify-between">
              <span>Detalles técnicos y trazabilidad</span>
              <span className="font-mono text-[10px] text-slate-400">
                {plantillaEfectiva}
              </span>
            </summary>
            <div className="px-3.5 pb-3 pt-1.5 border-t border-slate-200/70 space-y-1.5 text-[11px] text-slate-600">
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                <span>
                  Plantilla:{' '}
                  <code className="font-mono text-slate-800">{plantillaEfectiva}</code>
                  {plantillaConfigActual?.laboratorio_solo && !plantillaConfigActual?.aprobado_oficial
                    ? ' (Laboratorio)'
                    : ''}
                </span>
                <span>
                  Política:{' '}
                  {firmaRequeridaDoc
                    ? 'Numeración correlativa y firma digital PAdES'
                    : 'Consolidación interna sin firma digital'}
                </span>
              </div>
              {(memorandoExistente?.sha256_firmado || memorandoExistente?.sha256_preliminar) && (
                <div>
                  <span className="font-medium text-slate-700">SHA-256: </span>
                  <code className="font-mono text-[10px] break-all text-slate-700">
                    {memorandoExistente.sha256_firmado ?? memorandoExistente.sha256_preliminar}
                  </code>
                </div>
              )}
              {!esEdicion && tiposEnDiseno.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-slate-500">En diseño:</span>
                  {tiposEnDiseno.map((t) => (
                    <span
                      key={t.codigo}
                      className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono text-[10px]"
                    >
                      {t.codigo}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </details>

          {/* Barra de Acciones Finales */}
          <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {esEdicion && id && (
                <button
                  type="button"
                  onClick={() => setModalPdfAbierto(true)}
                  className={`inline-flex items-center px-4 py-2 border text-xs font-semibold rounded-lg transition shadow-sm ${
                    esCongelado
                      ? 'border-indigo-300 text-indigo-800 bg-indigo-50 hover:bg-indigo-100'
                      : 'border-slate-300 text-slate-700 bg-white hover:bg-slate-50'
                  }`}
                >
                  <svg className="w-4 h-4 mr-1.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                  </svg>
                  {memorandoExistente?.sha256_firmado
                    ? 'Ver PDF Firmado A4'
                    : esCongelado
                      ? 'Ver PDF A4'
                      : 'Vista previa PDF A4'}
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => navegarConConfirmacion('/documentos/institucionales')}
                className="px-4 py-2 text-xs font-medium text-slate-700 hover:text-slate-900 transition"
              >
                {esCongelado ? 'Cerrar consulta' : 'Cancelar'}
              </button>

              {!esCongelado && (
                <>
                  <button
                    type="submit"
                    disabled={guardando || tipoSeleccionadoBloqueado}
                    className="inline-flex items-center px-5 py-2 border border-transparent text-xs font-semibold rounded-lg text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed transition shadow-sm"
                  >
                    {guardando ? 'Guardando borrador...' : 'Guardar borrador'}
                  </button>

                  {esEdicion && id && !esResolucion && !firmaRequeridaDoc && (
                    <button
                      type="button"
                      onClick={manejarConsolidarSinFirma}
                      disabled={guardando || consolidarMutation.isPending}
                      className="inline-flex items-center px-4 py-2 border border-transparent text-xs font-semibold rounded-lg text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:text-slate-500 transition shadow-sm"
                    >
                      {consolidarMutation.isPending ? 'Consolidando...' : 'Consolidar Documento (Sin Firma)'}
                    </button>
                  )}

                  {esEdicion && id && !esOficio && !esConstancia && !esResolucion && firmaRequeridaDoc && (
                    <button
                      type="button"
                      onClick={abrirModalNumeracion}
                      disabled={!puedePrepararFirma || guardando || prepararMutation.isPending}
                      title={
                        capacidades?.bloqueado_por_gobernanza
                          ? capacidades.motivo_bloqueo_sigla ?? 'Sigla pendiente de aprobación oficial'
                          : !capacidades?.puede_preparar_firma
                          ? capacidades?.motivo_no_preparar_firma ?? 'Usuario sin facultad de firma'
                          : 'Numerar atómicamente y congelar versión A4 para firma digital'
                      }
                      className="inline-flex items-center px-4 py-2 border border-transparent text-xs font-semibold rounded-lg text-white bg-indigo-700 hover:bg-indigo-800 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed transition shadow-sm"
                    >
                      Preparar y Numerar para Firma
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </form>
      </div>
        </div>

        {/* PANEL DERECHO: Vista Previa Institucional A4 en Tiempo Real */}
        <div
          className={`lg:col-span-6 lg:sticky lg:top-4 ${
            panelMovilActivo === 'PREVIEW' ? 'block' : 'hidden lg:block'
          }`}
        >
          <PanelVistaPreviaA4
            documentoId={id}
            estadoDocumento={estadoActual}
            esCongelado={esCongelado}
            esFirmadoPades={Boolean(memorandoExistente?.sha256_firmado)}
            plantillaCodigo={plantillaEfectiva}
            numeroDocumento={memorandoExistente?.numero_documento}
            payloadVistaPrevia={payloadVistaPrevia}
            versionGuardadaKey={`${estadoActual}::${memorandoExistente?.actualizado_en ?? ''}::${memorandoExistente?.sha256_preliminar ?? ''}::${memorandoExistente?.sha256_firmado ?? ''}`}
          />
        </div>
      </div>

      {/* Modal de Confirmación de Salida con Cambios sin Guardar */}
      {modalSalidaPendiente && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          data-testid="modal-cambios-sin-guardar"
        >
          <div className="w-full max-w-md bg-white rounded-xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 bg-amber-50 border-b border-amber-200 flex items-center gap-2.5">
              <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0" />
              <h3 className="text-sm font-bold text-amber-950">
                Cambios sin guardar en el borrador
              </h3>
            </div>
            <div className="p-5 text-xs text-slate-700 space-y-2">
              <p>
                Ha realizado modificaciones en el contenido o metadatos de este documento que aún no han sido guardadas en el servidor.
              </p>
              <p className="text-slate-500">
                Si sale ahora, los cambios no guardados se perderán.
              </p>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalSalidaPendiente(null)}
                className="px-3.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition"
              >
                Seguir editando
              </button>
              <button
                type="button"
                onClick={() => {
                  const dest = modalSalidaPendiente;
                  setModalSalidaPendiente(null);
                  navigate(dest);
                }}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition"
              >
                Descartar cambios y salir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Confirmación Previa a la Numeración */}
      {modalConfirmarNumeracion && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-confirmar-num-title"
        >
          <div className="w-full max-w-lg bg-white rounded-xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 bg-indigo-900 text-white">
              <h3 id="modal-confirmar-num-title" className="text-sm font-bold">
                Confirmar Numeración Oficial y Congelamiento Documental
              </h3>
              <p className="text-[11px] text-indigo-200 mt-0.5">
                Transición irreversible BORRADOR → PENDIENTE_FIRMA
              </p>
            </div>

            <div className="p-6 space-y-4 text-xs text-slate-700">
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-950">
                <p className="font-bold">Advertencia normativa:</p>
                <ul className="list-disc pl-4 mt-1 space-y-1">
                  <li>Se asignará de manera atómica el siguiente correlativo anual de la unidad emisora.</li>
                  <li>Los números asignados no pueden editarse, devolverse ni reutilizarse.</li>
                  <li>El texto del {metaTipo.palabraCorto} quedará congelado y generará su PDF definitivo pendiente de firma DNIe.</li>
                </ul>
              </div>

              <div className="space-y-1 bg-slate-50 p-3 rounded border border-slate-200">
                <div><span className="font-semibold">Unidad emisora:</span> {memorandoExistente?.area_emisora_nombre}</div>
                <div><span className="font-semibold">Sigla oficial aprobada:</span> {capacidades?.sigla_documental}</div>
                <div><span className="font-semibold">Asunto:</span> {asunto}</div>
                <div>
                  <span className="font-semibold">Clave de idempotencia:</span>{' '}
                  <code className="font-mono text-[10px]">{claveIdempotenciaActiva}</code>
                </div>
              </div>

              <label className="flex items-start space-x-2 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={confirmacionMarcada}
                  onChange={(e) => setConfirmacionMarcada(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-indigo-700 focus:ring-indigo-500"
                />
                <span className="text-xs font-medium text-slate-800">
                  Confirmo el contenido definitivo y autorizo el consumo del correlativo institucional para preparar este {metaTipo.palabraCorto} para firma.
                </span>
              </label>
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex justify-end space-x-3">
              <button
                type="button"
                onClick={() => setModalConfirmarNumeracion(false)}
                disabled={prepararMutation.isPending}
                className="px-4 py-2 text-xs font-medium text-slate-700 hover:text-slate-900"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={ejecutarPrepararParaFirma}
                disabled={!confirmacionMarcada || prepararMutation.isPending}
                className="px-4 py-2 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg disabled:opacity-50 transition"
              >
                {prepararMutation.isPending ? 'Numerando y congelando...' : 'Confirmar y Numerar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Vista Previa / PDF Preparado */}
      {id && (
        <ModalVistaPreviaPdf
          documentoId={id}
          asunto={asunto}
          estado={estadoActual}
          numeroDocumento={memorandoExistente?.numero_documento}
          isOpen={modalPdfAbierto}
          onClose={() => setModalPdfAbierto(false)}
        />
      )}
    </div>
  );
};

export default EditarMemorandoPage;
