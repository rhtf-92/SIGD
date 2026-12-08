import React, { useState } from 'react';
import { esModoLaboratorio } from '../../config/env';
import { Download, History, Lock, Plus, Send, ShieldAlert, Trash2 } from 'lucide-react';
import type {
  CapacidadesOficioActor,
  EstadoDocumentoInterno,
  OficioAnexo,
  OficioDetalle,
  OficioHistorialItem,
  OficioReferenciaDoc,
} from '../../services/memorandos.service';
import {
  motorDocumentalService,
  useAccionesOficio,
  useCapacidadesOficio,
  useHistorialOficio,
} from '../../services/motorDocumental.service';

export interface PanelCamposOficioProps {
  tipoDestinatario: 'INTERNO' | 'EXTERNO';
  onChangeTipoDestinatario: (v: 'INTERNO' | 'EXTERNO') => void;
  destinatarioEntidad: string;
  onChangeDestinatarioEntidad: (v: string) => void;
  destinatarioDireccion: string;
  onChangeDestinatarioDireccion: (v: string) => void;
  fechaDocumento: string;
  onChangeFechaDocumento: (v: string) => void;
  anexos: OficioAnexo[];
  onChangeAnexos: (v: OficioAnexo[]) => void;
  referenciasDocs: OficioReferenciaDoc[];
  onChangeReferenciasDocs: (v: OficioReferenciaDoc[]) => void;
  readOnly: boolean;
  esEntornoLaboratorio?: boolean;
}

