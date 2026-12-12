import type { IdentificacionData } from '../../../types/tramiteWizardState';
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
 * - Validación de tamaño máximo de archivo (20 MiB según el contrato de radicación).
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
import { apiClient } from '../../../api/client';
import { usePresignedUpload } from '../../../hooks/usePresignedUpload';
import { useAuthStore } from '../../../stores/authStore';
import { publicAvailability, resetPublicSubmission, type DisponibilidadPublica } from '../../../services/radicacionPublicaService';
import { DocumentacionRequisitos, type DestinoCarga } from '../DocumentacionRequisitos';
import { ResumenDocumental } from '../ResumenDocumental';
import { calcularFoliacionFront } from '../../../utils/foliacion';
import type { DocumentacionTramite } from '../../../types/documentacionTramite';
import {
  consultarDocumentacion,
  esRequisitoDni,
  validarAdjuntosRequisitos,
  autoAsociarArchivosRequisitos,
} from '../../../services/documentacionTramiteService';

export interface StepDocumentosProps {
  /** Datos reactivos del paso de documentos */
  data: DocumentosData;
  identidadPublica?:IdentificacionData;
  /** Despachador de acciones atómicas hacia el reducer del wizard */
  dispatch: React.Dispatch<WizardAction>;
  /** Callback para avanzar al siguiente paso del asistente */
  onNext: () => void;
  /** Callback para retroceder al paso anterior */
  onBack: () => void;
  /** Indicador de procesamiento asíncrono o bloqueo de formulario */
  isSubmitting?: boolean;
}

// Referencias heredadas solo para rotular borradores antiguos; no se ofrecen para nuevas selecciones.
const CATALOGO_TUPA_INSTITUCIONAL = [
  {
    id: 'TUPA-01',
    nombre: 'Certificado Oficial de Estudios (Por Semestre o Ciclo Completo)',
    unidad: 'Secretaría Académica',
  },
  {
    id: 'TUPA-02',
    nombre: 'Constancia de Matrícula, Egresado y No Adeudo',
    unidad: 'Dirección de Asuntos Académicos',
  },
  {
    id: 'TUPA-03',
    nombre: 'Expedición de Título Profesional Técnico a Nombre de la Nación',
    unidad: 'Área de Titulación y Grados',
  },
  {
    id: 'TUPA-04',
    nombre: 'Rectificación de Matrícula o Reserva de Vacante Temporal',
    unidad: 'Jefatura de Unidad Académica',
  },
  {
    id: 'TUPA-05',
    nombre: 'Convalidación y Homologación de Unidades Didácticas (Módulos)',
    unidad: 'Coordinación de Programas de Estudio',
  },
  {
    id: 'LIBRE-01',
    nombre: 'Solicitud Formal General / Trámite Libre Institucional',
    unidad: 'Mesa de Partes General',
  },
] as const;

const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024; // Límite del contrato de radicación.

