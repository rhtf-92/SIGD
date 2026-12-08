import React, { useState } from 'react';
import { esModoLaboratorio } from '../../config/env';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FileWarning,
  History,
  Lock,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type {
  ConstanciaDetalle,
  ConstanciaEvidencia,
  ConstanciaHistorialItem,
  ConstanciaVerificacionArea,
  EstadoDocumentoInterno,
  SubtipoConstancia,
} from '../../services/memorandos.service';
import {
  motorDocumentalService,
  useAccionesConstancia,
  useHistorialConstancia,
  useProgramasConstancia,
} from '../../services/motorDocumental.service';

export interface PanelCamposConstanciaProps {
  subtipo: SubtipoConstancia;
  onChangeSubtipo: (v: SubtipoConstancia) => void;
  solicitanteNombre: string;
  onChangeSolicitanteNombre: (v: string) => void;
  solicitanteTipoDoc: string;
  onChangeSolicitanteTipoDoc: (v: string) => void;
  solicitanteNumDoc: string;
  onChangeSolicitanteNumDoc: (v: string) => void;
  programaEstudioId: string;
  onChangeProgramaEstudioId: (id: string, nombre: string) => void;
  programaEstudioNombre: string;
  motivo: string;
  onChangeMotivo: (v: string) => void;
  fechaDocumento: string;
  onChangeFechaDocumento: (v: string) => void;
  autoridadValidadoraCargo: string;
  onChangeAutoridadValidadoraCargo: (v: string) => void;
  codigoProcedimientoTupa: string;
  onChangeCodigoProcedimientoTupa: (v: string) => void;
  evidencias: ConstanciaEvidencia[];
  onChangeEvidencias: (v: ConstanciaEvidencia[]) => void;
  readOnly: boolean;
  esEntornoLaboratorio?: boolean;
}