export const PanelCamposOficio: React.FC<PanelCamposOficioProps> = ({
  tipoDestinatario,
  onChangeTipoDestinatario,
  destinatarioEntidad,
  onChangeDestinatarioEntidad,
  destinatarioDireccion,
  onChangeDestinatarioDireccion,
  fechaDocumento,
  onChangeFechaDocumento,
  anexos,
  onChangeAnexos,
  referenciasDocs,
  onChangeReferenciasDocs,
  readOnly,
  esEntornoLaboratorio = esModoLaboratorio(),
}) => {
  return (
    <div
      data-testid="panel-campos-oficio"
      className="rounded-lg border border-slate-300 bg-slate-50 p-4 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
          Datos del Oficio
        </h3>
        <span className="px-2 py-0.5 rounded bg-slate-200/70 text-slate-700 text-[10px] font-medium">
          {esEntornoLaboratorio ? 'SIN VALIDEZ OFICIAL — LABORATORIO' : 'Borrador institucional'}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
            Naturaleza del Destinatario
          </label>
          <div className="flex rounded-lg border border-slate-300 bg-white p-0.5 gap-1">
            <button
              type="button"
              disabled={readOnly}
              onClick={() => onChangeTipoDestinatario('EXTERNO')}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition ${
                tipoDestinatario === 'EXTERNO'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              } disabled:opacity-60`}
            >
              Externo (Entidad / Institución)
            </button>
            <button
              type="button"
              disabled={readOnly}
              onClick={() => onChangeTipoDestinatario('INTERNO')}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition ${
                tipoDestinatario === 'INTERNO'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              } disabled:opacity-60`}
            >
              Interno (Unidad IESTP)
            </button>
          </div>
        </div>

        <div>
          <label
            htmlFor="oficio-fecha-doc"
            className="block text-[11px] font-semibold text-slate-700 mb-1"
          >
            Fecha del Oficio
          </label>
          <input
            id="oficio-fecha-doc"
            type="date"
            value={fechaDocumento}
            onChange={(e) => onChangeFechaDocumento(e.target.value)}
            disabled={readOnly}
            className="w-full text-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-100"
          />
        </div>
      </div>

      {tipoDestinatario === 'EXTERNO' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="oficio-entidad-destino"
              className="block text-[11px] font-semibold text-slate-700 mb-1"
            >
              Entidad / Institución Destinataria <span className="text-red-500">*</span>
            </label>
            <input
              id="oficio-entidad-destino"
              type="text"
              maxLength={250}
              value={destinatarioEntidad}
              onChange={(e) => onChangeDestinatarioEntidad(e.target.value)}
              disabled={readOnly}
              placeholder="Ej. Dirección Regional de Educación de Ucayali (DREU)"
              className="w-full text-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-100"
            />
          </div>
          <div>
            <label
              htmlFor="oficio-direccion-destino"
              className="block text-[11px] font-semibold text-slate-700 mb-1"
            >
              Dirección / Ubicación Destinataria (Opcional)
            </label>
            <input
              id="oficio-direccion-destino"
              type="text"
              maxLength={250}
              value={destinatarioDireccion}
              onChange={(e) => onChangeDestinatarioDireccion(e.target.value)}
              disabled={readOnly}
              placeholder="Ej. Jr. Progreso N.º 450, Pucallpa"
              className="w-full text-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-100"
            />
          </div>
        </div>
      )}

      {/* Anexos */}
      <div className="space-y-2 pt-2 border-t border-slate-200">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-slate-700">
            Anexos del Oficio ({anexos.length})
          </span>
          {!readOnly && (
            <button
              type="button"
              onClick={() => onChangeAnexos([...anexos, { descripcion: '', referencia: '' }])}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
            >
              <Plus className="w-3 h-3" />
              Agregar anexo
            </button>
          )}
        </div>
        {anexos.map((anexo, idx) => (
          <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
            <input
              type="text"
              value={anexo.descripcion}
              disabled={readOnly}
              placeholder={`Descripción del anexo ${idx + 1}`}
              onChange={(e) => {
                const copia = [...anexos];
                copia[idx] = { ...copia[idx], descripcion: e.target.value };
                onChangeAnexos(copia);
              }}
              className="sm:col-span-7 text-xs rounded border border-slate-300 bg-white px-2.5 py-1.5 disabled:bg-slate-100"
            />
            <input
              type="text"
              value={anexo.referencia ?? ''}
              disabled={readOnly}
              placeholder="Folios / Ref. opcional"
              onChange={(e) => {
                const copia = [...anexos];
                copia[idx] = { ...copia[idx], referencia: e.target.value };
                onChangeAnexos(copia);
              }}
              className="sm:col-span-4 text-xs rounded border border-slate-300 bg-white px-2.5 py-1.5 disabled:bg-slate-100"
            />
            {!readOnly && (
              <button
                type="button"
                onClick={() => onChangeAnexos(anexos.filter((_, i) => i !== idx))}
                aria-label={`Eliminar anexo ${idx + 1}`}
                className="sm:col-span-1 inline-flex justify-center p-1.5 text-red-600 hover:bg-red-50 rounded"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ))}
      </div>

      {/* Referencias documentales asociadas */}
      <div className="space-y-2 pt-2 border-t border-slate-200">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-slate-700">
            Referencias Documentales Asociadas ({referenciasDocs.length})
          </span>
          {!readOnly && (
            <button
              type="button"
              onClick={() =>
                onChangeReferenciasDocs([...referenciasDocs, { tipo: 'MEMORANDO', numero: '', descripcion: '' }])
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
            >
              <Plus className="w-3 h-3" />
              Asociar referencia
            </button>
          )}
        </div>
        {referenciasDocs.map((rf, idx) => (
          <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
            <input
              type="text"
              value={rf.tipo ?? ''}
              disabled={readOnly}
              placeholder="Tipo (ej. OFICIO / INF)"
              onChange={(e) => {
                const copia = [...referenciasDocs];
                copia[idx] = { ...copia[idx], tipo: e.target.value };
                onChangeReferenciasDocs(copia);
              }}
              className="sm:col-span-3 text-xs rounded border border-slate-300 bg-white px-2.5 py-1.5 disabled:bg-slate-100"
            />
            <input
              type="text"
              value={rf.numero}
              disabled={readOnly}
              placeholder="Número o código de documento"
              onChange={(e) => {
                const copia = [...referenciasDocs];
                copia[idx] = { ...copia[idx], numero: e.target.value };
                onChangeReferenciasDocs(copia);
              }}
              className="sm:col-span-4 text-xs rounded border border-slate-300 bg-white px-2.5 py-1.5 disabled:bg-slate-100"
            />
            <input
              type="text"
              value={rf.descripcion ?? ''}
              disabled={readOnly}
              placeholder="Detalle opcional"
              onChange={(e) => {
                const copia = [...referenciasDocs];
                copia[idx] = { ...copia[idx], descripcion: e.target.value };
                onChangeReferenciasDocs(copia);
              }}
              className="sm:col-span-4 text-xs rounded border border-slate-300 bg-white px-2.5 py-1.5 disabled:bg-slate-100"
            />
            {!readOnly && (
              <button
                type="button"
                onClick={() => onChangeReferenciasDocs(referenciasDocs.filter((_, i) => i !== idx))}
                aria-label={`Eliminar referencia ${idx + 1}`}
                className="sm:col-span-1 inline-flex justify-center p-1.5 text-red-600 hover:bg-red-50 rounded"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

export interface PanelFlujoOficioProps {
  documentoId: string;
  areaEmisoraId: string;
  estadoActual: EstadoDocumentoInterno;
  numeroDocumento?: string | null;
  sha256Preliminar?: string | null;
  onMensajeExito: (msg: string) => void;
  onError: (msg: string) => void;
}

export const PanelFlujoOficio: React.FC<PanelFlujoOficioProps> = ({
  documentoId,
  areaEmisoraId,
  estadoActual,
  numeroDocumento,
  sha256Preliminar,
  onMensajeExito,
  onError,
}) => {
  const { data: capsData } = useCapacidadesOficio(areaEmisoraId, Boolean(areaEmisoraId));
  const { data: histData } = useHistorialOficio(documentoId, Boolean(documentoId));
  const acciones = useAccionesOficio(documentoId);

  const [obsRevision, setObsRevision] = useState('');
  const [estadoRemision, setEstadoRemision] = useState<'PREPARADA_EXTERNA' | 'PREPARADA_INTERNA'>(
    'PREPARADA_EXTERNA',
  );
  const [canalRemision, setCanalRemision] = useState('MESA_PARTES_EXTERNA');
  const [obsRemision, setObsRemision] = useState('');
  const [descargandoPdf, setDescargandoPdf] = useState(false);

  const caps: CapacidadesOficioActor | undefined = histData?.capacidades_oficio ?? capsData;
  const detalle: OficioDetalle | null = histData?.detalle ?? null;
  const historial: OficioHistorialItem[] = histData?.historial ?? [];

  const manejarDescargarPdf = async () => {
    setDescargandoPdf(true);
    try {
      const { blob, sha256 } = await motorDocumentalService.descargarPdfProvisional(documentoId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(numeroDocumento || `OFICIO-${documentoId.slice(0, 8)}`).replace(/[^a-zA-Z0-9._-]+/g, '_')}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onMensajeExito(
        `PDF provisional OFICIO_A4_V1 descargado correctamente${sha256 ? ` (SHA-256: ${sha256.slice(0, 16)}...)` : ''}.`,
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'No fue posible descargar el PDF provisional.');
    } finally {
      setDescargandoPdf(false);
    }
  };

  const limpiarEtiquetaFormato = (estadoRem: string | null | undefined) => {
    if (estadoRem === 'PREPARADA_EXTERNA') return 'Preparada (Externa)';
    if (estadoRem === 'PREPARADA_INTERNA') return 'Preparada (Interna)';
    return 'Sin preparar';
  };

  return (
    <div
      data-testid="panel-flujo-oficio"
      className="mx-6 mt-5 p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3.5 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-bold text-slate-900">
            Gestión del Oficio
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {estadoActual === 'EMITIDO'
              ? 'Documento emitido.'
              : estadoActual === 'PENDIENTE_FIRMA'
                ? 'Numerado y listo para emisión.'
                : estadoActual === 'PENDIENTE_REVISION'
                  ? 'En revisión antes de emitir.'
                  : 'Borrador en preparación.'}
          </p>
        </div>

        <button
          type="button"
          onClick={manejarDescargarPdf}
          disabled={descargandoPdf}
          data-testid="btn-descargar-pdf-oficio"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 font-semibold text-xs transition"
        >
          <Download className="w-3.5 h-3.5" />
          {descargandoPdf ? 'Descargando...' : 'Descargar PDF'}
        </button>
      </div>

      {/* Acciones por estado */}
      <div className="flex flex-wrap items-center gap-2">
        {estadoActual === 'BORRADOR' && (
          <button
            type="button"
            disabled={!caps?.puede_enviar_revision || acciones.enviarRevision.isPending}
            onClick={async () => {
              try {
                await acciones.enviarRevision.mutateAsync(undefined);
                onMensajeExito('Oficio enviado a revisión.');
              } catch (err) {
                onError(err instanceof Error ? err.message : 'Error al enviar a revisión.');
              }
            }}
            data-testid="btn-oficio-enviar-revision"
            className="px-3.5 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 disabled:bg-slate-300 disabled:text-slate-500 text-white font-semibold transition"
          >
            {acciones.enviarRevision.isPending ? 'Enviando...' : 'Enviar a Revisión'}
          </button>
        )}

        {estadoActual === 'PENDIENTE_REVISION' && (
          <div className="w-full flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={obsRevision}
              onChange={(e) => setObsRevision(e.target.value)}
              placeholder="Indicación si se devuelve a borrador (mín. 5 car.)..."
              className="flex-1 text-xs rounded-lg border border-slate-300 bg-white px-3 py-1.5"
            />
            <button
              type="button"
              disabled={acciones.devolverBorrador.isPending || obsRevision.trim().length < 5}
              onClick={async () => {
                try {
                  await acciones.devolverBorrador.mutateAsync(obsRevision.trim());
                  setObsRevision('');
                  onMensajeExito('Oficio devuelto a borrador.');
                } catch (err) {
                  onError(err instanceof Error ? err.message : 'Error al devolver a borrador.');
                }
              }}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-50 font-semibold text-slate-700"
            >
              Devolver a Borrador
            </button>
          </div>
        )}

        {(estadoActual === 'BORRADOR' || estadoActual === 'PENDIENTE_REVISION') && (
          <button
            type="button"
            disabled={!caps?.puede_preparar_firma_lab || acciones.prepararFirmaLab.isPending}
            onClick={async () => {
              try {
                const res = await acciones.prepararFirmaLab.mutateAsync({
                  sha256_esperado: sha256Preliminar,
                  idempotencyKey: crypto.randomUUID(),
                });
                onMensajeExito(res.mensaje);
              } catch (err) {
                onError(err instanceof Error ? err.message : 'No autorizado para preparar oficio.');
              }
            }}
            data-testid="btn-oficio-preparar-lab"
            className="px-3.5 py-2 rounded-lg bg-indigo-700 hover:bg-indigo-800 disabled:bg-slate-300 disabled:text-slate-500 text-white font-semibold transition"
          >
            {acciones.prepararFirmaLab.isPending ? 'Numerando...' : 'Preparar y Numerar'}
          </button>
        )}

        {(estadoActual === 'PENDIENTE_REVISION' || estadoActual === 'PENDIENTE_FIRMA') && (
          <button
            type="button"
            disabled={!caps?.puede_emitir_sintetico_lab || acciones.emitirLab.isPending}
            onClick={async () => {
              try {
                const res = await acciones.emitirLab.mutateAsync({
                  sha256_esperado: sha256Preliminar,
                  idempotencyKey: crypto.randomUUID(),
                });
                onMensajeExito(res.mensaje);
              } catch (err) {
                onError(err instanceof Error ? err.message : 'No fue posible emitir el oficio.');
              }
            }}
            data-testid="btn-oficio-emitir-lab"
            className="px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:text-slate-500 text-white font-semibold transition"
          >
            {acciones.emitirLab.isPending ? 'Emitiendo...' : 'Emitir Oficio'}
          </button>
        )}
      </div>

      {caps && !caps.puede_emitir_sintetico_lab && caps.motivo_bloqueo_emision_lab && (
        <div className="p-2.5 rounded border border-slate-200 bg-white text-[11px] text-slate-600 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-slate-500 shrink-0" />
          <span>{caps.motivo_bloqueo_emision_lab}</span>
        </div>
      )}

      {/* Preparación de remisión */}
      {(estadoActual === 'PENDIENTE_FIRMA' || estadoActual === 'EMITIDO') && (
        <div className="p-3 rounded-lg border border-slate-200 bg-white space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-slate-800 flex items-center gap-1.5">
              <Send className="w-3.5 h-3.5 text-slate-500" />
              Envío y Remisión
            </span>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-700">
              {limpiarEtiquetaFormato(detalle?.estado_remision)}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <select
              value={estadoRemision}
              onChange={(e) => setEstadoRemision(e.target.value as 'PREPARADA_EXTERNA' | 'PREPARADA_INTERNA')}
              className="text-xs rounded border border-slate-300 px-2.5 py-1.5 bg-white"
            >
              <option value="PREPARADA_EXTERNA">Remisión externa</option>
              <option value="PREPARADA_INTERNA">Remisión interna</option>
            </select>
            <select
              value={canalRemision}
              onChange={(e) => setCanalRemision(e.target.value)}
              className="text-xs rounded border border-slate-300 px-2.5 py-1.5 bg-white"
            >
              <option value="MESA_PARTES_EXTERNA">Mesa de Partes Externa</option>
              <option value="CASILLA_INTERNA">Casilla Interna SIGD</option>
              <option value="CORREO_INSTITUCIONAL_PENDIENTE">Correo Institucional</option>
              <option value="COURIER_FISICO">Courier / Despacho Físico</option>
            </select>
            <input
              type="text"
              value={obsRemision}
              onChange={(e) => setObsRemision(e.target.value)}
              placeholder="Nota opcional..."
              className="text-xs rounded border border-slate-300 px-2.5 py-1.5 bg-white"
            />
          </div>
          <button
            type="button"
            disabled={acciones.prepararRemision.isPending}
            onClick={async () => {
              try {
                const res = await acciones.prepararRemision.mutateAsync({
                  estado_remision: estadoRemision,
                  canal_remision_previsto: canalRemision,
                  observacion_remision: obsRemision.trim() || null,
                });
                onMensajeExito(res.mensaje);
              } catch (err) {
                onError(err instanceof Error ? err.message : 'Error al registrar preparación de remisión.');
              }
            }}
            data-testid="btn-oficio-preparar-remision"
            className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-900 text-white font-semibold text-[11px]"
          >
            {acciones.prepararRemision.isPending ? 'Registrando...' : 'Guardar Preparación de Remisión'}
          </button>
        </div>
      )}

      {/* Detalles técnicos y trazabilidad en acordeón colapsable */}
      <details className="rounded-lg border border-slate-200 bg-white">
        <summary className="px-3 py-2 cursor-pointer text-[11px] font-semibold text-slate-600 hover:text-slate-900 flex items-center justify-between">
          <span>Detalles técnicos y trazabilidad ({historial.length})</span>
          <span className="font-mono text-[10px] text-slate-400">
            {detalle?.codigo_trazabilidad ?? `OFI-TRZ-${documentoId.slice(0, 8).toUpperCase()}`}
          </span>
        </summary>
        <div className="px-3 pb-3 pt-1 border-t border-slate-100 space-y-2.5 text-[11px] text-slate-600">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              Trazabilidad:{' '}
              <code className="font-mono text-slate-800">
                {detalle?.codigo_trazabilidad ?? `OFI-TRZ-${documentoId.slice(0, 8).toUpperCase()}`}
              </code>
            </span>
            <span>Versión: <strong>v{detalle?.version_documental ?? 1}</strong></span>
            <span>
              {esModoLaboratorio() || caps?.es_entorno_laboratorio
                ? 'Documento emitido en modo laboratorio (pendiente firma oficial RENIEC)'
                : 'Documento en flujo institucional (pendiente firma digital)'}
            </span>
          </div>

          {caps?.motivo_bloqueo_oficial && (
            <p className="flex items-start gap-1.5 text-amber-800 bg-amber-50/70 border border-amber-200 rounded p-2">
              <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{caps.motivo_bloqueo_oficial}</span>
            </p>
          )}

          {historial.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center gap-1.5 font-semibold text-slate-700">
                <History className="w-3.5 h-3.5 text-slate-500" />
                <span>Historial de actuaciones</span>
              </div>
              <ul className="space-y-1.5 max-h-40 overflow-y-auto divide-y divide-slate-100">
                {historial.map((h) => (
                  <li key={h.historial_id} className="pt-1.5 first:pt-0 flex flex-wrap justify-between gap-2">
                    <div>
                      <span className="font-mono font-semibold text-slate-800">v{h.version_documental} · {h.tipo_evento}</span>
                      <span className="text-slate-500">
                        {' '}({h.estado_anterior ? `${h.estado_anterior} -> ` : ''}{h.estado_posterior})
                      </span>
                      {h.detalle && <p className="text-slate-500">{h.detalle}</p>}
                    </div>
                    <div className="text-right text-[10px] text-slate-400">
                      <div>{h.actor_nombre ?? 'Sistema'}</div>
                      <div>{new Date(h.creado_en).toLocaleString('es-PE')}</div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </details>
    </div>
  );
};
