import React, { useState } from 'react';
import { esModoLaboratorio } from '../../config/env';
import {
  AlertTriangle,
  CheckCircle2,
  History,
  Lock,
  MessageSquareWarning,
  Plus,
  RotateCcw,
  Send,
  Trash2,
} from 'lucide-react';
import type {
  InformeTecnicoDetalle,
  InformeTecnicoHistorialItem,
  ReferenciaAnexoInforme,
} from '../../services/memorandos.service';
import {
  useAccionesInforme,
  useCapacidadesInforme,
  useHistorialInforme,
  type UnidadEmisoraDto,
} from '../../services/motorDocumental.service';

export const LIMITACION_ACADEMICA_POR_DEFECTO =
  'No existe integración oficial con el sistema académico (notas, matrículas, créditos y actas de estudios concluidos pendientes de verificación institucional). Este informe técnico no certifica ni fabrica registros académicos.';

export interface PanelCamposInformeTecnicoProps {
  unidadRevisionAreaId: string;
  onChangeUnidadRevisionAreaId: (v: string) => void;
  procedimientoCodigoRef: string;
  onChangeProcedimientoCodigoRef: (v: string) => void;
  antecedentes: string;
  onChangeAntecedentes: (v: string) => void;
  documentosEvaluados: string[];
  onChangeDocumentosEvaluados: (v: string[]) => void;
  analisisTecnico: string;
  onChangeAnalisisTecnico: (v: string) => void;
  observacionesTecnicas: string;
  onChangeObservacionesTecnicas: (v: string) => void;
  conclusiones: string;
  onChangeConclusiones: (v: string) => void;
  recomendaciones: string[];
  onChangeRecomendaciones: (v: string[]) => void;
  referenciasAnexos: ReferenciaAnexoInforme[];
  onChangeReferenciasAnexos: (v: ReferenciaAnexoInforme[]) => void;
  limitacionDatosAcademicos: string;
  onChangeLimitacionDatosAcademicos: (v: string) => void;
  unidadesDisponibles: UnidadEmisoraDto[];
  readOnly: boolean;
  esEntornoLaboratorio?: boolean;
}