export const PanelCamposConstancia: React.FC<PanelCamposConstanciaProps> = ({
  subtipo,
  onChangeSubtipo,
  solicitanteNombre,
  onChangeSolicitanteNombre,
  solicitanteTipoDoc,
  onChangeSolicitanteTipoDoc,
  solicitanteNumDoc,
  onChangeSolicitanteNumDoc,
  programaEstudioId,
  onChangeProgramaEstudioId,
  programaEstudioNombre,
  motivo,
  onChangeMotivo,
  fechaDocumento,
  onChangeFechaDocumento,
  autoridadValidadoraCargo,
  onChangeAutoridadValidadoraCargo,
  codigoProcedimientoTupa,
  onChangeCodigoProcedimientoTupa,
  evidencias,
  onChangeEvidencias,
  readOnly,
  esEntornoLaboratorio = esModoLaboratorio(),
}) => {
  const { data: programas = [] } = useProgramasConstancia(true);

  return (
    <div
      data-testid="panel-campos-constancia"
      className="rounded-lg border border-slate-300 bg-slate-50 p-4 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
            Datos Estructurados de Constancia Institucional (CONSTANCIA_A4_V1)
          </h3>
          <p className="text-[11px] text-slate-600">
            Preparación controlada sin emisión oficial automática ni presunción de no adeudo sin fuentes integradas.
          </p>
        </div>
        <span className="px-2 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-bold">
          {esEntornoLaboratorio ? 'SIN VALIDEZ OFICIAL — LABORATORIO' : 'Borrador · Pendiente de firma'}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label htmlFor="const-subtipo" className="block text-[11px] font-semibold text-slate-700 mb-1">
            Tipo de Constancia <span className="text-red-500">*</span>
          </label>
          <select
            id="const-subtipo"
            value={subtipo}
            onChange={(e) => {
              const nuevo = e.target.value as SubtipoConstancia;
              onChangeSubtipo(nuevo);
              if (nuevo === 'NO_ADEUDAR' && !codigoProcedimientoTupa) {
                onChangeCodigoProcedimientoTupa('p4-fila-02');
              }
            }}
            disabled={readOnly}
            className="w-full text-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-100"
          >
            <option value="NO_ADEUDAR">Constancia de No Adeudar (p4-fila-02)</option>
            <option value="ESTUDIOS">Constancia de Estudios</option>
            <option value="EGRESADO">Constancia de Egresado</option>
            <option value="OTRA">Otra Constancia Institucional</option>
          </select>
        </div>

        <div>
          <label htmlFor="const-tupa" className="block text-[11px] font-semibold text-slate-700 mb-1">
            Procedimiento TUPA (opcional)
          </label>
          <input
            id="const-tupa"
            type="text"
            value={codigoProcedimientoTupa}
            onChange={(e) => onChangeCodigoProcedimientoTupa(e.target.value)}
            disabled={readOnly}
            placeholder="Ej. p4-fila-02"
            className="w-full text-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-100"
          />
        </div>

        <div>
          <label htmlFor="const-fecha" className="block text-[11px] font-semibold text-slate-700 mb-1">
            Fecha de Preparación
          </label>
          <input
            id="const-fecha"
            type="date"
            value={fechaDocumento}
            onChange={(e) => onChangeFechaDocumento(e.target.value)}
            disabled={readOnly}
            className="w-full text-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-100"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="sm:col-span-1">
          <label htmlFor="const-solicitante-nombre" className="block text-[11px] font-semibold text-slate-700 mb-1">
            Persona Solicitante <span className="text-red-500">*</span>
          </label>
          <input
            id="const-solicitante-nombre"
            type="text"
            value={solicitanteNombre}
            onChange={(e) => onChangeSolicitanteNombre(e.target.value)}
            disabled={readOnly}
            placeholder="Nombres y apellidos completos"
            className="w-full text-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-100"
          />
        </div>

        <div>
          <label htmlFor="const-solicitante-tipo-doc" className="block text-[11px] font-semibold text-slate-700 mb-1">
            Tipo de Documento <span className="text-red-500">*</span>
          </label>
          <select
            id="const-solicitante-tipo-doc"
            value={solicitanteTipoDoc}
            onChange={(e) => onChangeSolicitanteTipoDoc(e.target.value)}
            disabled={readOnly}
            className="w-full text-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-100"
          >
            <option value="DNI">DNI</option>
            <option value="CE">Carnet de Extranjería (CE)</option>
            <option value="PASAPORTE">Pasaporte</option>
          </select>
        </div>

        <div>
          <label htmlFor="const-solicitante-num-doc" className="block text-[11px] font-semibold text-slate-700 mb-1">
            N.º Documento de Identidad <span className="text-red-500">*</span>
          </label>
          <input
            id="const-solicitante-num-doc"
            type="text"
            value={solicitanteNumDoc}
            onChange={(e) => onChangeSolicitanteNumDoc(e.target.value)}
            disabled={readOnly}
            placeholder="Ej. 90000010"
            className="w-full text-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-100"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor="const-programa" className="block text-[11px] font-semibold text-slate-700 mb-1">
            Programa de Estudios (cuando corresponda)
          </label>
          <select
            id="const-programa"
            value={programaEstudioId}
            onChange={(e) => {
              const selId = e.target.value;
              const p = programas.find((item) => item.programa_id === selId);
              onChangeProgramaEstudioId(selId, p ? `${p.nombre_oficial} (${p.codigo})` : '');
            }}
            disabled={readOnly}
            className="w-full text-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-100"
          >
            <option value="">
              {programaEstudioNombre ? `${programaEstudioNombre} (solo texto)` : '-- No aplica / Seleccionar programa --'}
            </option>
            {programas.map((p) => (
              <option key={p.programa_id} value={p.programa_id}>
                {p.nombre_oficial} ({p.codigo})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="const-autoridad" className="block text-[11px] font-semibold text-slate-700 mb-1">
            Autoridad que debe validar
          </label>
          <input
            id="const-autoridad"
            type="text"
            value={autoridadValidadoraCargo}
            onChange={(e) => onChangeAutoridadValidadoraCargo(e.target.value)}
            disabled={readOnly}
            placeholder="Dirección General (pendiente confirmación oficial)"
            className="w-full text-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-100"
          />
        </div>
      </div>

      <div>
        <label htmlFor="const-motivo" className="block text-[11px] font-semibold text-slate-700 mb-1">
          Motivo / Finalidad de la Constancia <span className="text-red-500">*</span>
        </label>
        <textarea
          id="const-motivo"
          rows={2}
          value={motivo}
          onChange={(e) => onChangeMotivo(e.target.value)}
          disabled={readOnly}
          placeholder="Ej. Fines de titulación según procedimiento TUPA p4-fila-02"
          className="w-full text-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-100"
        />
      </div>

      {/* Evidencias utilizadas */}
      <div className="space-y-2 border-t border-slate-200 pt-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-slate-700">
            Evidencias Utilizadas / Respaldo Documental ({evidencias.length})
          </span>
          {!readOnly && (
            <button
              type="button"
              onClick={() =>
                onChangeEvidencias([
                  ...evidencias,
                  { tipo: 'RECIBO_TUPA', referencia: '', descripcion: '' },
                ])
              }
              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
            >
              <Plus className="h-3 w-3" /> Añadir evidencia
            </button>
          )}
        </div>
        {evidencias.length === 0 ? (
          <p className="text-[11px] text-slate-500">
            Sin evidencias registradas todavía. Las constancias no pueden emitirse sin evidencias verificables.
          </p>
        ) : (
          <div className="space-y-2">
            {evidencias.map((ev, idx) => (
              <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                <input
                  type="text"
                  value={ev.tipo}
                  disabled={readOnly}
                  onChange={(e) => {
                    const next = [...evidencias];
                    next[idx] = { ...ev, tipo: e.target.value };
                    onChangeEvidencias(next);
                  }}
                  placeholder="Tipo (ej. RECIBO_TUPA)"
                  className="sm:col-span-3 text-xs rounded border border-slate-300 bg-white px-2.5 py-1.5"
                />
                <input
                  type="text"
                  value={ev.referencia}
                  disabled={readOnly}
                  onChange={(e) => {
                    const next = [...evidencias];
                    next[idx] = { ...ev, referencia: e.target.value };
                    onChangeEvidencias(next);
                  }}
                  placeholder="Referencia (ej. REC-2026-000001)"
                  className="sm:col-span-4 text-xs rounded border border-slate-300 bg-white px-2.5 py-1.5"
                />
                <input
                  type="text"
                  value={ev.descripcion ?? ''}
                  disabled={readOnly}
                  onChange={(e) => {
                    const next = [...evidencias];
                    next[idx] = { ...ev, descripcion: e.target.value };
                    onChangeEvidencias(next);
                  }}
                  placeholder="Descripción breve"
                  className="sm:col-span-4 text-xs rounded border border-slate-300 bg-white px-2.5 py-1.5"
                />
                {!readOnly && (
                  <button
                    type="button"
                    aria-label="Eliminar evidencia"
                    onClick={() => onChangeEvidencias(evidencias.filter((_, i) => i !== idx))}
                    className="sm:col-span-1 inline-flex justify-center p-1.5 text-slate-500 hover:text-red-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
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

export interface PanelFlujoConstanciaProps {
  documentoId: string;
  estadoDocumentoInterno: EstadoDocumentoInterno;
  areaEmisoraId: string;
  detalleInicial?: ConstanciaDetalle | null;
  historialInicial?: ConstanciaHistorialItem[];
  onActualizarMensaje?: (msg: { tipo: 'ok' | 'error'; texto: string }) => void;
  onRecargarDocumento?: () => Promise<unknown>;
}

const BADGE_ESTADO_VERIF: Record<string, string> = {
  PENDIENTE: 'bg-slate-100 text-slate-800 border-slate-300',
  NO_INTEGRADA: 'bg-amber-100 text-amber-900 border-amber-300',
  CONFORME: 'bg-emerald-100 text-emerald-900 border-emerald-300',
  CON_OBSERVACION: 'bg-amber-100 text-amber-900 border-amber-400',
  NO_CONFORME: 'bg-red-100 text-red-900 border-red-300',
};

export const PanelFlujoConstancia: React.FC<PanelFlujoConstanciaProps> = ({
  documentoId,
  areaEmisoraId,
  detalleInicial,
  historialInicial,
  onActualizarMensaje,
  onRecargarDocumento,
}) => {
  const { data: histQuery } = useHistorialConstancia(documentoId, true);
  const acciones = useAccionesConstancia(documentoId);

  const [observacionAccion, setObservacionAccion] = useState('');
  const [depEditando, setDepEditando] = useState<string | null>(null);
  const [verifEstado, setVerifEstado] = useState<'CONFORME' | 'CON_OBSERVACION' | 'NO_CONFORME'>('CON_OBSERVACION');
  const [verifDetalle, setVerifDetalle] = useState('');
  const [verifEvTipo, setVerifEvTipo] = useState('INFORME_CAJA');
  const [verifEvRef, setVerifEvRef] = useState('');
  const [verifAdjuntoId, setVerifAdjuntoId] = useState('');
  const [descargandoPdf, setDescargandoPdf] = useState(false);

  const detalle = histQuery?.detalle ?? detalleInicial ?? null;
  const historial = histQuery?.historial ?? historialInicial ?? [];
  const caps = histQuery?.capacidades_constancia;
  const estadoConst = detalle?.estado_constancia ?? 'BORRADOR';
  const esLab = esModoLaboratorio() || detalle?.es_solo_laboratorio === true || caps?.es_entorno_laboratorio === true;

  const notificar = (tipo: 'ok' | 'error', errOrMsg: unknown) => {
    if (!onActualizarMensaje) return;
    if (typeof errOrMsg === 'string') {
      onActualizarMensaje({ tipo, texto: errOrMsg });
      return;
    }
    const msg =
      errOrMsg instanceof Error
        ? errOrMsg.message
        : 'Ocurrió un error al ejecutar la operación sobre la constancia.';
    onActualizarMensaje({ tipo, texto: msg });
  };

  const abrirFormVerificacion = (v: ConstanciaVerificacionArea) => {
    setDepEditando(v.codigo_dependencia);
    setVerifEstado(v.codigo_dependencia === 'BIBLIOTECA' ? 'CON_OBSERVACION' : 'CONFORME');
    setVerifDetalle('');
    setVerifEvTipo(v.codigo_dependencia === 'TESORERIA_FINANCIERA' ? 'CONSULTA_ORDEN_PAGO' : 'ACTA_VERIFICACION');
    setVerifEvRef('');
    setVerifAdjuntoId('');
  };

  const manejarDescargarPdf = async () => {
    setDescargandoPdf(true);
    try {
      const { blob, sha256 } = await motorDocumentalService.descargarPdfProvisional(documentoId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `constancia-provisional-${detalle?.codigo_trazabilidad ?? documentoId.slice(0, 8)}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notificar(
        'ok',
        `PDF provisional descargado (${sha256 ? `SHA-256: ${sha256.slice(0, 16)}...` : esLab ? 'SIN VALIDEZ OFICIAL' : 'Borrador preliminar'}).`,
      );
    } catch (e) {
      notificar('error', e);
    } finally {
      setDescargandoPdf(false);
    }
  };

  return (
    <section
      data-testid="panel-flujo-constancia"
      aria-label="Flujo y Verificaciones de Constancia Institucional"
      className="rounded-xl border border-slate-300 bg-white p-4 space-y-4 shadow-xs"
    >
      {/* Cabecera de trazabilidad y estado */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold text-slate-900">
              Circuito de Verificación — Constancia Institucional (Bloque 5B-2)
            </h3>
            <span
              data-testid="badge-estado-constancia"
              className="px-2 py-0.5 rounded bg-slate-900 text-white text-[10px] font-bold"
            >
              {estadoConst}
            </span>
            {detalle?.codigo_trazabilidad && (
              <code className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-mono">
                {detalle.codigo_trazabilidad} · v{detalle.version_documental}
              </code>
            )}
          </div>
          <p className="text-[11px] text-slate-600 mt-1">
            Unidad emisora: {areaEmisoraId.slice(0, 8)}... · Correlativo definitivo reservado (NO asignado en fase provisional).
          </p>
        </div>

        <button
          type="button"
          onClick={() => void manejarDescargarPdf()}
          disabled={descargandoPdf}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-60"
        >
          <Download className="h-3.5 w-3.5" />
          {descargandoPdf ? 'Descargando...' : 'Descargar PDF Provisional'}
        </button>
      </div>

      {/* Diagnóstico de Tesorería */}
      {detalle?.consulta_tesoreria_resumen && (
        <div
          data-testid="bloque-diagnostico-tesoreria"
          className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-1.5 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-bold text-amber-950">
              <Database className="h-3.5 w-3.5" />
              Consulta en Tesorería (`{detalle.consulta_tesoreria_resumen.fuente_consultada}`)
            </div>
            <button
              type="button"
              onClick={async () => {
                try {
                  await acciones.consultarTesoreria.mutateAsync();
                  if (onRecargarDocumento) await onRecargarDocumento();
                  notificar('ok', 'Consulta en sigd_tra.orden_pago actualizada.');
                } catch (e) {
                  notificar('error', e);
                }
              }}
              disabled={acciones.consultarTesoreria.isPending}
              className="inline-flex items-center gap-1 rounded border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
            >
              <RefreshCw className="h-3 w-3" /> Actualizar consulta
            </button>
          </div>
          <div className="text-amber-900">
            Órdenes vinculadas: <strong>{detalle.consulta_tesoreria_resumen.total_ordenes_relacionadas}</strong> · Pagadas:{' '}
            <strong>{detalle.consulta_tesoreria_resumen.ordenes_pagadas}</strong> · Pendientes:{' '}
            <strong>{detalle.consulta_tesoreria_resumen.ordenes_pendientes}</strong> · Último recibo:{' '}
            <code>{detalle.consulta_tesoreria_resumen.ultimo_recibo ?? 'Ninguno'}</code>
          </div>
          <p className="text-[11px] font-semibold text-amber-950">
            {detalle.consulta_tesoreria_resumen.advertencia_honesta}
          </p>
        </div>
      )}

      {/* Matriz de Verificaciones por Área */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-bold uppercase tracking-wide text-slate-800">
            Verificaciones por Área / Dependencia ({detalle?.verificaciones.length ?? 0})
          </h4>
        </div>

        <div className="space-y-2">
          {(detalle?.verificaciones ?? []).map((v) => (
            <div
              key={v.verificacion_id}
              data-testid={`verif-dep-${v.codigo_dependencia}`}
              className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-slate-900">{v.nombre_dependencia}</span>
                    <span
                      className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                        BADGE_ESTADO_VERIF[v.estado_verificacion] ?? 'bg-slate-100 text-slate-800 border-slate-300'
                      }`}
                    >
                      {v.estado_verificacion}
                    </span>
                    <span className="text-[10px] font-medium text-slate-600">
                      {v.fuente_integrada ? 'Fuente parcialmente integrada' : 'Fuente NO integrada en SIGD'}
                    </span>
                  </div>
                  {v.area_competente_codigo && (
                    <div className="text-[11px] text-slate-600">
                      Área competente asignada: <strong>{v.area_competente_codigo}</strong> — {v.area_competente_nombre}
                    </div>
                  )}
                  {v.resultado_detalle && (
                    <p className="text-[11px] text-slate-700">{v.resultado_detalle}</p>
                  )}
                  {(v.responsable_nombre || v.evidencia_referencia) && (
                    <div className="text-[11px] text-slate-600">
                      {v.responsable_nombre && <span>Responsable: <strong>{v.responsable_nombre}</strong> · </span>}
                      {v.evidencia_referencia && (
                        <span>
                          Evidencia [{v.evidencia_tipo}]: <code>{v.evidencia_referencia}</code>
                        </span>
                      )}
                    </div>
                  )}
                  {!v.actor_puede_verificar && v.motivo_restriccion_verificacion && (
                    <div className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                      <Lock className="h-3 w-3" /> {v.motivo_restriccion_verificacion}
                    </div>
                  )}
                </div>

                {v.actor_puede_verificar && depEditando !== v.codigo_dependencia && (
                  <button
                    type="button"
                    onClick={() => abrirFormVerificacion(v)}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
                  >
                    Registrar verificación
                  </button>
                )}
              </div>

              {depEditando === v.codigo_dependencia && (
                <div className="rounded border border-slate-300 bg-white p-3 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-700 mb-0.5">
                        Resultado
                      </label>
                      <select
                        value={verifEstado}
                        onChange={(e) =>
                          setVerifEstado(e.target.value as 'CONFORME' | 'CON_OBSERVACION' | 'NO_CONFORME')
                        }
                        className="w-full text-xs rounded border border-slate-300 px-2 py-1.5"
                      >
                        <option value="CONFORME">CONFORME (con evidencia)</option>
                        <option value="CON_OBSERVACION">CON OBSERVACIÓN</option>
                        <option value="NO_CONFORME">NO CONFORME (con deuda/pendiente)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-700 mb-0.5">
                        Tipo de Evidencia
                      </label>
                      <input
                        type="text"
                        value={verifEvTipo}
                        onChange={(e) => setVerifEvTipo(e.target.value)}
                        className="w-full text-xs rounded border border-slate-300 px-2 py-1.5"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-700 mb-0.5">
                        Referencia de Evidencia
                      </label>
                      <input
                        type="text"
                        value={verifEvRef}
                        onChange={(e) => setVerifEvRef(e.target.value)}
                        placeholder="Ej. INFORME-TES-2026-01"
                        className="w-full text-xs rounded border border-slate-300 px-2 py-1.5"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={verifDetalle}
                      onChange={(e) => setVerifDetalle(e.target.value)}
                      placeholder="Detalle verificable del resultado en esta unidad"
                      className="text-xs rounded border border-slate-300 px-2.5 py-1.5"
                    />
                    <input
                      type="text"
                      value={verifAdjuntoId}
                      onChange={(e) => setVerifAdjuntoId(e.target.value)}
                      placeholder="UUID documento_adjunto (obligatorio en Biblioteca)"
                      className="text-xs rounded border border-slate-300 px-2.5 py-1.5"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={acciones.registrarVerificacionArea.isPending}
                      onClick={async () => {
                        try {
                          await acciones.registrarVerificacionArea.mutateAsync({
                            codigoDependencia: v.codigo_dependencia,
                            payload: {
                              estado_verificacion: verifEstado,
                              resultado_detalle: verifDetalle,
                              evidencia_tipo: verifEvTipo,
                              evidencia_referencia: verifEvRef,
                              documento_adjunto_id: verifAdjuntoId.trim() || null,
                            },
                          });
                          setDepEditando(null);
                          if (onRecargarDocumento) await onRecargarDocumento();
                          notificar('ok', `Verificación de ${v.nombre_dependencia} registrada.`);
                        } catch (e) {
                          notificar('error', e);
                        }
                      }}
                      className="rounded bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                    >
                      Guardar resultado
                    </button>
                    <button
                      type="button"
                      onClick={() => setDepEditando(null)}
                      className="rounded border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Motivos explícitos de bloqueo oficial */}
      <div
        data-testid="bloque-motivos-bloqueo-constancia"
        className="rounded-lg border border-red-200 bg-red-50 p-3 space-y-1.5"
      >
        <div className="flex items-center gap-1.5 text-xs font-bold text-red-900">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          Emisión Oficial Bloqueada — Condiciones Institucionales Pendientes
        </div>
        <ul className="list-disc pl-5 text-[11px] text-red-900 space-y-0.5">
          {(detalle?.motivos_bloqueo ?? [
            caps?.motivo_bloqueo_emision_oficial ??
              'Emisión oficial y firma digital permanecen bloqueadas en Bloque 5B-2.',
          ]).map((m, idx) => (
            <li key={idx}>{m}</li>
          ))}
        </ul>
      </div>

      {/* Controles de transición y verificación de bloqueo */}
      <div className="space-y-2 border-t border-slate-200 pt-3">
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={observacionAccion}
            onChange={(e) => setObservacionAccion(e.target.value)}
            placeholder="Observación opcional / motivo de devolución (mín. 5 caracteres para devolver)"
            className="flex-1 text-xs rounded-lg border border-slate-300 bg-white px-3 py-2"
          />
          <div className="flex flex-wrap gap-2">
            {estadoConst === 'BORRADOR' && (
              <button
                type="button"
                disabled={acciones.solicitarVerificacion.isPending || !caps?.puede_solicitar_verificacion}
                onClick={async () => {
                  try {
                    await acciones.solicitarVerificacion.mutateAsync(observacionAccion || undefined);
                    setObservacionAccion('');
                    if (onRecargarDocumento) await onRecargarDocumento();
                    notificar('ok', 'Verificación evaluada sin consumir correlativo.');
                  } catch (e) {
                    notificar('error', e);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" /> Solicitar Verificación
              </button>
            )}

            {estadoConst !== 'BORRADOR' && estadoConst !== 'ANULADO' && (
              <button
                type="button"
                disabled={acciones.devolverBorrador.isPending}
                onClick={async () => {
                  try {
                    await acciones.devolverBorrador.mutateAsync(
                      observacionAccion.trim().length >= 5
                        ? observacionAccion.trim()
                        : 'Devolución para subsanación o actualización de datos.',
                    );
                    setObservacionAccion('');
                    if (onRecargarDocumento) await onRecargarDocumento();
                    notificar('ok', 'Constancia devuelta a BORRADOR.');
                  } catch (e) {
                    notificar('error', e);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
              >
                <FileWarning className="h-3.5 w-3.5" /> Devolver a Borrador
              </button>
            )}

            <button
              type="button"
              disabled={acciones.solicitarAutorizacion.isPending}
              onClick={async () => {
                try {
                  await acciones.solicitarAutorizacion.mutateAsync(observacionAccion || undefined);
                  if (onRecargarDocumento) await onRecargarDocumento();
                  notificar('ok', 'Enviada a revisión de autorización.');
                } catch (e) {
                  notificar('error', e);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" /> Solicitar Autorización
            </button>

            <button
              type="button"
              data-testid="btn-intentar-emision-oficial-constancia"
              disabled={acciones.intentarEmisionOficial.isPending}
              onClick={async () => {
                try {
                  await acciones.intentarEmisionOficial.mutateAsync(observacionAccion || undefined);
                } catch (e) {
                  notificar('error', e);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-2 text-xs font-semibold text-red-800 hover:bg-red-50 disabled:opacity-50"
            >
              <AlertTriangle className="h-3.5 w-3.5" /> Emisión Oficial (Bloqueada)
            </button>
          </div>
        </div>
      </div>

      {/* Historial versionado */}
      <div className="border-t border-slate-200 pt-3 space-y-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
          <History className="h-3.5 w-3.5" /> Historial de Trazabilidad y Versiones ({historial.length})
        </div>
        {historial.length === 0 ? (
          <p className="text-[11px] text-slate-500">Sin eventos registrados todavía.</p>
        ) : (
          <ul className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
            {historial.map((h) => (
              <li
                key={h.historial_id}
                className="rounded border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-700"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-slate-900">
                  <span>
                    v{h.version_documental} · {h.tipo_evento} ({h.estado_anterior ?? 'INICIO'} → {h.estado_posterior})
                  </span>
                  <span className="text-[10px] font-normal text-slate-500">
                    {new Date(h.creado_en).toLocaleString()}
                  </span>
                </div>
                {h.detalle && <p className="mt-0.5 text-slate-700">{h.detalle}</p>}
                <div className="text-[10px] text-slate-500 mt-0.5">
                  Actor: {h.actor_nombre ?? 'Sistema'} {h.area_actor_codigo ? `(${h.area_actor_codigo})` : ''}
                  {h.sha256_pdf ? ` · SHA-256: ${h.sha256_pdf.slice(0, 14)}...` : ''}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
};
