import React, { useState } from 'react';
import { esModoLaboratorio } from '../../config/env';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  History,
  Lock,
  MessageSquareWarning,
  Plus,
  RotateCcw,
  Send,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type {
  ArticuloResolucionInstitucional,
  EstadoDocumentoInterno,
  ReferenciaResolucionInstitucional,
  ResolucionDetalle,
  ResolucionHistorialItem,
  TipoResolucionInstitucional,
} from '../../services/memorandos.service';
import {
  motorDocumentalService,
  useAccionesResolucion,
  useCapacidadesResolucion,
  useEvidenciaFirmaResolucion,
  useHistorialResolucion,
  usePrevalidacionFirmaResolucion,
  type UnidadEmisoraDto,
} from '../../services/motorDocumental.service';

export interface PanelCamposResolucionProps {
  tipoResolucion: TipoResolucionInstitucional;
  onChangeTipoResolucion: (v: TipoResolucionInstitucional) => void;
  unidadRevisionAreaId: string;
  onChangeUnidadRevisionAreaId: (v: string) => void;
  fechaBorrador: string;
  onChangeFechaBorrador: (v: string) => void;
  vistos: string;
  onChangeVistos: (v: string) => void;
  considerandos: string[];
  onChangeConsiderandos: (v: string[]) => void;
  articulos: ArticuloResolucionInstitucional[];
  onChangeArticulos: (v: ArticuloResolucionInstitucional[]) => void;
  disposicionesFinales: string[];
  onChangeDisposicionesFinales: (v: string[]) => void;
  referenciasDocumentales: ReferenciaResolucionInstitucional[];
  onChangeReferenciasDocumentales: (v: ReferenciaResolucionInstitucional[]) => void;
  distribucion: string[];
  onChangeDistribucion: (v: string[]) => void;
  unidadesDisponibles: UnidadEmisoraDto[];
  readOnly: boolean;
  esEntornoLaboratorio?: boolean;
}