export const PanelCamposInformeTecnico: React.FC<PanelCamposInformeTecnicoProps> = ({
  unidadRevisionAreaId,
  onChangeUnidadRevisionAreaId,
  procedimientoCodigoRef,
  onChangeProcedimientoCodigoRef,
  antecedentes,
  onChangeAntecedentes,
  documentosEvaluados,
  onChangeDocumentosEvaluados,
  analisisTecnico,
  onChangeAnalisisTecnico,
  observacionesTecnicas,
  onChangeObservacionesTecnicas,
  conclusiones,
  onChangeConclusiones,
  recomendaciones,
  onChangeRecomendaciones,
  referenciasAnexos,
  onChangeReferenciasAnexos,
  limitacionDatosAcademicos,
  onChangeLimitacionDatosAcademicos,
  unidadesDisponibles,
  readOnly,
  esEntornoLaboratorio = esModoLaboratorio(),
}) => {
  const [nuevoDocEval, setNuevoDocEval] = useState('');
  const [nuevaRec, setNuevaRec] = useState('');

  return (
    <div
      data-testid="panel-campos-informe-tecnico"
      className="rounded-lg border border-sky-200 bg-sky-50/50 p-4 space-y-4 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
            Sustento Técnico de Atención (INFORME_A4_V1)
          </h3>
          <p className="text-[11px] text-slate-600">
            Guardar o revisar este informe NO genera movimiento ATENCION automático ni cambia el estado del expediente.
          </p>
        </div>
        <span className="px-2 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-bold">
          {esEntornoLaboratorio ? 'SIN VALIDEZ OFICIAL — LABORATORIO' : 'Borrador técnico'}
        </span>
      </div>

      <div className="rounded-md border border-amber-300 bg-amber-50 p-2.5 text-[11px] text-amber-950">
        <p className="font-bold flex items-center gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
          Limitación de datos académicos (sin fabricación de notas ni actas):
        </p>
        <textarea
          id="inf-limitacion-academica"
          rows={2}
          disabled={readOnly}
          value={limitacionDatosAcademicos}
          onChange={(e) => onChangeLimitacionDatosAcademicos(e.target.value)}
          className="mt-1.5 w-full rounded border border-amber-300 bg-white px-2 py-1.5 text-[11px] text-slate-800 disabled:bg-slate-100"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor="inf-unidad-revision" className="block text-[11px] font-semibold text-slate-700 mb-1">
            Unidad de Revisión Técnica
          </label>
          <select
            id="inf-unidad-revision"
            disabled={readOnly}
            value={unidadRevisionAreaId}
            onChange={(e) => onChangeUnidadRevisionAreaId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 disabled:bg-slate-100"
          >
            <option value="">Misma unidad emisora (Segregación de funciones)</option>
            {unidadesDisponibles
              .filter((u) => ['SEC_ACAD', 'SDA', 'DIR'].includes(u.codigo))
              .map((u) => (
                <option key={u.area_id} value={u.area_id}>
                  {u.codigo} — {u.nombre}
                </option>
              ))}
          </select>
        </div>
        <div>
          <label htmlFor="inf-procedimiento" className="block text-[11px] font-semibold text-slate-700 mb-1">
            Procedimiento TUPA de referencia
          </label>
          <input
            id="inf-procedimiento"
            type="text"
            disabled={readOnly}
            value={procedimientoCodigoRef}
            onChange={(e) => onChangeProcedimientoCodigoRef(e.target.value)}
            placeholder="Ej. p4-fila-06"
            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 disabled:bg-slate-100"
          />
        </div>
      </div>

      <div>
        <label htmlFor="inf-antecedentes" className="block text-[11px] font-semibold text-slate-700 mb-1">
          1. Antecedentes *
        </label>
        <textarea
          id="inf-antecedentes"
          rows={3}
          disabled={readOnly}
          value={antecedentes}
          onChange={(e) => onChangeAntecedentes(e.target.value)}
          placeholder="Detalle la solicitud presentada, comprobante TUPA verificado y derivación al área técnica."
          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 disabled:bg-slate-100"
        />
      </div>

      <div>
        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
          2. Documentos Evaluados *
        </label>
        <ul className="space-y-1.5 mb-2">
          {documentosEvaluados.map((item, idx) => (
            <li key={idx} className="flex items-center gap-2">
              <input
                type="text"
                disabled={readOnly}
                value={item}
                onChange={(e) => {
                  const copia = [...documentosEvaluados];
                  copia[idx] = e.target.value;
                  onChangeDocumentosEvaluados(copia);
                }}
                className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 disabled:bg-slate-100"
              />
              {!readOnly && documentosEvaluados.length > 1 && (
                <button
                  type="button"
                  onClick={() => onChangeDocumentosEvaluados(documentosEvaluados.filter((_, i) => i !== idx))}
                  className="p-1.5 rounded text-rose-700 hover:bg-rose-50"
                  aria-label="Eliminar documento evaluado"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
        {!readOnly && (
          <div className="flex gap-2">
            <input
              type="text"
              value={nuevoDocEval}
              onChange={(e) => setNuevoDocEval(e.target.value)}
              placeholder="Agregar documento evaluado (ej. Recibo de pago TUPA confirmado)"
              className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
            />
            <button
              type="button"
              onClick={() => {
                if (nuevoDocEval.trim().length >= 2) {
                  onChangeDocumentosEvaluados([...documentosEvaluados, nuevoDocEval.trim()]);
                  setNuevoDocEval('');
                }
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-slate-800 text-white text-[11px] font-semibold hover:bg-slate-900"
            >
              <Plus className="w-3 h-3" /> Agregar
            </button>
          </div>
        )}
      </div>

      <div>
        <label htmlFor="inf-analisis" className="block text-[11px] font-semibold text-slate-700 mb-1">
          3. Análisis Técnico *
        </label>
        <textarea
          id="inf-analisis"
          rows={4}
          disabled={readOnly}
          value={analisisTecnico}
          onChange={(e) => onChangeAnalisisTecnico(e.target.value)}
          placeholder="Análisis técnico objetivo de requisitos TUPA, verificación de pago y datos académicos disponibles/pendientes."
          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 disabled:bg-slate-100"
        />
      </div>

      <div>
        <label htmlFor="inf-observaciones" className="block text-[11px] font-semibold text-slate-700 mb-1">
          4. Observaciones Técnicas
        </label>
        <textarea
          id="inf-observaciones"
          rows={2}
          disabled={readOnly}
          value={observacionesTecnicas}
          onChange={(e) => onChangeObservacionesTecnicas(e.target.value)}
          placeholder="Observaciones o salvedades verificables del expediente."
          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 disabled:bg-slate-100"
        />
      </div>

      <div>
        <label htmlFor="inf-conclusiones" className="block text-[11px] font-semibold text-slate-700 mb-1">
          5. Conclusiones *
        </label>
        <textarea
          id="inf-conclusiones"
          rows={3}
          disabled={readOnly}
          value={conclusiones}
          onChange={(e) => onChangeConclusiones(e.target.value)}
          placeholder="Conclusiones técnicas de atención sin declarar emisión oficial ni certificación académica no verificada."
          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 disabled:bg-slate-100"
        />
      </div>

      <div>
        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
          6. Recomendaciones *
        </label>
        <ul className="space-y-1.5 mb-2">
          {recomendaciones.map((rec, idx) => (
            <li key={idx} className="flex items-center gap-2">
              <input
                type="text"
                disabled={readOnly}
                value={rec}
                onChange={(e) => {
                  const copia = [...recomendaciones];
                  copia[idx] = e.target.value;
                  onChangeRecomendaciones(copia);
                }}
                className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 disabled:bg-slate-100"
              />
              {!readOnly && recomendaciones.length > 1 && (
                <button
                  type="button"
                  onClick={() => onChangeRecomendaciones(recomendaciones.filter((_, i) => i !== idx))}
                  className="p-1.5 rounded text-rose-700 hover:bg-rose-50"
                  aria-label="Eliminar recomendación"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
        {!readOnly && (
          <div className="flex gap-2">
            <input
              type="text"
              value={nuevaRec}
              onChange={(e) => setNuevaRec(e.target.value)}
              placeholder="Agregar recomendación técnica"
              className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
            />
            <button
              type="button"
              onClick={() => {
                if (nuevaRec.trim().length >= 3) {
                  onChangeRecomendaciones([...recomendaciones, nuevaRec.trim()]);
                  setNuevaRec('');
                }
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-slate-800 text-white text-[11px] font-semibold hover:bg-slate-900"
            >
              <Plus className="w-3 h-3" /> Agregar
            </button>
          </div>
        )}
      </div>

      <div>
        <div className="flex items-center justify-between mb-1">
          <span className="text-[11px] font-semibold text-slate-700">7. Referencias y Anexos</span>
          {!readOnly && (
            <button
              type="button"
              onClick={() =>
                onChangeReferenciasAnexos([
                  ...referenciasAnexos,
                  { tipo: 'ANEXO', referencia: '', descripcion: '' },
                ])
              }
              className="text-[11px] font-semibold text-blue-700 hover:underline"
            >
              + Añadir referencia/anexo
            </button>
          )}
        </div>
        {referenciasAnexos.length > 0 && (
          <div className="space-y-1.5">
            {referenciasAnexos.map((r, idx) => (
              <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 items-center">
                <input
                  type="text"
                  disabled={readOnly}
                  value={r.tipo}
                  onChange={(e) => {
                    const copia = [...referenciasAnexos];
                    copia[idx] = { ...copia[idx], tipo: e.target.value };
                    onChangeReferenciasAnexos(copia);
                  }}
                  placeholder="Tipo"
                  className="sm:col-span-3 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                />
                <input
                  type="text"
                  disabled={readOnly}
                  value={r.referencia}
                  onChange={(e) => {
                    const copia = [...referenciasAnexos];
                    copia[idx] = { ...copia[idx], referencia: e.target.value };
                    onChangeReferenciasAnexos(copia);
                  }}
                  placeholder="Referencia (ej. EXP-2026-000002)"
                  className="sm:col-span-4 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                />
                <input
                  type="text"
                  disabled={readOnly}
                  value={r.descripcion ?? ''}
                  onChange={(e) => {
                    const copia = [...referenciasAnexos];
                    copia[idx] = { ...copia[idx], descripcion: e.target.value };
                    onChangeReferenciasAnexos(copia);
                  }}
                  placeholder="Descripción"
                  className="sm:col-span-4 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                />
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => onChangeReferenciasAnexos(referenciasAnexos.filter((_, i) => i !== idx))}
                    className="sm:col-span-1 p-1 text-rose-700 hover:bg-rose-50 rounded"
                    aria-label="Quitar referencia"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export interface PanelFlujoInformeTecnicoProps {
  documentoId: string;
  areaEmisoraId: string;
  creadoPorId: string;
  usuarioActualId?: string | null;
  detalleInicial?: InformeTecnicoDetalle | null;
  historialInicial?: InformeTecnicoHistorialItem[];
  onRecargarDocumento: () => Promise<void>;
  onActualizarMensaje: (msg: { tipo: 'ok' | 'err'; texto: string }) => void;
  esEntornoLaboratorio?: boolean;
}

export const PanelFlujoInformeTecnico: React.FC<PanelFlujoInformeTecnicoProps> = ({
  documentoId,
  areaEmisoraId,
  creadoPorId,
  usuarioActualId,
  detalleInicial,
  historialInicial,
  onRecargarDocumento,
  onActualizarMensaje,
  esEntornoLaboratorio,
}) => {
  const { data: histData } = useHistorialInforme(documentoId, true);
  const detalle = histData?.detalle ?? detalleInicial ?? null;
  const historial = histData?.historial ?? historialInicial ?? [];
  const areaRevisionEfectiva = detalle?.unidad_revision_area_id ?? areaEmisoraId;
  const { data: capsEmisor } = useCapacidadesInforme(areaEmisoraId, Boolean(areaEmisoraId));
  const { data: capsRevisor } = useCapacidadesInforme(
    areaRevisionEfectiva,
    Boolean(areaRevisionEfectiva) && areaRevisionEfectiva !== areaEmisoraId,
  );
  const capsRevisorFinal = areaRevisionEfectiva === areaEmisoraId ? capsEmisor : capsRevisor;
  const esLab =
    esEntornoLaboratorio ??
    (esModoLaboratorio() || capsEmisor?.es_entorno_laboratorio === true || capsRevisorFinal?.es_entorno_laboratorio === true);
  const acciones = useAccionesInforme(documentoId);
  const [observacionTxt, setObservacionTxt] = useState('');

  if (!detalle) return null;

  const estadoRev = detalle.estado_revision;
  const ver = detalle.version_documental;
  const esCreador = Boolean(usuarioActualId && creadoPorId === usuarioActualId);
  const puedeEnviar = ['BORRADOR', 'OBSERVADA'].includes(estadoRev) && Boolean(capsEmisor?.puede_redactar);
  const puedeRevisar = Boolean(capsRevisorFinal?.puede_revisar && !esCreador);

  const ejecutar = async (accion: 'enviar-revision' | 'observar' | 'devolver-borrador' | 'aprobar-revision-lab') => {
    try {
      const clave = `inf-${accion}-${documentoId}-v${ver}-${Date.now()}`;
      if (accion === 'enviar-revision') {
        const res = await acciones.enviarRevision.mutateAsync({
          observacion: observacionTxt.trim() || undefined,
          version_esperada: ver,
          clave_idempotencia: clave,
        });
        onActualizarMensaje({ tipo: 'ok', texto: res.mensaje });
      } else if (accion === 'observar') {
        const res = await acciones.observar.mutateAsync({
          observacion: observacionTxt.trim(),
          version_esperada: ver,
          clave_idempotencia: clave,
        });
        onActualizarMensaje({ tipo: 'ok', texto: res.mensaje });
      } else if (accion === 'devolver-borrador') {
        const res = await acciones.devolverBorrador.mutateAsync({
          observacion: observacionTxt.trim() || 'Devuelto a borrador para subsanación técnica.',
          version_esperada: ver,
          clave_idempotencia: clave,
        });
        onActualizarMensaje({ tipo: 'ok', texto: res.mensaje });
      } else {
        const res = await acciones.aprobarRevisionLab.mutateAsync({
          observacion: observacionTxt.trim() || undefined,
          version_esperada: ver,
          clave_idempotencia: clave,
        });
        onActualizarMensaje({ tipo: 'ok', texto: res.mensaje });
      }
      setObservacionTxt('');
      await onRecargarDocumento();
    } catch (err) {
      onActualizarMensaje({
        tipo: 'err',
        texto: err instanceof Error ? err.message : 'No se pudo completar la acción técnica sobre el informe.',
      });
    }
  };

  return (
    <div data-testid="panel-flujo-informe-tecnico" className="rounded-lg border border-slate-200 bg-white p-4 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-900">
            Revisión de Sustento Técnico del Informe ({detalle.codigo_trazabilidad})
          </h4>
          <p className="text-[11px] text-slate-600">
            Versión v{ver} · Estado revisión: <strong>{estadoRev}</strong>
            {detalle.revisado_por_nombre ? ` · Revisado por ${detalle.revisado_por_nombre}` : ''}
          </p>
        </div>
        <span className="px-2 py-0.5 rounded font-mono text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
          {esLab ? `${estadoRev} · SIN VALIDEZ OFICIAL` : estadoRev}
        </span>
      </div>

      {detalle.ultima_observacion && (
        <div className="rounded border border-rose-200 bg-rose-50 p-2.5 text-[11px] text-rose-900">
          <strong>Última observación:</strong> {detalle.ultima_observacion}
        </div>
      )}

      <textarea
        rows={2}
        value={observacionTxt}
        onChange={(e) => setObservacionTxt(e.target.value)}
        placeholder="Comentario de envío o motivo de observación / devolución (mín. 5 caracteres para observar)"
        className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
      />

      <div className="flex flex-wrap gap-2">
        {puedeEnviar && (
          <button
            type="button"
            onClick={() => void ejecutar('enviar-revision')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800"
          >
            <Send className="w-3.5 h-3.5" /> Enviar a Revisión Técnica
          </button>
        )}

        {estadoRev === 'PENDIENTE_REVISION' && puedeRevisar && (
          <>
            <button
              type="button"
              onClick={() => void ejecutar('observar')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-700 text-white text-xs font-semibold hover:bg-rose-800"
            >
              <MessageSquareWarning className="w-3.5 h-3.5" /> Observar Informe
            </button>
            <button
              type="button"
              onClick={() => void ejecutar('aprobar-revision-lab')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800"
            >
              <CheckCircle2 className="w-3.5 h-3.5" /> Conformidad Técnica (Lab)
            </button>
          </>
        )}

        {['PENDIENTE_REVISION', 'OBSERVADA', 'REVISION_CONFORME'].includes(estadoRev) && (puedeRevisar || esCreador) && (
          <button
            type="button"
            onClick={() => void ejecutar('devolver-borrador')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Devolver a Borrador
          </button>
        )}

        <button
          type="button"
          disabled
          title="Deshabilitado en Bloque 6A-1: lector DNIe pendiente."
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-200 text-slate-500 text-xs font-semibold cursor-not-allowed"
        >
          <Lock className="w-3.5 h-3.5" /> Firmar / Emitir Oficial (Bloqueado — DNIe pendiente)
        </button>
      </div>

      {esCreador && estadoRev === 'PENDIENTE_REVISION' && (
        <p className="text-[11px] text-slate-600">
          Segregación de funciones activa: otro funcionario habilitado debe revisar el informe técnico.
        </p>
      )}

      {historial.length > 0 && (
        <div className="pt-2 border-t border-slate-100 space-y-1">
          <div className="flex items-center gap-1.5 font-bold text-slate-700 text-[11px]">
            <History className="w-3.5 h-3.5" /> Historial WORM ({historial.length})
          </div>
          <ul className="divide-y divide-slate-100">
            {historial.map((h) => (
              <li key={h.historial_id} className="py-1 flex flex-wrap justify-between gap-2 text-[11px]">
                <span>
                  <strong className="font-mono">v{h.version_documental}</strong> · {h.tipo_evento} ({h.estado_anterior ?? 'INICIO'} → {h.estado_posterior})
                  {h.detalle ? ` — ${h.detalle}` : ''}
                </span>
                <span className="text-slate-500">{h.actor_nombre ?? 'Sistema'}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