const PROGRAMAS_OFICIALES_FALLBACK = [
  { programaId: 'a30f5434-56f6-4277-aae1-6edecba602fb', codigo: 'AOT', nombre: 'Administración de Operaciones Turísticas' },
  { programaId: '3f813404-3adb-49dd-b8e1-43ff6282b059', codigo: 'ASAD', nombre: 'Asistencia Administrativa' },
  { programaId: 'dae65e99-4dc6-41d6-9051-957e1dddc17b', codigo: 'CCIV', nombre: 'Construcción Civil' },
  { programaId: '48c473b2-d115-43fd-b92b-580df720de45', codigo: 'CONT', nombre: 'Contabilidad' },
  { programaId: '8b923f4d-2dd0-4ec4-a59c-4a2d372a696a', codigo: 'DSI', nombre: 'Desarrollo de Sistemas de Información' },
  { programaId: '47b466ae-0b73-467b-8006-392b7043e176', codigo: 'EIND', nombre: 'Electricidad Industrial' },
  { programaId: '043182e6-573f-470e-bd62-31ba5d19ae18', codigo: 'ENF', nombre: 'Enfermería Técnica' },
  { programaId: '2ce8c852-e21d-43da-8202-f15761f28365', codigo: 'ADE', nombre: 'Gestión Administrativa (ADE)' },
  { programaId: 'ea162378-45fc-4a04-a89d-8f8a1057ab0a', codigo: 'MAUT', nombre: 'Mecatrónica Automotriz' },
  { programaId: '85b6bfb6-0b03-44a1-8f30-88ce53f67442', codigo: 'MFOR', nombre: 'Manejo Forestal' },
  { programaId: 'aba693e2-34f9-4e93-9c1c-ba6ae565e125', codigo: 'PAGR', nombre: 'Producción Agropecuaria' },
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TipoDocumentalFormal {
  codigo: string;
  nombre: string;
  obligatorio?: boolean;
}

interface TipoTramiteFormal {
  id: string;
  codigo: string;
  codigoVisible?: string;
  numeroVisible?: string;
  codigoInterno?: string;
  denominacion: string;
  unidad_organica: string | null;
  unidadResponsable?: string;
  categoriaVisible?: string;
  familiaFuncional?: string;
  modalidadAtencion?: string;
  requiereDisponibilidad?: boolean;
  tarifaVisible?: string;
  esTarifaVariable?: boolean;
  unidadCobro?: string;
  plazoVisible?: string;
  asuntoSugerido?: string;
  descripcion?: string | null;
  vigente: true;
  costoFuente?: string;
  tipos_documentales?: TipoDocumentalFormal[] | null;
}

const CATEGORIAS_VISIBLES_ORDEN = [
  'Trámites Documentarios',
  'Servicios Académicos',
  'Alquileres y Servicios',
  'Venta de Productos',
  'Pagos Directos en Caja',
  'Gestión Interna Académica',
] as const;

function validarTiposFormales(data: unknown): TipoTramiteFormal[] | null {
  if (!Array.isArray(data)) return null;
  const tipos: TipoTramiteFormal[] = [];
  const ids = new Set<string>();
  const codigos = new Set<string>();

  for (const item of data) {
    if (
      typeof item !== 'object' || item === null ||
      !('id' in item) || typeof item.id !== 'string' || !UUID_RE.test(item.id) ||
      !('codigo' in item) || typeof item.codigo !== 'string' || !item.codigo.trim() ||
      !('denominacion' in item) || typeof item.denominacion !== 'string' || !item.denominacion.trim() ||
      !('vigente' in item) || item.vigente !== true ||
      !('unidad_organica' in item) ||
      (item.unidad_organica !== null && typeof item.unidad_organica !== 'string') ||
      ('descripcion' in item && item.descripcion !== null && typeof item.descripcion !== 'string')
    ) return null;

    const id = item.id.toLowerCase();
    const codigo = item.codigo.trim();
    if (ids.has(id) || codigos.has(codigo)) return null;
    ids.add(id);
    codigos.add(codigo);
    let tiposDocumentales: TipoDocumentalFormal[] | undefined;
    if ('tipos_documentales' in item && Array.isArray((item as Record<string, unknown>).tipos_documentales)) {
      tiposDocumentales = ((item as Record<string, unknown>).tipos_documentales as unknown[])
        .filter((td): td is { codigo: string; nombre: string; obligatorio?: boolean } =>
          typeof td === 'object' && td !== null && 'codigo' in td && 'nombre' in td
        )
        .map(td => ({
          codigo: String(td.codigo),
          nombre: String(td.nombre),
          obligatorio: Boolean(td.obligatorio),
        }));
    }

    const itemObj = item as Record<string, unknown>;
    const codigoVisible = typeof itemObj.codigoVisible === 'string' ? itemObj.codigoVisible : codigo;
    const numeroVisible = typeof itemObj.numeroVisible === 'string' ? itemObj.numeroVisible : undefined;
    const codigoInterno = typeof itemObj.codigoInterno === 'string' ? itemObj.codigoInterno : codigo;
    const costoFuente = typeof itemObj.costoFuente === 'string' ? itemObj.costoFuente : undefined;

    tipos.push({
      id: item.id,
      codigo: codigoVisible,
      codigoVisible,
      numeroVisible,
      codigoInterno,
      denominacion: item.denominacion.trim(),
      unidad_organica: item.unidad_organica,
      unidadResponsable: typeof itemObj.unidadResponsable === 'string' ? itemObj.unidadResponsable : undefined,
      categoriaVisible: typeof itemObj.categoriaVisible === 'string' ? itemObj.categoriaVisible : undefined,
      familiaFuncional: typeof itemObj.familiaFuncional === 'string' ? itemObj.familiaFuncional : undefined,
      modalidadAtencion: typeof itemObj.modalidadAtencion === 'string' ? itemObj.modalidadAtencion : undefined,
      requiereDisponibilidad: typeof itemObj.requiereDisponibilidad === 'boolean' ? itemObj.requiereDisponibilidad : undefined,
      tarifaVisible: typeof itemObj.tarifaVisible === 'string' ? itemObj.tarifaVisible : undefined,
      esTarifaVariable: typeof itemObj.esTarifaVariable === 'boolean' ? itemObj.esTarifaVariable : undefined,
      unidadCobro: typeof itemObj.unidadCobro === 'string' ? itemObj.unidadCobro : undefined,
      plazoVisible: typeof itemObj.plazoVisible === 'string' ? itemObj.plazoVisible : undefined,
      asuntoSugerido: typeof itemObj.asuntoSugerido === 'string' ? itemObj.asuntoSugerido : undefined,
      descripcion: 'descripcion' in item ? item.descripcion as string | null : undefined,
      vigente: true,
      costoFuente,
      tipos_documentales: tiposDocumentales,
    });
  }
  return [...tipos].sort((a, b) => a.codigo.localeCompare(b.codigo, undefined, { numeric: true }));
}

export const StepDocumentos: React.FC<StepDocumentosProps> = ({
  data,
  identidadPublica,
  dispatch,
  onNext,
  onBack,
  isSubmitting = false,
}) => {
  const formId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cargaEnCurso = useRef(false);
  const vistasPdf = useRef<Record<string, string>>({});
  const [vistas, setVistas] = useState<Record<string, string>>({});
  useEffect(() => () => { Object.values(vistasPdf.current).forEach(url => URL.revokeObjectURL(url)); }, []);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [fileError, setFileError] = useState<string | null>(null);
  const [documentacion, setDocumentacion] = useState<DocumentacionTramite | null>(null);
  const [falloDocumentacion, setErrorDocumentacion] = useState<{ id: string; mensaje: string } | null>(null);
  const errorDocumentacion = falloDocumentacion?.id === data.tipoTramiteId ? falloDocumentacion.mensaje : null;
  const esPublico = !useAuthStore(auth => auth.isAuthenticated);
  const [disponibilidad, setDisponibilidad] = useState<DisponibilidadPublica[]>([]);
  const [errorDisponibilidad, setErrorDisponibilidad] = useState<string | null>(null);
  const esCertificadoEstudios = useMemo(() => {
    if (!documentacion) return false;
    return (
      documentacion.codigo === 'SUZ26-035' ||
      /certificado\s+de\s+estudios\s+superiores/i.test(documentacion.denominacion)
    );
  }, [documentacion]);

  const [programasEstudio, setProgramasEstudio] = useState<Array<{
    programaId: string;
    codigo: string;
    nombre: string;
  }>>([]);
  const [cargandoProgramas, setCargandoProgramas] = useState(false);

  const vinculosAcademicos = useMemo(
    () => identidadPublica?.vinculosAcademicos ?? [],
    [identidadPublica?.vinculosAcademicos],
  );

  const programasDisponibles = useMemo(() => {
    const catalogoBase = programasEstudio.length > 0 ? programasEstudio : PROGRAMAS_OFICIALES_FALLBACK;
    if (!esPublico && vinculosAcademicos.length > 0) {
      const idsVinculados = new Set(vinculosAcademicos.map((v) => v.programaId));
      const codigosVinculados = new Set(vinculosAcademicos.map((v) => v.programaCodigo.toUpperCase()));
      const filtrados = catalogoBase.filter(
        (p) =>
          idsVinculados.has(p.programaId) ||
          codigosVinculados.has(p.codigo.toUpperCase()) ||
          (p.codigo.toUpperCase() === 'GAD' && codigosVinculados.has('ADE')) ||
          (p.codigo.toUpperCase() === 'ADE' && codigosVinculados.has('GAD')),
      );
      if (filtrados.length > 0) return filtrados;
    }
    return catalogoBase;
  }, [programasEstudio, esPublico, vinculosAcademicos]);

  // Autocompletar automáticamente la carrera cuando el usuario autenticado tiene 1 programa vinculado
  useEffect(() => {
    if (esCertificadoEstudios && !esPublico && vinculosAcademicos.length === 1 && programasDisponibles.length > 0) {
      const yaValido = Boolean(data.programaId) && programasDisponibles.some((p) => p.programaId === data.programaId);
      if (!yaValido) {
        const match = programasDisponibles.find(
          (p) =>
            p.programaId === vinculosAcademicos[0].programaId ||
            p.codigo.toUpperCase() === vinculosAcademicos[0].programaCodigo.toUpperCase(),
        ) ?? programasDisponibles[0];
        if (match?.programaId) {
          dispatch({ type: 'UPDATE_DOCUMENTOS', payload: { programaId: match.programaId } });
        }
      }
    }
  }, [esCertificadoEstudios, esPublico, data.programaId, vinculosAcademicos, programasDisponibles, dispatch]);

  useEffect(() => {
    let activo = true;
    if (esCertificadoEstudios && programasEstudio.length === 0) {
      setCargandoProgramas(true);
      const url = esPublico
        ? '/api/v1/tramites/publico/programas-estudio'
        : '/api/v1/tramites/programas-estudio';
      apiClient.get<Array<{
        programaId: string;
        codigo: string;
        nombre: string;
      }>>(url)
        .then((res) => {
          if (activo && Array.isArray(res.data) && res.data.length > 0) {
            setProgramasEstudio(res.data);
          }
        })
        .catch(() => {
          // Fallback a catálogo canónico
        })
        .finally(() => {
          if (activo) setCargandoProgramas(false);
        });
    }
    return () => { activo = false; };
  }, [esCertificadoEstudios, esPublico, programasEstudio.length]);
  useEffect(() => {
    let vigente = true;
    publicAvailability().then(result => { if (vigente) setDisponibilidad(result); })
      .catch(() => { if (vigente) setErrorDisponibilidad('No se pudo comprobar la admisibilidad pública. Inténtelo más tarde.'); });
    return () => { vigente = false; };
  }, [esPublico]);
  const bloqueoPublico = esPublico ? errorDisponibilidad ??
    (disponibilidad.find(t => t.id === data.tipoTramiteId)?.habilitado ? null :
      disponibilidad.find(t => t.id === data.tipoTramiteId)?.motivo ?? 'Seleccione un procedimiento y espere la comprobación de sus condiciones de radicación pública.') : null;
  const subida = usePresignedUpload({ diferirRegistroAdjunto: true, publicMode: esPublico, publicProcedureId: data.tipoTramiteId });
  const cancelarSubida = subida.cancel;
  const procedimientoActualRef = useRef(data.tipoTramiteId);
  const cargandoArchivo = !['idle', 'success', 'cancelled', 'error'].includes(subida.status);
  useEffect(() => () => cancelarSubida(), [cancelarSubida]);
  useEffect(() => {
    if (procedimientoActualRef.current === data.tipoTramiteId) return;
    procedimientoActualRef.current = data.tipoTramiteId;
    cancelarSubida();
    setFileError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    Object.values(vistasPdf.current).forEach(url => URL.revokeObjectURL(url));
    vistasPdf.current = {}; setVistas({});
  }, [data.tipoTramiteId, cancelarSubida]);
  const [tiposFormalesBase, setTiposFormales] = useState<TipoTramiteFormal[]>([]);
  const tiposFormales = useMemo(() => tiposFormalesBase.map(tipo => ({
    ...tipo,
    tipos_documentales: (tipo.tipos_documentales ?? []).filter(t => t.codigo !== 'COMPROBANTE_PAGO' && t.codigo !== 'FUT'),
  })), [tiposFormalesBase]);
  const [busquedaProcedimiento, setBusquedaProcedimiento] = useState('');
  const [categoriaActiva, setCategoriaActiva] = useState<string>('Todos');
  const asuntoEditadoManualmenteRef = useRef<boolean>(false);
  const ultimoAsuntoSugeridoRef = useRef<string>('');

  const conteosPorCategoria = useMemo(() => {
    const mapa: Record<string, number> = { Todos: tiposFormales.length };
    for (const cat of CATEGORIAS_VISIBLES_ORDEN) mapa[cat] = 0;
    for (const t of tiposFormales) {
      if (t.categoriaVisible && t.categoriaVisible in mapa) {
        mapa[t.categoriaVisible] += 1;
      }
    }
    return mapa;
  }, [tiposFormales]);

  const tieneCategoriasCatalogo = useMemo(
    () => tiposFormales.some((t) => Boolean(t.categoriaVisible)),
    [tiposFormales],
  );

  const tiposVisibles = useMemo(() => {
    const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const q = norm(busquedaProcedimiento.trim());
    return tiposFormales.filter((t) => {
      const matchCat = categoriaActiva === 'Todos' || !t.categoriaVisible || t.categoriaVisible === categoriaActiva;
      if (!matchCat) return false;
      if (!q) return true;
      return norm(`${t.codigo} ${t.numeroVisible ?? ''} ${t.codigoInterno ?? ''} ${t.denominacion} ${t.unidadResponsable ?? ''} ${t.categoriaVisible ?? ''}`).includes(q);
    });
  }, [tiposFormales, busquedaProcedimiento, categoriaActiva]);
  const [cargandoCatalogo, setCargandoCatalogo] = useState(true);
  const [errorCatalogo, setErrorCatalogo] = useState<string | null>(null);
  const [intentoCatalogo, setIntentoCatalogo] = useState(0);
  const reintentarConsulta = () => {
    setCargandoCatalogo(true); setErrorCatalogo(null); setIntentoCatalogo(i => i+1);
  };
  const [camposFut, setCamposFut] = useState<Array<{
    clave: string;
    etiqueta: string;
    placeholder?: string;
    tipo: 'texto' | 'numero' | 'fecha' | 'select' | 'textarea';
    opciones?: string[];
    ayuda?: string;
  }>>([]);
  useEffect(() => {
    const controller = new AbortController();
    if (!UUID_RE.test(data.tipoTramiteId)) {
      setCamposFut([]);
      return () => controller.abort();
    }
    const ruta = esPublico
      ? `/api/v1/tramites/publico/procedimientos/${encodeURIComponent(data.tipoTramiteId)}/campos-fut`
      : `/api/v1/tramites/procedimientos/${encodeURIComponent(data.tipoTramiteId)}/campos-fut`;
    apiClient
      .get<{ campos?: Array<{ clave: string; etiqueta: string; placeholder?: string; tipo: 'texto' | 'numero' | 'fecha' | 'select' | 'textarea'; opciones?: string[]; ayuda?: string }> }>(ruta, { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted && Array.isArray(res.data?.campos)) {
          setCamposFut(res.data.campos);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setCamposFut([]);
      });
    return () => controller.abort();
  }, [data.tipoTramiteId, esPublico]);

  useEffect(() => {
    const controller = new AbortController();
    if (UUID_RE.test(data.tipoTramiteId)) {
      consultarDocumentacion(data.tipoTramiteId, controller.signal)
        .then(detalle => {
          if (!controller.signal.aborted) {
            setDocumentacion(detalle);
            setErrorDocumentacion(null);
          }
        })
        .catch(() => { if (!controller.signal.aborted) setErrorDocumentacion({ id: data.tipoTramiteId, mensaje: 'No se pudieron verificar los requisitos y la tarifa. Reintente antes de continuar.' }); });
    }
    return () => controller.abort();
  }, [data.tipoTramiteId, intentoCatalogo]);
  const [desplegableAbierto, setDesplegableAbierto] = useState(false);
  const [indiceResaltado, setIndiceResaltado] = useState<number>(-1);
  const selectorRef = useRef<HTMLDivElement>(null);
  const botonTriggerRef = useRef<HTMLButtonElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const manejarClickFuera = (e: MouseEvent) => {
      if (selectorRef.current && !selectorRef.current.contains(e.target as Node)) {
        setDesplegableAbierto(false);
      }
    };
    if (desplegableAbierto) {
      document.addEventListener('mousedown', manejarClickFuera);
      return () => document.removeEventListener('mousedown', manejarClickFuera);
    }
  }, [desplegableAbierto]);

  useEffect(() => {
    if (desplegableAbierto && listboxRef.current && indiceResaltado >= 0) {
      const itemEl = listboxRef.current.querySelector(`[data-index="${indiceResaltado}"]`) as HTMLElement;
      if (itemEl && typeof itemEl.scrollIntoView === 'function') {
        itemEl.scrollIntoView({ block: 'nearest' });
      }
    }
  }, [indiceResaltado, desplegableAbierto]);

  const seleccionarOpcion = (id: string) => {
    const cambioProcedimiento = id !== data.tipoTramiteId;
    if (cambioProcedimiento) {
      if (esPublico) resetPublicSubmission();
      procedimientoActualRef.current = id;
      subida.cancel();
      setFileError(null);
      Object.values(vistasPdf.current).forEach(url => URL.revokeObjectURL(url));
      vistasPdf.current = {}; setVistas({});
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
    const elegido = tiposFormales.find((t) => t.id === id);
    const payloadActualizacion: Partial<DocumentosData> = {
      tipoTramiteId: id,
    };
    if (cambioProcedimiento) {
      // Limpiar campos particulares y carrera para que nunca se mezclen entre procedimientos
      payloadActualizacion.datosProcedimiento = {};
      payloadActualizacion.programaId = '';
      const asuntoActual = data.asunto.trim();
      const puedeAutocompletar =
        !asuntoEditadoManualmenteRef.current ||
        asuntoActual.length === 0 ||
        asuntoActual === ultimoAsuntoSugeridoRef.current;
      if (puedeAutocompletar && elegido?.asuntoSugerido) {
        payloadActualizacion.asunto = elegido.asuntoSugerido;
        ultimoAsuntoSugeridoRef.current = elegido.asuntoSugerido;
        asuntoEditadoManualmenteRef.current = false;
      } else if (!id && !asuntoEditadoManualmenteRef.current) {
        payloadActualizacion.asunto = '';
        ultimoAsuntoSugeridoRef.current = '';
      }
    }
    dispatch({ type: 'UPDATE_DOCUMENTOS', payload: payloadActualizacion });
    markTouched('tipoTramiteId');
    setDesplegableAbierto(false);
    setBusquedaProcedimiento('');
    botonTriggerRef.current?.focus();
  };


  const manejarKeyDownTrigger = (e: React.KeyboardEvent) => {
    if (isSubmitting || cargandoCatalogo) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!desplegableAbierto) {
        setDesplegableAbierto(true);
        const idxActual = tiposVisibles.findIndex((t) => t.id === data.tipoTramiteId);
        setIndiceResaltado(idxActual >= 0 ? idxActual : 0);
      } else if (e.key === 'ArrowDown') {
        setIndiceResaltado((prev) => (prev < tiposVisibles.length - 1 ? prev + 1 : 0));
      } else if (e.key === 'ArrowUp') {
        setIndiceResaltado((prev) => (prev > 0 ? prev - 1 : tiposVisibles.length - 1));
      } else if (e.key === 'Enter' || e.key === ' ') {
        if (indiceResaltado >= 0 && indiceResaltado < tiposVisibles.length) {
          seleccionarOpcion(tiposVisibles[indiceResaltado].id);
        }
      }
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      setDesplegableAbierto(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();

    apiClient.get<unknown>('/api/v1/tramites/tipos', { signal: controller.signal })
      .then((respuesta) => {
        if (controller.signal.aborted) return;
        const tipos = validarTiposFormales(respuesta.data);
        if (!tipos) {
          setTiposFormales([]);
          setErrorCatalogo('El catálogo formal devolvió datos incompletos o ambiguos. No se puede seleccionar un procedimiento para radicar.');
          return;
        }
        setTiposFormales(tipos);
        const paramTupa =
          typeof window !== 'undefined'
            ? new URLSearchParams(window.location.search).get('tupa')?.trim().toUpperCase()
            : undefined;
        if (paramTupa && !data.tipoTramiteId) {
          const match = tipos.find(
            (t) =>
              t.codigoInterno?.toUpperCase() === paramTupa ||
              t.codigo.toUpperCase() === paramTupa ||
              t.codigoVisible?.toUpperCase() === paramTupa ||
              t.id.toUpperCase() === paramTupa,
          );
          if (match) {
            const payloadPre: Partial<DocumentosData> = { tipoTramiteId: match.id };
            if (!data.asunto.trim() && match.asuntoSugerido) {
              payloadPre.asunto = match.asuntoSugerido;
              ultimoAsuntoSugeridoRef.current = match.asuntoSugerido;
              asuntoEditadoManualmenteRef.current = false;
            }
            dispatch({ type: 'UPDATE_DOCUMENTOS', payload: payloadPre });
          }
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setTiposFormales([]);
          setErrorCatalogo('No se pudo consultar el catálogo formal de trámites. Reintente antes de continuar.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setCargandoCatalogo(false);
      });

    return () => controller.abort();
  }, [intentoCatalogo]);

  // ===========================================================================
  // VALIDACIÓN REACTIVA EN TIEMPO REAL
  // ===========================================================================
  const errors = useMemo(() => {
    const errs: Record<string, string> = {};

    // 1. Procedimiento Institucional
    if (cargandoCatalogo || errorCatalogo) {
      errs.tipoTramiteId = 'Debe verificarse el catálogo formal antes de continuar.';
    } else if (!data.tipoTramiteId.trim()) {
      errs.tipoTramiteId = 'Debe seleccionar un procedimiento institucional o trámite TUPA.';
    } else if (!tiposFormales.some((tipo) => tipo.id === data.tipoTramiteId)) {
      errs.tipoTramiteId = 'La selección guardada no pertenece al catálogo formal vigente. Seleccione nuevamente un tipo disponible.';
    }

    // 1B. Carrera / Programa de Estudios para Certificado de Estudios
    if (esCertificadoEstudios && !data.programaId) {
      errs.programaId = 'Debe seleccionar la carrera o programa de estudios correspondiente al certificado solicitado.';
    }

    // 2. Asunto / Petitorio sucinto
    const asuntoTrim = data.asunto.trim();
    if (!asuntoTrim) {
      errs.asunto = 'El asunto o petitorio sucinto es obligatorio.';
    } else if (asuntoTrim.length < 10) {
      errs.asunto = `El asunto debe contener al menos 10 caracteres (actual: ${asuntoTrim.length}).`;
    } else if (asuntoTrim.length > 500) {
      errs.asunto = 'El asunto no puede superar los 500 caracteres.';
    }

    // 3. Cantidad de Folios
    if (!Number.isInteger(data.numeroFolios) ||
      (data.archivos.length === 0 ? data.numeroFolios !== 0 : data.numeroFolios < 1)) {
      errs.numeroFolios = data.archivos.length === 0 ? 'Sin documentos adjuntos, la cantidad de folios debe ser 0.' : 'La cantidad de folios debe ser al menos 1 folio útil.';
    } else if (data.numeroFolios > 5000) {
      errs.numeroFolios = 'La cantidad máxima por expediente es de 5000 folios.';
    }

    // 4. Archivos adjuntos obligatorios
    if (data.archivos.some((archivo) =>
      !archivo.storageUrl || !/^expedientes\/\d{4}\/[0-9a-f-]+\.(pdf|jpe?g|png)$/i.test(archivo.storageUrl) ||
      !/^[0-9a-f]{64}$/i.test(archivo.hashSha256) ||
      !Number.isInteger(archivo.peso) || archivo.peso <= 0 || archivo.peso > MAX_FILE_SIZE_BYTES
    )) {
      errs.archivos = 'Hay archivos sin una referencia de almacenamiento válida. Retire los archivos locales o de demostración y cargue el documento antes de continuar.';
    }

    if (data.tipoTramiteId && (!documentacion || documentacion.id !== data.tipoTramiteId || errorDocumentacion)) {
      errs.tipoTramiteId = errorDocumentacion ?? 'Consultando requisitos y tarifa del procedimiento…';
    } else if (!errs.archivos && documentacion) {
      const documental = validarAdjuntosRequisitos(documentacion, data.archivos);
      if (documental) errs.archivos = documental;
    }

    return errs;
  }, [data, cargandoCatalogo, errorCatalogo, tiposFormales, documentacion, errorDocumentacion, esCertificadoEstudios]);

  const isValid = Object.keys(errors).length === 0 && !bloqueoPublico;
  const tipoSeleccionado = tiposFormales.find((tipo) => tipo.id === data.tipoTramiteId);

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
  const { documentosFoliados, totalFolios } = useMemo(() => {
    return calcularFoliacionFront(data.archivos);
  }, [data.archivos]);

  useEffect(() => {
    if (data.numeroFolios !== totalFolios) {
      dispatch({
        type: 'UPDATE_DOCUMENTOS',
        payload: { numeroFolios: totalFolios },
      });
    }
  }, [data.archivos.length, totalFolios, data.numeroFolios, dispatch]);

  const procesarArchivosSeleccionados = async (
    files: File[],
    destino: DestinoCarga = { clasificacion: 'ANEXO' },
  ) => {
    if (bloqueoPublico) { setFileError(bloqueoPublico); return; }
    if (cargandoArchivo || cargaEnCurso.current) return;
    setFileError(null);
    if (!files.length) return;
    const procedimientoDeCarga = data.tipoTramiteId;
    let archivosActuales = data.archivos.filter(a => !destino.sustituir || a.storageUrl !== destino.sustituir);
    cargaEnCurso.current = true;
    try {
      if (archivosActuales.length + files.length > (esPublico ? 8 : 30)) {
        throw new Error(esPublico ? 'Se admiten hasta 8 archivos por solicitud pública.' : 'Se admiten hasta 30 archivos por solicitud.');
      }
      if (esPublico && archivosActuales.reduce((s,a) => s+a.peso,0) + files.reduce((s,f) => s+f.size,0) > 50*1024*1024) {
        throw new Error('Los archivos adjuntos no pueden superar 50 MB en total.');
      }
      for (const file of files) {
        const lower = file.name.toLowerCase();
        const reqDestino = documentacion
          ? [...documentacion.requisitos, ...documentacion.anexos].find((r) => r.id === destino.requisitoId)
          : undefined;
        const esDniDestino = Boolean(reqDestino && esRequisitoDni(reqDestino));
        const admiteImagenes = Boolean(
          (esDniDestino && destino.caraDocumento !== 'AMBAS_CARAS') ||
          reqDestino?.formatosAdmitidos?.some((f) => f === 'image/jpeg' || f === 'image/png')
        );
        const esPdf = lower.endsWith('.pdf') && (!file.type || file.type === 'application/pdf');
        const esImg =
          admiteImagenes &&
          (lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.png')) &&
          (!file.type || file.type === 'image/jpeg' || file.type === 'image/png');
        if (!esPdf && !esImg) {
          throw new Error(
            destino.caraDocumento === 'AMBAS_CARAS'
              ? 'El archivo seleccionado no tiene un formato permitido. Para presentar ambas caras en un solo archivo, adjunta un PDF.'
              : admiteImagenes
                ? 'El archivo seleccionado no tiene un formato permitido. Usa PDF, JPG, JPEG o PNG.'
                : 'El archivo seleccionado no tiene un formato permitido. Usa formato PDF.'
          );
        }
        if (destino.requisitoId) {
          if (destino.caraDocumento === 'FRONTAL' || destino.caraDocumento === 'POSTERIOR') {
            archivosActuales = archivosActuales.filter(
              (a) =>
                a.requisitoId !== destino.requisitoId ||
                (a.caraDocumento !== destino.caraDocumento && a.caraDocumento !== 'AMBAS_CARAS' && Boolean(a.caraDocumento)),
            );
          } else if (destino.caraDocumento === 'AMBAS_CARAS' || esDniDestino) {
            archivosActuales = archivosActuales.filter((a) => a.requisitoId !== destino.requisitoId);
          } else if (destino.sustituir) {
            archivosActuales = archivosActuales.filter((a) => a.storageUrl !== destino.sustituir);
          }
        }
        if (file.size <= 0 || file.size > MAX_FILE_SIZE_BYTES) throw new Error('El archivo debe tener contenido y no superar 20 MB.');
        if (archivosActuales.some(a => a.nombre.toLowerCase() === file.name.toLowerCase())) throw new Error(`Ya adjuntaste un archivo llamado ${file.name}. Usa Sustituir si deseas reemplazarlo.`);
        const archivoSubido = await subida.upload(file);
        if (!archivoSubido || procedimientoActualRef.current !== procedimientoDeCarga) return;
        if (archivosActuales.some(a => a.hashSha256 === archivoSubido.sha256)) throw new Error('Este archivo ya se encuentra adjunto; no es necesario duplicarlo.');
        const nuevoArchivo: ArchivoTramite = {
          nombre: file.name,
          peso: file.size,
          hashSha256: archivoSubido.sha256,
          storageUrl: archivoSubido.s3Key,
          clasificacion: destino.clasificacion,
          requisitoId: destino.requisitoId,
          ...(destino.caraDocumento ? { caraDocumento: destino.caraDocumento } : {}),
          paginas: (archivoSubido as any).paginas ?? 1,
        };
        if (typeof URL.createObjectURL === 'function') {
          if (destino.sustituir && vistasPdf.current[destino.sustituir]) URL.revokeObjectURL(vistasPdf.current[destino.sustituir]);
          vistasPdf.current[archivoSubido.s3Key] = URL.createObjectURL(file);
          setVistas({ ...vistasPdf.current });
        }
        let archivosActualizados = [...archivosActuales, nuevoArchivo];
        if (documentacion) {
          archivosActualizados = autoAsociarArchivosRequisitos(documentacion, archivosActualizados);
        }
        archivosActuales = archivosActualizados;
        const foliacionActual = calcularFoliacionFront(archivosActuales);
        dispatch({ type: 'UPDATE_DOCUMENTOS', payload: { archivos: foliacionActual.documentosFoliados, numeroFolios: foliacionActual.totalFolios } });
      }
    } catch (error) {
      if (procedimientoActualRef.current === procedimientoDeCarga) {
        setFileError(error instanceof Error ? error.message : 'No se pudo completar la carga del archivo seleccionado. Inténtalo nuevamente.');
      }
    } finally {
      cargaEnCurso.current = false;
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>, destino: DestinoCarga = { clasificacion: 'ANEXO' }) => {
    const input = e.currentTarget;
    const files = Array.from(input.files ?? []);
    try {
      await procesarArchivosSeleccionados(files, destino);
    } finally {
      input.value = '';
    }
  };

  const handleEliminarPorStorageUrl = (storageUrl: string) => {
    setFileError(null);
    const filtrados = data.archivos.filter((a) => a.storageUrl !== storageUrl);
    if (vistasPdf.current[storageUrl]) {
      URL.revokeObjectURL(vistasPdf.current[storageUrl]);
      delete vistasPdf.current[storageUrl];
      setVistas({ ...vistasPdf.current });
    }
    const foliacion = calcularFoliacionFront(filtrados);
    dispatch({
      type: 'UPDATE_DOCUMENTOS',
      payload: { archivos: foliacion.documentosFoliados, numeroFolios: foliacion.totalFolios },
    });
  };

  const handleRemoveArchivo = (indexToRemove: number) => {
    const key = data.archivos[indexToRemove].storageUrl;
    if (key && vistasPdf.current[key]) {
      URL.revokeObjectURL(vistasPdf.current[key]); delete vistasPdf.current[key]; setVistas({ ...vistasPdf.current });
    }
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
      programaId: true,
      asunto: true,
      numeroFolios: true,
      archivos: true,
    });

    if (isValid && !isSubmitting && !cargandoArchivo) {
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
          Seleccione el procedimiento TUPA formal y describa el petitorio. Adjunte en PDF los requisitos documentales que correspondan al procedimiento.
        </p>
      </header>

      {bloqueoPublico && <p role="status" className="rounded-xl bg-blue-50 p-4 text-sm text-blue-900">{bloqueoPublico}</p>}
      {!data.ordenPagoId && disponibilidad.find(d => d.id === data.tipoTramiteId)?.omisionPagoDemo && (
        <div role="status" className="rounded-xl border border-blue-200 bg-blue-50/80 p-3.5 text-xs sm:text-sm text-blue-900 flex items-start gap-2.5">
          <svg className="w-4 h-4 text-[#006EC7] shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <div className="flex-1 leading-relaxed">
            <span className="font-semibold text-[#005bb5]">Información de trámite:</span>{' '}
            {disponibilidad.find(d => d.id === data.tipoTramiteId)?.motivo}
          </div>
        </div>
      )}
      <div className="space-y-5">
        {/* 1. Selección de Procedimiento TUPA */}
        <div>
          <label
            htmlFor={`${formId}-tipoTramiteId`}
            className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5"
          >
            Procedimiento Institucional o Trámite TUPA <span className="text-red-600">*</span>
            <span className="ml-2 font-semibold text-xs text-[#006EC7]">(72 procedimientos vigentes)</span>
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
            onChange={(e) => seleccionarOpcion(e.target.value)}
            onBlur={() => markTouched('tipoTramiteId')}
            disabled={isSubmitting}
            className="sr-only"
          >
            <option value="" disabled>{cargandoCatalogo ? 'Cargando procedimientos…' : '-- Seleccione un procedimiento (72 vigentes) --'}</option>
            {data.tipoTramiteId && !tiposFormales.some((tipo) => tipo.id === data.tipoTramiteId) && (
              <option value={data.tipoTramiteId} disabled>
                Selección guardada pendiente de revalidación: {CATALOGO_TUPA_INSTITUCIONAL.find((tipo) => tipo.id === data.tipoTramiteId)?.nombre ?? data.tipoTramiteId}
              </option>
            )}
            {tiposFormales.map((tipo) => (
              <option key={tipo.id} value={tipo.id}>
                {tipo.codigoInterno || tipo.codigo} — {tipo.denominacion}{tipo.tarifaVisible ? ` — ${tipo.tarifaVisible}` : tipo.costoFuente ? ` — ${tipo.costoFuente}` : ''}
              </option>
            ))}
          </select>

          {tieneCategoriasCatalogo && (
            <div className="mb-2.5 flex flex-wrap gap-1.5" role="group" aria-label="Filtrar procedimientos por categoría">
              {(['Todos', ...CATEGORIAS_VISIBLES_ORDEN] as const).map((cat) => {
                const count = conteosPorCategoria[cat] ?? 0;
                const activa = categoriaActiva === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    aria-pressed={activa}
                    onClick={() => {
                      setCategoriaActiva(cat);
                      setIndiceResaltado(0);
                      setDesplegableAbierto(true);
                    }}
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold transition cursor-pointer border ${
                      activa
                        ? 'bg-[#003B8B] text-white border-[#003B8B] shadow-2xs'
                        : 'bg-white text-slate-700 border-slate-300 hover:border-[#006EC7] hover:text-[#003B8B]'
                    }`}
                  >
                    <span>{cat}</span>
                    <span className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${activa ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'}`}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          <input type="search" aria-label="Buscar procedimiento" placeholder="Buscar procedimiento, área o servicio..." value={busquedaProcedimiento}
            onChange={e=>{setBusquedaProcedimiento(e.target.value);setIndiceResaltado(0);setDesplegableAbierto(true);}}
            className="mb-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          {/* Selector visual personalizado: compacto, con scrollbar y ~5 opciones visibles */}
          <div ref={selectorRef} className="relative w-full">
            <button
              ref={botonTriggerRef}
              type="button"
              id={`${formId}-tipoTramiteId-trigger`}
              aria-haspopup="listbox"
              aria-expanded={desplegableAbierto}
              aria-controls={`${formId}-tipoTramiteId-dropdown`}
              onClick={() => {
                if (!isSubmitting && !cargandoCatalogo) {
                  const nuevoEstado = !desplegableAbierto;
                  setDesplegableAbierto(nuevoEstado);
                  if (nuevoEstado) {
                    const idx = tiposVisibles.findIndex((t) => t.id === data.tipoTramiteId);
                    setIndiceResaltado(idx >= 0 ? idx : 0);
                  }
                }
              }}
              onKeyDown={manejarKeyDownTrigger}
              onBlur={() => {
                if (!desplegableAbierto) markTouched('tipoTramiteId');
              }}
              disabled={isSubmitting || cargandoCatalogo}
              className={`w-full rounded-lg border px-3.5 py-2.5 text-sm shadow-xs transition cursor-pointer flex items-center justify-between text-left gap-2 ${
                touched.tipoTramiteId && errors.tipoTramiteId
                  ? 'border-red-500 bg-red-50/30 text-red-900 focus:border-red-500 focus:ring-2 focus:ring-red-200'
                  : desplegableAbierto
                  ? 'border-[#006EC7] ring-2 ring-[#006EC7]/20 bg-white text-slate-900'
                  : 'border-slate-300 bg-white text-slate-900 hover:border-slate-400 focus:outline-none focus:border-[#006EC7] focus:ring-2 focus:ring-[#006EC7]/20'
              } disabled:bg-slate-100 disabled:cursor-not-allowed`}
            >
              <div className="min-w-0 flex-1 truncate">
                {tipoSeleccionado ? (
                  <span className="font-medium text-slate-900 truncate block">
                    <span>
                      <span className="font-mono font-bold text-[#004D9E]">{tipoSeleccionado.codigoInterno || tipoSeleccionado.codigo}</span>
                      {' — '}
                      {tipoSeleccionado.denominacion}
                      {tipoSeleccionado.tarifaVisible
                        ? ` — ${tipoSeleccionado.tarifaVisible}${tipoSeleccionado.unidadCobro && tipoSeleccionado.unidadCobro !== 'por trámite' ? ` (${tipoSeleccionado.unidadCobro})` : ''}`
                        : tipoSeleccionado.costoFuente
                          ? ` — ${tipoSeleccionado.costoFuente}`
                          : ''}
                    </span>
                  </span>
                ) : cargandoCatalogo ? (
                  <span className="text-slate-400 italic">Cargando procedimientos…</span>
                ) : (
                  <span className="text-slate-500">-- Seleccione un procedimiento ({tiposVisibles.length} disponibles) --</span>
                )}
              </div>
              <svg
                className={`w-5 h-5 shrink-0 transition-transform duration-200 ${
                  desplegableAbierto ? 'rotate-180 text-[#006EC7]' : 'text-slate-400'
                }`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                aria-hidden="true"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>

            {/* Menú desplegable con scrollbar vertical y límite a ~5 opciones visibles */}
            {desplegableAbierto && (
              <div
                id={`${formId}-tipoTramiteId-dropdown`}
                className="absolute left-0 right-0 top-full mt-1.5 z-50 bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden animate-in fade-in duration-100"
              >
                <div
                  ref={listboxRef}
                  role="listbox"
                  aria-label="Procedimientos TUPA disponibles"
                  className="max-h-[235px] overflow-y-auto divide-y divide-slate-100 focus:outline-none"
                  style={{
                    scrollbarWidth: 'thin',
                    scrollbarColor: '#94a3b8 #f1f5f9',
                  }}
                >
                  {/* Deseleccionar si hay selección */}
                  {data.tipoTramiteId && (
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => seleccionarOpcion('')}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') seleccionarOpcion(''); }}
                      className="px-3.5 py-2 text-xs text-slate-500 hover:bg-slate-50 hover:text-slate-700 cursor-pointer flex items-center justify-between border-b border-slate-100 transition"
                    >
                      <span>✕ Deseleccionar procedimiento</span>
                    </div>
                  )}

                  {/* Lista de trámites formales vigentes */}
                  {tiposVisibles.map((tipo, idx) => {
                    const isSelected = data.tipoTramiteId === tipo.id;
                    const isHighlighted = idx === indiceResaltado;
                    return (
                      <div
                        key={tipo.id}
                        data-index={idx}
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => seleccionarOpcion(tipo.id)}
                        onMouseEnter={() => setIndiceResaltado(idx)}
                        className={`px-3.5 py-2.5 text-left text-sm cursor-pointer transition flex items-start justify-between gap-3 ${
                          isSelected
                            ? 'bg-blue-50 text-[#006EC7] font-medium'
                            : isHighlighted
                            ? 'bg-slate-50 text-slate-900'
                            : 'text-slate-800 hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-xs sm:text-sm leading-snug">
                            <span className="mr-1.5 font-mono text-[11px] font-bold text-[#004D9E]">
                              {tipo.codigoInterno || tipo.codigo}
                            </span>
                            <span className={isSelected ? 'text-[#004D9E] font-semibold' : 'text-slate-900 font-medium'}>
                              {tipo.denominacion}
                            </span>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                              {tipo.numeroVisible && <span>Ítem {tipo.numeroVisible}</span>}
                              {tipo.unidadResponsable && <span>· {tipo.unidadResponsable}</span>}
                              {(tipo.tarifaVisible || tipo.costoFuente) && (
                                <span className="font-semibold text-slate-700">
                                  · {tipo.tarifaVisible ?? tipo.costoFuente}
                                  {tipo.unidadCobro && tipo.unidadCobro !== 'por trámite' ? ` (${tipo.unidadCobro})` : ''}
                                </span>
                              )}
                              {tipo.plazoVisible && <span>· {tipo.plazoVisible}</span>}
                            </div>
                          </div>
                        </div>
                        {isSelected && (
                          <svg
                            className="w-4 h-4 text-[#006EC7] shrink-0 mt-0.5"
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                            aria-hidden="true"
                          >
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                          </svg>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
          {tipoSeleccionado && (
            <div className="mt-2 space-y-1 text-xs text-slate-600">
              {!esCertificadoEstudios && documentacion?.id !== data.tipoTramiteId && !cargandoCatalogo && errorDocumentacion && (
                <p>No se pudieron cargar los requisitos documentales desde el servidor.</p>
              )}
              {documentacion?.id === data.tipoTramiteId && (
                <>
                  <DocumentacionRequisitos
                    detalle={documentacion}
                    archivos={data.archivos}
                    disabled={isSubmitting || cargandoArchivo || Boolean(bloqueoPublico)}
                    adjuntar={handleFileChange}
                    adjuntarArchivos={procesarArchivosSeleccionados}
                    eliminarArchivo={handleEliminarPorStorageUrl}
                    vistas={vistas}
                  />
                  {cargandoArchivo && (
                    <p role="status" className="mt-1.5 text-xs font-medium text-blue-800">
                      Subiendo archivo: {subida.progress}%…
                    </p>
                  )}
                  {(fileError || subida.error) && (
                    <p role="alert" className="mt-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                      ⚠️ {fileError ?? subida.error?.message}
                    </p>
                  )}
                </>
              )}
              {!documentacion && !errorDocumentacion && <p role="status">Consultando requisitos y tarifa…</p>}
              {errorDocumentacion && <div role="alert"><p>{errorDocumentacion}</p><button type="button" className="underline" onClick={reintentarConsulta}>Reintentar requisitos</button></div>}
            </div>
          )}
          {cargandoCatalogo && <p role="status" className="mt-1 text-xs text-slate-500">Consultando procedimientos…</p>}
          {!cargandoCatalogo && !errorCatalogo && tiposFormales.length === 0 && (
            <p role="status" className="mt-1 text-xs text-slate-600">El backend no informa tipos formales vigentes disponibles.</p>
          )}
          {errorCatalogo && (
            <div role="alert" className="mt-1.5 text-xs text-red-700">
              <p>{errorCatalogo}</p>
              <button type="button" className="mt-1 font-bold underline" onClick={reintentarConsulta} disabled={cargandoCatalogo}>
                Reintentar consulta
              </button>
            </div>
          )}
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

        {/* 1B. Selector Obligatorio de Carrera para Certificado de Estudios */}
        {esCertificadoEstudios && (
          <div className="rounded-lg border border-sky-200 bg-sky-50/50 p-4">
            <label
              htmlFor={`${formId}-programaId`}
              className="block text-xs font-bold uppercase tracking-wider text-sky-900"
            >
              Carrera o Programa de Estudios <span className="text-red-600">*</span>
            </label>
            <p className="mt-0.5 text-xs text-sky-700">
              {!esPublico && vinculosAcademicos.length > 0
                ? 'Programa de estudios recuperado automáticamente desde su vínculo académico institucional.'
                : 'Seleccione la carrera oficial sobre la cual solicita el Certificado de Estudios Superiores (11 carreras oficiales).'}
            </p>
            <select
              id={`${formId}-programaId`}
              aria-label="Carrera o Programa de Estudios"
              value={data.programaId || ''}
              disabled={isSubmitting || cargandoProgramas}
              onChange={(e) => {
                handleFieldChange('programaId', e.target.value);
                markTouched('programaId');
              }}
              className="mt-2 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 shadow-xs focus:border-[#006EC7] focus:outline-hidden focus:ring-1 focus:ring-[#006EC7]"
            >
              <option value="">-- Seleccione una carrera oficial --</option>
              {programasDisponibles.map((prog) => (
                <option key={prog.programaId} value={prog.programaId}>
                  {prog.codigo} — {prog.nombre}
                </option>
              ))}
            </select>
            {touched.programaId && errors.programaId && (
              <p
                id={`${formId}-programaId-error`}
                role="alert"
                className="mt-1.5 text-xs text-red-600 font-medium"
              >
                {errors.programaId}
              </p>
            )}
          </div>
        )}

        {/* 2. Asunto de la solicitud */}
        <div>
          <div className="flex justify-between items-center mb-1.5">
            <label
              htmlFor={`${formId}-asunto`}
              className="block text-xs font-bold uppercase tracking-wider text-slate-700"
            >
              Asunto de la solicitud <span className="text-red-600">*</span>
            </label>
            <span
              className={`text-[11px] font-mono ${
                data.asunto.trim().length < 10 && touched.asunto
                  ? 'text-red-600 font-bold'
                  : 'text-slate-400'
              }`}
            >
              {data.asunto.length}/300
            </span>
          </div>
          <textarea
            id={`${formId}-asunto`}
            name="asunto"
            rows={2}
            maxLength={300}
            required
            aria-required="true"
            aria-invalid={touched.asunto && Boolean(errors.asunto)}
            aria-describedby={
              touched.asunto && errors.asunto ? `${formId}-asunto-error` : undefined
            }
            placeholder="Describe brevemente lo que solicitas..."
            value={data.asunto}
            onChange={(e) => {
              const val = e.target.value;
              asuntoEditadoManualmenteRef.current = val.trim().length > 0 && val.trim() !== ultimoAsuntoSugeridoRef.current;
              handleFieldChange('asunto', val);
            }}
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

        {/* 2B. Información adicional (opcional) */}
        <div>
          <div className="flex justify-between items-center mb-1.5">
            <label
              htmlFor={`${formId}-descripcionSolicitud`}
              className="block text-xs font-bold uppercase tracking-wider text-slate-700"
            >
              Información adicional{' '}
              <span className="font-normal normal-case text-slate-400">(opcional)</span>
            </label>
            <span className="text-[11px] font-mono text-slate-400">
              {(data.descripcionSolicitud ?? '').length}/4000
            </span>
          </div>
          <textarea
            id={`${formId}-descripcionSolicitud`}
            name="descripcionSolicitud"
            rows={2}
            maxLength={4000}
            placeholder="Agrega detalles o precisiones útiles para atender tu solicitud (opcional)..."
            value={data.descripcionSolicitud ?? ''}
            onChange={(e) => handleFieldChange('descripcionSolicitud', e.target.value)}
            disabled={isSubmitting}
            className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 shadow-xs focus:border-[#006EC7] focus:outline-none focus:ring-2 focus:ring-[#006EC7]/20 disabled:bg-slate-100 placeholder:text-slate-400"
          />
        </div>

        {/* 2C. Campos particulares del procedimiento */}
        {camposFut.length > 0 && (
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#006EC7]">
                Datos del procedimiento
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Completa los datos aplicables a este procedimiento. Se incluirán automáticamente en tu FUT.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {camposFut.map((campo) => {
                const valorActual = data.datosProcedimiento?.[campo.clave] ?? '';
                const inputId = `${formId}-campo-fut-${campo.clave}`;
                return (
                  <div key={campo.clave} className={campo.tipo === 'textarea' ? 'sm:col-span-2' : ''}>
                    <label
                      htmlFor={inputId}
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      {campo.etiqueta}
                    </label>
                    {campo.tipo === 'select' && Array.isArray(campo.opciones) ? (
                      <select
                        id={inputId}
                        value={valorActual}
                        disabled={isSubmitting}
                        onChange={(e) =>
                          handleFieldChange('datosProcedimiento', {
                            ...(data.datosProcedimiento ?? {}),
                            [campo.clave]: e.target.value,
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-[#006EC7] focus:outline-none focus:ring-2 focus:ring-[#006EC7]/20 disabled:bg-slate-100"
                      >
                        <option value="">-- Seleccione (opcional) --</option>
                        {campo.opciones.map((opt) => (
                          <option key={opt} value={opt}>{opt}</option>
                        ))}
                      </select>
                    ) : campo.tipo === 'textarea' ? (
                      <textarea
                        id={inputId}
                        rows={2}
                        maxLength={1000}
                        placeholder={campo.placeholder}
                        value={valorActual}
                        disabled={isSubmitting}
                        onChange={(e) =>
                          handleFieldChange('datosProcedimiento', {
                            ...(data.datosProcedimiento ?? {}),
                            [campo.clave]: e.target.value,
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-[#006EC7] focus:outline-none focus:ring-2 focus:ring-[#006EC7]/20 disabled:bg-slate-100"
                      />
                    ) : (
                      <input
                        id={inputId}
                        type={campo.tipo === 'numero' ? 'number' : campo.tipo === 'fecha' ? 'date' : 'text'}
                        maxLength={campo.tipo === 'texto' ? 300 : undefined}
                        placeholder={campo.placeholder}
                        value={valorActual}
                        disabled={isSubmitting}
                        onChange={(e) =>
                          handleFieldChange('datosProcedimiento', {
                            ...(data.datosProcedimiento ?? {}),
                            [campo.clave]: e.target.value,
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-[#006EC7] focus:outline-none focus:ring-2 focus:ring-[#006EC7]/20 disabled:bg-slate-100"
                      />
                    )}
                    {campo.ayuda && (
                      <p className="mt-0.5 text-[11px] text-slate-400">{campo.ayuda}</p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Aviso conciso de FUT automático y folios */}
        <div className="rounded-lg border border-sky-200 bg-sky-50/70 px-3.5 py-2.5 text-xs text-sky-900 flex flex-wrap items-center justify-between gap-2">
          <span>Tu FUT se generará automáticamente al presentar la solicitud.</span>
          <span className="font-semibold text-[#003B8B]">
            Folios de anexos:{' '}
            <strong data-testid="folios-preliminares">{data.archivos.length > 0 ? totalFolios : 0}</strong>.
          </span>
        </div>

        {data.archivos.length > 0 && (
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <ResumenDocumental
              documentos={documentosFoliados.map((doc) => ({
                nombre: doc.nombre,
                paginas: doc.paginas,
                folioInicio: doc.folioInicio,
                folioFin: doc.folioFin,
                clasificacion: doc.clasificacion,
                requisitoNombre: [...(documentacion?.requisitos ?? []), ...(documentacion?.anexos ?? [])].find(
                  (r) => r.id === doc.requisitoId
                )?.nombre,
                peso: doc.peso,
              }))}
              totalFolios={totalFolios}
            />
          </div>
        )}

        {/* 4. Documentos adicionales opcionales (espacio independiente, sin selectores técnicos ni obligación) */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                Documentos adicionales opcionales
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Solo si deseas adjuntar documentación complementaria adicional (PDF, máx. 20 MB). No es obligatorio.
              </p>
            </div>
            <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer transition">
              <span>+ Adjuntar documento opcional</span>
              <input
                id={`${formId}-file-upload`}
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,application/pdf"
                className="sr-only"
                onChange={e => handleFileChange(e, { clasificacion: 'ANEXO' })}
                disabled={isSubmitting || cargandoArchivo || Boolean(bloqueoPublico)}
              />
            </label>
          </div>

          {(touched.archivos || data.archivos.length > 0) && errors.archivos && (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
              ⚠️ {errors.archivos}
            </p>
          )}

          {data.archivos.filter((a) => !a.requisitoId).length > 0 && (
            <ul className="space-y-2 pt-1">
              {data.archivos
                .map((archivo, index) => ({ archivo, index }))
                .filter(({ archivo }) => !archivo.requisitoId)
                .map(({ archivo, index }) => (
                  <li
                    key={`${archivo.storageUrl ?? archivo.nombre}-${index}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-slate-900 truncate">{archivo.nombre}</p>
                      <p className="text-[11px] text-slate-500">
                        {(archivo.peso / 1024).toFixed(1)} KB · {archivo.paginas ?? 1} {(archivo.paginas ?? 1) === 1 ? 'folio preliminar' : 'folios preliminares'} · Documento complementario opcional
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {archivo.storageUrl && vistas[archivo.storageUrl] && (
                        <a href={vistas[archivo.storageUrl]} target="_blank" rel="noreferrer" className="text-blue-800 underline font-semibold">
                          Visualizar
                        </a>
                      )}
                      <label className="text-blue-800 font-semibold cursor-pointer hover:underline">
                        Sustituir
                        <input
                          type="file"
                          accept="application/pdf,.pdf"
                          aria-label={`Sustituir ${archivo.nombre}`}
                          disabled={isSubmitting || cargandoArchivo}
                          className="sr-only"
                          onChange={(e) => handleFileChange(e, { clasificacion: 'ANEXO', sustituir: archivo.storageUrl })}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => handleRemoveArchivo(index)}
                        disabled={isSubmitting || cargandoArchivo}
                        className="rounded px-2 py-0.5 font-semibold text-red-700 hover:bg-red-50 cursor-pointer border border-red-200 bg-white"
                      >
                        Eliminar
                      </button>
                    </div>
                  </li>
                ))}
            </ul>
          )}
        </div>
      </div>

      {/* Indicador claro cuando faltan campos requeridos para habilitar Siguiente */}
      {!isValid && !cargandoArchivo && (bloqueoPublico || Object.keys(errors).length > 0) && (
        <div role="status" className="mt-4 rounded-lg border border-amber-200 bg-amber-50/80 px-4 py-2.5 text-xs text-amber-900">
          <span className="font-bold">Pendiente para habilitar «Siguiente»:</span>{' '}
          {bloqueoPublico ?? Object.values(errors).join(' · ')}
        </div>
      )}

      {/* BOTONERA DE NAVEGACIÓN ACCESIBLE */}
      <footer className="mt-6 flex flex-col sm:flex-row items-center justify-between gap-4 border-t border-slate-200 pt-5">
        <button
          type="button"
          onClick={onBack}
          disabled={isSubmitting || cargandoArchivo}
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-xs font-bold text-slate-700 shadow-xs transition hover:bg-slate-50 cursor-pointer"
        >
          ← Anterior
        </button>

        <button
          type="submit"
          disabled={!isValid || isSubmitting || cargandoArchivo}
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