export const PanelCamposResolucion: React.FC<PanelCamposResolucionProps> = ({
  tipoResolucion,
  onChangeTipoResolucion,
  unidadRevisionAreaId,
  onChangeUnidadRevisionAreaId,
  fechaBorrador,
  onChangeFechaBorrador,
  vistos,
  onChangeVistos,
  considerandos,
  onChangeConsiderandos,
  articulos,
  onChangeArticulos,
  disposicionesFinales,
  onChangeDisposicionesFinales,
  referenciasDocumentales,
  onChangeReferenciasDocumentales,
  distribucion,
  onChangeDistribucion,
  unidadesDisponibles,
  readOnly,
  esEntornoLaboratorio = esModoLaboratorio(),
}) => {
  const [nuevaDistribucion, setNuevaDistribucion] = useState('');

  return (
    <div
      data-testid="panel-campos-resolucion"
      className="rounded-lg border border-slate-300 bg-slate-50 p-4 space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
            Resolución Institucional Estructurada (RESOLUCION_A4_V1)
          </h3>
          <p className="text-[11px] text-slate-600">
            Borrador controlado en DocuCore sin correlativo oficial, sin firma digital ni emisión oficial.
          </p>
        </div>
        <span className="px-2 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-bold">
          {esEntornoLaboratorio ? 'SIN VALIDEZ OFICIAL — LABORATORIO' : 'Borrador · Pendiente de firma'}
        </span>
      </div>

      {/* Metadatos tipológicos */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label htmlFor="res-tipo-resolucion" className="block text-[11px] font-semibold text-slate-700 mb-1">
            Tipo de Resolución *
          </label>
          <select
            id="res-tipo-resolucion"
            value={tipoResolucion}
            disabled={readOnly}
            onChange={(e) => onChangeTipoResolucion(e.target.value as TipoResolucionInstitucional)}
            className="w-full text-xs rounded-lg border border-slate-300 px-2.5 py-2 bg-white text-slate-900 disabled:bg-slate-100"
          >
            <option value="DIRECTORAL_ADMINISTRATIVA">Directoral Administrativa</option>
            <option value="DIRECTORAL_ACADEMICA">Directoral Académica</option>
            <option value="DIRECTORAL_TITULACION">Directoral de Titulación</option>
            <option value="DIRECTORAL_CONVALIDACION">Directoral de Convalidación</option>
            <option value="OTRA">Otra Resolución Institucional</option>
          </select>
        </div>

        <div>
          <label htmlFor="res-unidad-revision" className="block text-[11px] font-semibold text-slate-700 mb-1">
            Unidad de Revisión Provisional
          </label>
          <select
            id="res-unidad-revision"
            value={unidadRevisionAreaId}
            disabled={readOnly}
            onChange={(e) => onChangeUnidadRevisionAreaId(e.target.value)}
            className="w-full text-xs rounded-lg border border-slate-300 px-2.5 py-2 bg-white text-slate-900 disabled:bg-slate-100"
          >
            <option value="">Por defecto (Dirección General / área)</option>
            {unidadesDisponibles
              .filter((u) => ['DIR', 'SDA'].includes(u.codigo))
              .map((u) => (
                <option key={u.area_id} value={u.area_id}>
                  {u.codigo} — {u.nombre}
                </option>
              ))}
          </select>
        </div>

        <div>
          <label htmlFor="res-fecha-borrador" className="block text-[11px] font-semibold text-slate-700 mb-1">
            Fecha de Borrador
          </label>
          <input
            id="res-fecha-borrador"
            type="date"
            value={fechaBorrador}
            disabled={readOnly}
            onChange={(e) => onChangeFechaBorrador(e.target.value)}
            className="w-full text-xs rounded-lg border border-slate-300 px-2.5 py-2 bg-white text-slate-900 disabled:bg-slate-100"
          />
        </div>
      </div>

      {/* VISTO */}
      <div>
        <label htmlFor="res-vistos" className="block text-[11px] font-semibold text-slate-700 mb-1">
          VISTO (Antecedentes y actuados) *
        </label>
        <textarea
          id="res-vistos"
          rows={3}
          disabled={readOnly}
          value={vistos}
          onChange={(e) => onChangeVistos(e.target.value)}
          placeholder="Ej. El Informe N.º ... / el Expediente administrativo y los actuados adjuntos..."
          className="w-full text-xs rounded-lg border border-slate-300 px-3 py-2 bg-white text-slate-900 disabled:bg-slate-100"
        />
      </div>

      {/* CONSIDERANDOS */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-slate-700">
            CONSIDERANDO (Fundamentos de hecho y de derecho) *
          </span>
          {!readOnly && (
            <button
              type="button"
              onClick={() =>
                onChangeConsiderandos([
                  ...considerandos,
                  'Que, corresponde precisar el fundamento normativo e institucional del proyecto...',
                ])
              }
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:text-blue-800"
            >
              <Plus className="w-3.5 h-3.5" />
              Añadir considerando
            </button>
          )}
        </div>
        {considerandos.map((c, idx) => (
          <div key={idx} className="flex items-start gap-2">
            <span className="text-[11px] font-bold text-slate-500 mt-2 w-5 shrink-0">{idx + 1}.</span>
            <textarea
              aria-label={`Considerando ${idx + 1}`}
              rows={2}
              disabled={readOnly}
              value={c}
              onChange={(e) => {
                const copia = [...considerandos];
                copia[idx] = e.target.value;
                onChangeConsiderandos(copia);
              }}
              className="flex-1 text-xs rounded-lg border border-slate-300 px-3 py-1.5 bg-white text-slate-900 disabled:bg-slate-100"
            />
            {!readOnly && considerandos.length > 1 && (
              <button
                type="button"
                aria-label={`Eliminar considerando ${idx + 1}`}
                onClick={() => onChangeConsiderandos(considerandos.filter((_, i) => i !== idx))}
                className="p-1.5 text-red-600 hover:bg-red-50 rounded"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ))}
      </div>

      {/* ARTÍCULOS RESOLUTIVOS */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-slate-700">
            SE RESUELVE — Artículos Resolutivos Numerados *
          </span>
          {!readOnly && (
            <button
              type="button"
              onClick={() => {
                const maxNum = articulos.reduce((acc, a) => Math.max(acc, a.numero), 0);
                onChangeArticulos([
                  ...articulos,
                  {
                    numero: maxNum + 1,
                    titulo: '',
                    texto: 'DISPONER las acciones administrativas complementarias de acuerdo con la normativa institucional.',
                  },
                ]);
              }}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:text-blue-800"
            >
              <Plus className="w-3.5 h-3.5" />
              Añadir artículo
            </button>
          )}
        </div>
        {articulos.map((art, idx) => (
          <div key={`${art.numero}-${idx}`} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900">Artículo {art.numero}°.-</span>
              <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                <input
                  type="text"
                  aria-label={`Título opcional Artículo ${art.numero}`}
                  disabled={readOnly}
                  value={art.titulo ?? ''}
                  onChange={(e) => {
                    const copia = [...articulos];
                    copia[idx] = { ...art, titulo: e.target.value };
                    onChangeArticulos(copia);
                  }}
                  placeholder="Subtítulo breve del artículo (opcional)"
                  className="flex-1 text-xs rounded border border-slate-300 px-2.5 py-1 text-slate-800 disabled:bg-slate-100"
                />
                {!readOnly && articulos.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Eliminar Artículo ${art.numero}`}
                    onClick={() => {
                      const filtrados = articulos
                        .filter((_, i) => i !== idx)
                        .map((item, nIdx) => ({ ...item, numero: nIdx + 1 }));
                      onChangeArticulos(filtrados);
                    }}
                    className="p-1 text-red-600 hover:bg-red-50 rounded"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
            <textarea
              aria-label={`Texto Artículo ${art.numero}`}
              rows={2}
              disabled={readOnly}
              value={art.texto}
              onChange={(e) => {
                const copia = [...articulos];
                copia[idx] = { ...art, texto: e.target.value };
                onChangeArticulos(copia);
              }}
              className="w-full text-xs rounded border border-slate-300 px-2.5 py-1.5 text-slate-900 disabled:bg-slate-100"
            />
          </div>
        ))}
      </div>

      {/* DISPOSICIONES FINALES */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-slate-700">Disposiciones Finales (opcional)</span>
          {!readOnly && (
            <button
              type="button"
              onClick={() => onChangeDisposicionesFinales([...disposicionesFinales, ''])}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:text-blue-800"
            >
              <Plus className="w-3.5 h-3.5" />
              Añadir disposición
            </button>
          )}
        </div>
        {disposicionesFinales.map((disp, idx) => (
          <div key={idx} className="flex items-center gap-2">
            <input
              type="text"
              aria-label={`Disposición final ${idx + 1}`}
              disabled={readOnly}
              value={disp}
              onChange={(e) => {
                const copia = [...disposicionesFinales];
                copia[idx] = e.target.value;
                onChangeDisposicionesFinales(copia);
              }}
              placeholder="Ej. Encargar la difusión interna a la unidad correspondiente."
              className="flex-1 text-xs rounded-lg border border-slate-300 px-3 py-1.5 bg-white text-slate-900 disabled:bg-slate-100"
            />
            {!readOnly && (
              <button
                type="button"
                aria-label={`Eliminar disposición ${idx + 1}`}
                onClick={() => onChangeDisposicionesFinales(disposicionesFinales.filter((_, i) => i !== idx))}
                className="p-1 text-red-600 hover:bg-red-50 rounded"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ))}
      </div>

      {/* REFERENCIAS DOCUMENTALES Y DISTRIBUCIÓN */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-700">Referencias Documentales</span>
            {!readOnly && (
              <button
                type="button"
                onClick={() =>
                  onChangeReferenciasDocumentales([
                    ...referenciasDocumentales,
                    { tipo: 'Informe', numero: '', fecha: '', descripcion: '' },
                  ])
                }
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:text-blue-800"
              >
                <Plus className="w-3 h-3" /> Añadir ref.
              </button>
            )}
          </div>
          {referenciasDocumentales.map((ref, idx) => (
            <div key={idx} className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 bg-white p-2 rounded border border-slate-200">
              <input
                type="text"
                disabled={readOnly}
                value={ref.tipo ?? ''}
                onChange={(e) => {
                  const copia = [...referenciasDocumentales];
                  copia[idx] = { ...ref, tipo: e.target.value };
                  onChangeReferenciasDocumentales(copia);
                }}
                placeholder="Tipo (ej. Informe)"
                className="text-[11px] rounded border border-slate-300 px-2 py-1"
              />
              <input
                type="text"
                disabled={readOnly}
                value={ref.numero}
                onChange={(e) => {
                  const copia = [...referenciasDocumentales];
                  copia[idx] = { ...ref, numero: e.target.value };
                  onChangeReferenciasDocumentales(copia);
                }}
                placeholder="Número / Código"
                className="text-[11px] rounded border border-slate-300 px-2 py-1"
              />
              <div className="flex items-center gap-1">
                <input
                  type="text"
                  disabled={readOnly}
                  value={ref.descripcion ?? ''}
                  onChange={(e) => {
                    const copia = [...referenciasDocumentales];
                    copia[idx] = { ...ref, descripcion: e.target.value };
                    onChangeReferenciasDocumentales(copia);
                  }}
                  placeholder="Descripción"
                  className="flex-1 text-[11px] rounded border border-slate-300 px-2 py-1"
                />
                {!readOnly && (
                  <button
                    type="button"
                    aria-label={`Eliminar referencia ${idx + 1}`}
                    onClick={() =>
                      onChangeReferenciasDocumentales(referenciasDocumentales.filter((_, i) => i !== idx))
                    }
                    className="p-1 text-red-600 hover:bg-red-50 rounded"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-2">
          <span className="block text-[11px] font-semibold text-slate-700">Distribución / Destinatarios</span>
          {!readOnly && (
            <div className="flex gap-2">
              <input
                type="text"
                value={nuevaDistribucion}
                onChange={(e) => setNuevaDistribucion(e.target.value)}
                placeholder="Ej. Secretaría Académica / Archivo"
                className="flex-1 text-xs rounded-lg border border-slate-300 px-2.5 py-1.5 bg-white"
              />
              <button
                type="button"
                onClick={() => {
                  const val = nuevaDistribucion.trim();
                  if (val.length >= 2) {
                    onChangeDistribucion([...distribucion, val]);
                    setNuevaDistribucion('');
                  }
                }}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-100"
              >
                Agregar
              </button>
            </div>
          )}
          <div className="flex flex-wrap gap-1.5">
            {distribucion.map((item, idx) => (
              <span
                key={`${item}-${idx}`}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] bg-white border border-slate-300 text-slate-800"
              >
                {item}
                {!readOnly && (
                  <button
                    type="button"
                    aria-label={`Quitar distribución ${item}`}
                    onClick={() => onChangeDistribucion(distribucion.filter((_, i) => i !== idx))}
                    className="text-red-600 hover:text-red-800 font-bold"
                  >
                    ×
                  </button>
                )}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

export interface PanelFlujoResolucionProps {
  documentoId: string;
  estadoDocumentoInterno: EstadoDocumentoInterno;
  areaEmisoraId: string;
  creadoPorId: string;
  usuarioActualId?: string | null;
  detalleInicial?: ResolucionDetalle | null;
  historialInicial?: ResolucionHistorialItem[];
  onRecargarDocumento: () => Promise<void>;
  onActualizarMensaje: (msg: { tipo: 'ok' | 'err'; texto: string }) => void;
}

export const PanelFlujoResolucion: React.FC<PanelFlujoResolucionProps> = ({
  documentoId,
  estadoDocumentoInterno,
  areaEmisoraId,
  creadoPorId,
  usuarioActualId,
  detalleInicial,
  historialInicial,
  onRecargarDocumento,
  onActualizarMensaje,
}) => {
  const { data: histData } = useHistorialResolucion(documentoId, true);
  const detalle = histData?.detalle ?? detalleInicial ?? null;
  const areaRevisionConsulta = detalle?.unidad_revision_area_id ?? areaEmisoraId;
  const { data: capsEmisora } = useCapacidadesResolucion(areaEmisoraId, Boolean(areaEmisoraId));
  const { data: capsRevisor } = useCapacidadesResolucion(areaRevisionConsulta, Boolean(areaRevisionConsulta));
  const historial = histData?.historial ?? historialInicial ?? [];
  const acciones = useAccionesResolucion(documentoId);

  const [observacionTxt, setObservacionTxt] = useState('');
  const [devolverTrasObservar, setDevolverTrasObservar] = useState(false);
  const [descargandoPdf, setDescargandoPdf] = useState(false);

  const estadoRes = detalle?.estado_resolucion ?? 'BORRADOR';
  const versionActual = detalle?.version_documental ?? 1;
  const keyEstadoDoc = `${versionActual}-${estadoRes}-${detalle?.expediente_custodia_area_id ?? 'autonomo'}`;
  const { data: prevalidacionFirma } = usePrevalidacionFirmaResolucion(
    documentoId,
    keyEstadoDoc,
    Boolean(documentoId),
  );
  const { data: evidenciaFirma } = useEvidenciaFirmaResolucion(
    documentoId,
    keyEstadoDoc,
    Boolean(documentoId),
  );
  const esCreador = Boolean(usuarioActualId && creadoPorId === usuarioActualId);
  const puedeRedactar = capsEmisora?.puede_redactar === true;
  const puedeRevisar = capsRevisor?.puede_revisar === true && !esCreador;
  const esLab =
    esModoLaboratorio() ||
    detalle?.es_solo_laboratorio === true ||
    capsEmisora?.es_entorno_laboratorio === true;

  const descargarPdfProvisional = async () => {
    setDescargandoPdf(true);
    try {
      const { blob, sha256 } = await motorDocumentalService.descargarPdfProvisional(documentoId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `RESOLUCION-PROVISIONAL-v${versionActual}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      onActualizarMensaje({
        tipo: 'ok',
        texto: `PDF provisional descargado (${sha256 ? `SHA-256: ${sha256.slice(0, 14)}...` : esLab ? 'SIN VALIDEZ OFICIAL' : 'Borrador preliminar'}).`,
      });
    } catch (err) {
      onActualizarMensaje({
        tipo: 'err',
        texto: err instanceof Error ? err.message : 'No se pudo descargar el PDF provisional.',
      });
    } finally {
      setDescargandoPdf(false);
    }
  };

  const ejecutarEnviarRevision = async () => {
    try {
      const res = await acciones.enviarRevision.mutateAsync({
        unidad_revision_area_id: detalle?.unidad_revision_area_id ?? undefined,
        observacion: observacionTxt.trim() || undefined,
        version_esperada: versionActual,
        clave_idempotencia: `res-rev-${documentoId}-${versionActual}-${Date.now()}`,
      });
      setObservacionTxt('');
      await onRecargarDocumento();
      onActualizarMensaje({ tipo: 'ok', texto: res.mensaje });
    } catch (err) {
      onActualizarMensaje({
        tipo: 'err',
        texto: err instanceof Error ? err.message : 'No se pudo enviar a revisión.',
      });
    }
  };

  const ejecutarObservar = async () => {
    if (observacionTxt.trim().length < 5) {
      onActualizarMensaje({
        tipo: 'err',
        texto: 'Debe ingresar una observación de al menos 5 caracteres.',
      });
      return;
    }
    try {
      const res = await acciones.observar.mutateAsync({
        observacion: observacionTxt.trim(),
        devolver_a_borrador: devolverTrasObservar,
        version_esperada: versionActual,
        clave_idempotencia: `res-obs-${documentoId}-${versionActual}-${Date.now()}`,
      });
      setObservacionTxt('');
      await onRecargarDocumento();
      onActualizarMensaje({ tipo: 'ok', texto: res.mensaje });
    } catch (err) {
      onActualizarMensaje({
        tipo: 'err',
        texto: err instanceof Error ? err.message : 'No se pudo registrar la observación.',
      });
    }
  };

  const ejecutarDevolverBorrador = async () => {
    const motivo =
      observacionTxt.trim().length >= 5
        ? observacionTxt.trim()
        : estadoRes === 'OBSERVADA'
          ? 'Retomado a BORRADOR para subsanar observaciones registradas.'
          : '';
    if (motivo.length < 5) {
      onActualizarMensaje({
        tipo: 'err',
        texto: 'Debe indicar el motivo de devolución (mínimo 5 caracteres).',
      });
      return;
    }
    try {
      const res = await acciones.devolverBorrador.mutateAsync({
        observacion: motivo,
        version_esperada: versionActual,
        clave_idempotencia: `res-dev-${documentoId}-${versionActual}-${Date.now()}`,
      });
      setObservacionTxt('');
      await onRecargarDocumento();
      onActualizarMensaje({ tipo: 'ok', texto: res.mensaje });
    } catch (err) {
      onActualizarMensaje({
        tipo: 'err',
        texto: err instanceof Error ? err.message : 'No se pudo devolver a borrador.',
      });
    }
  };

  const ejecutarConformidadLab = async () => {
    try {
      const res = await acciones.aprobarRevisionLab.mutateAsync({
        observacion:
          observacionTxt.trim() ||
          (esLab ? 'Revisión provisional conforme en laboratorio.' : 'Revisión conforme registrada.'),
        version_esperada: versionActual,
        clave_idempotencia: `res-conf-${documentoId}-${versionActual}-${Date.now()}`,
      });
      setObservacionTxt('');
      await onRecargarDocumento();
      onActualizarMensaje({ tipo: 'ok', texto: res.mensaje });
    } catch (err) {
      onActualizarMensaje({
        tipo: 'err',
        texto: err instanceof Error ? err.message : 'No se pudo registrar conformidad provisional.',
      });
    }
  };

  const bloqueos = detalle?.motivos_bloqueo ?? [
    capsEmisora?.motivo_bloqueo_emision_oficial ??
      (esLab
        ? 'Firma digital, numeración oficial y emisión oficial deshabilitadas en Bloque 5B-3 Fase 2A.'
        : 'Pendiente de firma digital y numeración oficial.'),
  ];
  const dependencias = detalle?.dependencias_pendientes ?? capsEmisora?.dependencias_fase2b ?? [];

  return (
    <div data-testid="panel-flujo-resolucion" className="space-y-4">
      {/* Cabecera de estado y bloqueo oficial */}
      <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold">
            <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              {esLab
                ? 'SIN VALIDEZ OFICIAL — LABORATORIO (FASE 2A)'
                : 'BORRADOR — PENDIENTE DE FIRMA DIGITAL'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
            <span className="px-2 py-0.5 rounded bg-white border border-amber-300">
              {detalle?.codigo_trazabilidad ?? 'RES-TRZ-LAB'}
            </span>
            <span className="px-2 py-0.5 rounded bg-slate-900 text-white">v{versionActual}</span>
            <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-900 border border-blue-300">
              {estadoRes} (Doc: {estadoDocumentoInterno})
            </span>
            <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-800">
              Correlativo oficial: NULL
            </span>
          </div>
        </div>

        {detalle?.ultima_observacion && (
          <div className="rounded bg-white border border-amber-300 p-2.5 text-slate-900">
            <span className="font-bold text-amber-900">Última observación registrada: </span>
            {detalle.ultima_observacion}
          </div>
        )}

        <div className="space-y-1">
          <p className="font-semibold flex items-center gap-1">
            <Lock className="w-3.5 h-3.5" /> Motivos por los cuales firma digital y emisión oficial están deshabilitadas:
          </p>
          <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
            {bloqueos.map((m, idx) => (
              <li key={idx}>{m}</li>
            ))}
          </ul>
          {dependencias.length > 0 && (
            <details className="pt-1">
              <summary className="cursor-pointer font-semibold text-[11px] text-amber-900">
                Ver dependencias pendientes para Fase 2B ({dependencias.length})
              </summary>
              <ul className="list-disc pl-5 mt-1 space-y-0.5 text-[11px] text-slate-800">
                {dependencias.map((d, idx) => (
                  <li key={idx}>{d}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </div>

      {/* Controles de ciclo de revisión */}
      <div className="rounded-lg border border-slate-300 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
            Ciclo del Borrador y Revisión Interna Provisional
          </h4>
          <button
            type="button"
            onClick={descargarPdfProvisional}
            disabled={descargandoPdf}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800"
          >
            <Download className="w-3.5 h-3.5" />
            {descargandoPdf ? 'Descargando...' : 'Descargar PDF Provisional'}
          </button>
        </div>

        <div>
          <label htmlFor="res-observacion-flujo" className="block text-[11px] font-semibold text-slate-700 mb-1">
            Nota de pase / Observación / Motivo de devolución
          </label>
          <textarea
            id="res-observacion-flujo"
            rows={2}
            value={observacionTxt}
            onChange={(e) => setObservacionTxt(e.target.value)}
            placeholder="Registre indicaciones para revisión, observaciones o motivo de devolución para corrección..."
            className="w-full text-xs rounded-lg border border-slate-300 px-3 py-1.5 text-slate-900"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {estadoRes === 'BORRADOR' && puedeRedactar && (
            <button
              type="button"
              onClick={ejecutarEnviarRevision}
              disabled={acciones.enviarRevision.isPending}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              {acciones.enviarRevision.isPending ? 'Enviando...' : 'Enviar a Revisión Interna'}
            </button>
          )}

          {estadoRes === 'PENDIENTE_REVISION' && puedeRevisar && (
            <>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 mr-2">
                <input
                  type="checkbox"
                  checked={devolverTrasObservar}
                  onChange={(e) => setDevolverTrasObservar(e.target.checked)}
                />
                Devolver a BORRADOR al observar
              </label>

              <button
                type="button"
                onClick={ejecutarObservar}
                disabled={acciones.observar.isPending}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50"
              >
                <MessageSquareWarning className="w-3.5 h-3.5" />
                Registrar Observación
              </button>

              <button
                type="button"
                onClick={ejecutarConformidadLab}
                disabled={acciones.aprobarRevisionLab.isPending}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Conformidad de Revisión (Lab)
              </button>
            </>
          )}

          {((['PENDIENTE_REVISION', 'REVISION_CONFORME'].includes(estadoRes) && puedeRevisar) ||
            (estadoRes === 'OBSERVADA' && (puedeRedactar || puedeRevisar))) && (
            <button
              type="button"
              onClick={ejecutarDevolverBorrador}
              disabled={acciones.devolverBorrador.isPending}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-400 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Devolver a Borrador para Corrección
            </button>
          )}

          {/* Botones de firma y emisión oficial permanentemente deshabilitados en Fase 2A */}
          <button
            type="button"
            disabled
            aria-disabled="true"
            title={
              esLab
                ? 'Deshabilitado en Bloque 5B-3 Fase 2A: pendiente homologación oficial y PKI RENIEC.'
                : 'Pendiente de firma digital con certificado autorizado.'
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-200 text-slate-500 cursor-not-allowed"
          >
            <Lock className="w-3.5 h-3.5" />
            Firmar Digitalmente (Bloqueado)
          </button>

          <button
            type="button"
            disabled
            aria-disabled="true"
            title={
              esLab
                ? 'Deshabilitado en Bloque 5B-3 Fase 2A: emisión oficial pendiente de Fase 2B.'
                : 'Pendiente de firma digital y numeración oficial.'
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-200 text-slate-500 cursor-not-allowed"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            Emitir Oficialmente (Bloqueado)
          </button>
        </div>

        {esCreador && estadoRes === 'PENDIENTE_REVISION' && (
          <p className="text-[11px] text-slate-600">
            Separación de funciones activa: el autor del borrador no puede observar ni aprobar su propia revisión.
          </p>
        )}
      </div>

      {/* Sección de solo lectura: Preparación para firma y resolución del expediente (Bloque 5B-3 Fase 2B-1) */}
      {prevalidacionFirma && (
        <div
          data-testid="panel-preparacion-firma-resolucion"
          className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-4 space-y-3 text-xs text-slate-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-indigo-950">
                Preparación para firma y resolución del expediente
              </h4>
              <p className="text-[11px] text-indigo-900 mt-0.5">
                Consulta puente DocuCore–RutaDoc (solo lectura; sin firma ni resolución habilitadas en Fase 2B-1).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold border ${
                  prevalidacionFirma.preparacion_documental_completa
                    ? 'bg-sky-100 text-sky-900 border-sky-300'
                    : 'bg-amber-100 text-amber-900 border-amber-300'
                }`}
              >
                {prevalidacionFirma.estado_resumen}
              </span>
              <span className="px-2 py-0.5 rounded font-mono text-[10px] font-bold bg-slate-200 text-slate-800">
                apto_para_firma: {prevalidacionFirma.apto_para_firma ? 'SI' : 'NO'}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 bg-white rounded-lg border border-indigo-100 p-3 text-[11px]">
            <div>
              <span className="font-semibold text-slate-700 block">Expediente relacionado</span>
              <span className="font-mono text-slate-900">
                {prevalidacionFirma.identificacion_acto.expediente_cut
                  ? `${prevalidacionFirma.identificacion_acto.expediente_cut} (${prevalidacionFirma.identificacion_acto.estado_expediente ?? 'N/A'})`
                  : 'Sin expediente vinculado (autónomo)'}
              </span>
            </div>
            <div>
              <span className="font-semibold text-slate-700 block">Unidad en custodia</span>
              <span className="text-slate-900">
                {prevalidacionFirma.identificacion_acto.unidad_custodia_expediente
                  ? `${prevalidacionFirma.identificacion_acto.unidad_custodia_expediente.codigo} — ${prevalidacionFirma.identificacion_acto.unidad_custodia_expediente.nombre}`
                  : 'No asignada / Sin expediente'}
              </span>
            </div>
            <div>
              <span className="font-semibold text-slate-700 block">Documento y versión</span>
              <span className="font-mono text-slate-900">
                {prevalidacionFirma.codigo_trazabilidad} · v{prevalidacionFirma.identificacion_acto.version_borrador} ({prevalidacionFirma.identificacion_acto.estado_documento})
              </span>
            </div>
            <div>
              <span className="font-semibold text-slate-700 block">Estado de revisión</span>
              <span className="font-semibold text-slate-900">
                {prevalidacionFirma.identificacion_acto.estado_resolucion}
              </span>
            </div>
            <div>
              <span className="font-semibold text-slate-700 block">Autoridad configurada o pendiente</span>
              <span className="text-slate-900">
                {prevalidacionFirma.identificacion_acto.autoridad_firmante_requerida.area_codigo} ·{' '}
                {prevalidacionFirma.identificacion_acto.autoridad_firmante_requerida.cargo_requerido}
                {prevalidacionFirma.identificacion_acto.autoridad_firmante_requerida.responsable_actual_nombre
                  ? ` (${prevalidacionFirma.identificacion_acto.autoridad_firmante_requerida.responsable_actual_nombre})`
                  : ''}
                {' — '}
                <span className="font-semibold text-amber-800">
                  {prevalidacionFirma.identificacion_acto.autoridad_firmante_requerida.confirmada_oficial
                    ? 'Confirmada oficial'
                    : 'Pendiente confirmación oficial'}
                </span>
              </span>
            </div>
            <div>
              <span className="font-semibold text-slate-700 block">Evidencia de firma / Unicidad</span>
              <span className="text-slate-900">
                {prevalidacionFirma.identificacion_acto.evidencia_documental.nivel_confianza_firma} ·{' '}
                {prevalidacionFirma.identificacion_acto.unicidad_acto.sin_duplicidad_heredada
                  ? 'Acto único (0 en sigd_doc.resolucion)'
                  : 'Alerta de duplicidad detectada'}
              </span>
            </div>
          </div>

          {evidenciaFirma && (
            <div
              data-testid="panel-evidencia-firma-diagnostico"
              className="bg-white rounded-lg border border-slate-200 p-3 space-y-2.5 text-[11px]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                <div>
                  <p className="font-bold text-slate-900">
                    Diagnóstico de evidencia de firma digital (Fase 2B-2A)
                  </p>
                  <p className="text-slate-600">
                    {evidenciaFirma.etiqueta_estado}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    data-testid="badge-clasificacion-evidencia-firma"
                    className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold border ${
                      evidenciaFirma.clasificacion === 'EVIDENCIA_CRIPTOGRAFICA_VERIFICADA'
                        ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                        : evidenciaFirma.clasificacion === 'SIN_EVIDENCIA'
                          ? 'bg-slate-100 text-slate-800 border-slate-300'
                          : evidenciaFirma.clasificacion === 'EVIDENCIA_RECHAZADA'
                            ? 'bg-rose-100 text-rose-900 border-rose-300'
                            : 'bg-amber-100 text-amber-900 border-amber-300'
                    }`}
                  >
                    {evidenciaFirma.clasificacion}
                  </span>
                  <span className="px-2 py-0.5 rounded font-mono text-[10px] font-bold bg-slate-100 text-slate-800 border border-slate-300">
                    Cripto: {evidenciaFirma.firma_criptografica_valida ? 'VALIDA' : 'NO_ACREDITADA'}
                  </span>
                  <span className="px-2 py-0.5 rounded font-mono text-[10px] font-bold bg-rose-50 text-rose-900 border border-rose-200">
                    Uso oficial: {evidenciaFirma.apta_para_uso_oficial ? 'APTA' : 'NO_APTA'} · Resolver Exp.:{' '}
                    {evidenciaFirma.autoriza_resolver_expediente ? 'SI' : 'NO'}
                  </span>
                </div>
              </div>

              <p className="text-slate-700 leading-relaxed">{evidenciaFirma.resumen_diagnostico}</p>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px] bg-slate-50 rounded p-2.5 border border-slate-200">
                <div>
                  <span className="font-semibold text-slate-700 block">Registro firma_documento_interno</span>
                  <span className="font-mono text-slate-900">
                    {evidenciaFirma.verificaciones.existe_registro_firma ? 'Presente' : 'Ausente (borrador sin firma)'}
                  </span>
                </div>
                <div>
                  <span className="font-semibold text-slate-700 block">PAdES/CMS · Hash · Versión</span>
                  <span className="font-mono text-slate-900">
                    {evidenciaFirma.verificaciones.pades_cms_integro === true
                      ? 'Íntegro'
                      : evidenciaFirma.verificaciones.pades_cms_integro === false
                        ? 'Rechazado'
                        : 'No evaluado'}
                    {' · '}
                    {evidenciaFirma.verificaciones.version_vigente_sin_edicion_posterior ? 'Versión vigente' : 'Versión inválida'}
                  </span>
                </div>
                <div>
                  <span className="font-semibold text-slate-700 block">Cadena PKI y Revocación (OCSP/CRL)</span>
                  <span className="font-mono text-slate-900">
                    {evidenciaFirma.verificaciones.cadena_pki_confiable === true
                      ? 'Confiable'
                      : evidenciaFirma.verificaciones.cadena_pki_confiable === false
                        ? 'No confiable / Lab'
                        : 'No verificada'}
                    {' · '}
                    {evidenciaFirma.verificaciones.estado_revocacion}
                  </span>
                </div>
              </div>

              <div className="text-[11px] text-slate-700">
                <span className="font-semibold text-slate-800">Competencia y política RES:</span>{' '}
                {evidenciaFirma.competencia_firmante.detalle}
              </div>

              {evidenciaFirma.motivos_clasificacion.length > 0 && (
                <ul className="space-y-1 border-t border-slate-100 pt-2">
                  {evidenciaFirma.motivos_clasificacion.map((m, i) => (
                    <li key={`${m.codigo}-${i}`} className="flex items-start gap-1.5">
                      <span
                        className={`shrink-0 px-1.5 py-0.5 rounded font-mono text-[10px] font-bold ${
                          m.severidad === 'BLOQUEANTE'
                            ? 'bg-rose-100 text-rose-900'
                            : m.severidad === 'ADVERTENCIA'
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-emerald-100 text-emerald-900'
                        }`}
                      >
                        {m.severidad}
                      </span>
                      <span className="text-slate-700">
                        <code className="font-mono font-semibold text-slate-900">{m.codigo}</code>: {m.detalle}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="bg-white rounded-lg border border-indigo-100 p-3 space-y-1.5">
            <p className="text-[11px] font-bold text-slate-800">
              Condiciones de elegibilidad ({prevalidacionFirma.condiciones_cumplidas.length}/
              {prevalidacionFirma.condiciones.length} cumplidas)
            </p>
            <ul className="space-y-1 text-[11px]">
              {prevalidacionFirma.condiciones.map((c) => (
                <li
                  key={c.codigo}
                  data-testid={`preval-cond-${c.codigo}`}
                  className="flex items-start justify-between gap-2 border-b border-slate-100 pb-1 last:border-0 last:pb-0"
                >
                  <div>
                    <span className="font-semibold text-slate-800">{c.nombre}:</span>{' '}
                    <span className="text-slate-600">{c.detalle}</span>
                  </div>
                  <span
                    className={`shrink-0 px-1.5 py-0.5 rounded font-mono text-[10px] font-bold ${
                      c.cumplida
                        ? 'bg-emerald-100 text-emerald-900'
                        : c.estado === 'PENDIENTE'
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-rose-100 text-rose-900'
                    }`}
                  >
                    {c.estado}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-1.5 text-[11px] text-amber-950">
            <p className="font-bold">Motivo por el que aún no puede firmarse ni resolverse:</p>
            <p>{prevalidacionFirma.motivo_general_bloqueo_firma}</p>
            {prevalidacionFirma.bloqueos.length > 0 && (
              <ul className="list-disc pl-5 space-y-0.5">
                {prevalidacionFirma.bloqueos.map((b, i) => (
                  <li key={`${b.codigo}-${i}`}>
                    <code className="font-mono font-semibold">{b.codigo}</code>: {b.mensaje}
                  </li>
                ))}
              </ul>
            )}
            <p className="text-[10px] text-amber-900 pt-1">
              {prevalidacionFirma.identificacion_acto.evidencia_documental.nota_evidencia}
            </p>
          </div>
        </div>
      )}

      {/* Historial y versiones inmutables */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
          <History className="w-4 h-4 text-slate-600" />
          <span>Historial Inmutable de Versiones y Revisiones ({historial.length})</span>
        </div>
        {historial.length === 0 ? (
          <p className="text-xs text-slate-500">Sin eventos registrados.</p>
        ) : (
          <ul className="divide-y divide-slate-100 text-xs">
            {historial.map((h) => (
              <li key={h.historial_id} className="py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                <div>
                  <span className="font-mono font-bold text-slate-800 mr-1.5">v{h.version_documental}</span>
                  <span className="font-semibold text-blue-900">{h.tipo_evento}</span>
                  <span className="text-slate-500 mx-1">·</span>
                  <span className="text-slate-700">
                    {h.estado_anterior ? `${h.estado_anterior} -> ` : ''}
                    {h.estado_posterior}
                  </span>
                  {h.detalle && <p className="text-[11px] text-slate-600 mt-0.5">{h.detalle}</p>}
                </div>
                <div className="text-[11px] text-slate-500 sm:text-right shrink-0">
                  <div>
                    {h.actor_nombre ?? 'Sistema'} {h.area_actor_codigo ? `(${h.area_actor_codigo})` : ''}
                  </div>
                  <div>{new Date(h.creado_en).toLocaleString('es-PE')}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};
