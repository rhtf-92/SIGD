import { useState, useEffect, useCallback } from 'react';
import { esModoLaboratorio } from '../../config/env';
import {
  requerimientosInternosService,
  type ItemRequerimientoInputDto,
  type NotificacionInternaRequerimientoDto,
  type PrioridadRequerimiento,
  type RequerimientoInternoDetalleDto,
} from '../../services/requerimientosInternos.service';

const BADGE_ESTADO: Record<string, string> = {
  BORRADOR: 'bg-amber-50 text-amber-800 border-amber-200',
  EMITIDO: 'bg-sky-50 text-sky-800 border-sky-200',
  PENDIENTE_REVISION: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  OBSERVADO: 'bg-orange-50 text-orange-800 border-orange-200',
  APROBADO: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  RECHAZADO: 'bg-rose-50 text-rose-800 border-rose-200',
  ENTREGADO: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  CERRADO: 'bg-emerald-50 text-emerald-800 border-emerald-200',
};

const ITEM_VACIO: ItemRequerimientoInputDto = {
  tipoItem: 'BIEN',
  nombreBienServicio: '',
  descripcion: '',
  cantidad: 1,
  unidadMedida: 'Unidad',
  observacion: '',
};

export default function RequerimientosInternosPage() {
  const [modo, setModo] = useState<'TODOS' | 'ENVIADOS' | 'RECIBIDOS'>('TODOS');
  const [filtroEstado, setFiltroEstado] = useState<string>('TODOS');
  const [requerimientos, setRequerimientos] = useState<RequerimientoInternoDetalleDto[]>([]);
  const [seleccionado, setSeleccionado] = useState<RequerimientoInternoDetalleDto | null>(null);
  const [notificaciones, setNotificaciones] = useState<NotificacionInternaRequerimientoDto[]>([]);
  const [verCasillero, setVerCasillero] = useState(false);

  const [cargando, setCargando] = useState(true);
  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<string | null>(null);

  // Editor Borrador (nuevo o edición)
  const [mostrarForm, setMostrarForm] = useState(false);
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [asuntoInput, setAsuntoInput] = useState('');
  const [justificacionInput, setJustificacionInput] = useState('');
  const [prioridadInput, setPrioridadInput] = useState<PrioridadRequerimiento>('NORMAL');
  const [observacionesInput, setObservacionesInput] = useState('');
  const [itemsInput, setItemsInput] = useState<ItemRequerimientoInputDto[]>([{ ...ITEM_VACIO }]);

  // Observación / Respuesta
  const [motivoObs, setMotivoObs] = useState('');
  const [respuestaObs, setRespuestaObs] = useState('');

  const cargar = useCallback(
    async (mantenerId?: string) => {
      setCargando(true);
      setError(null);
      try {
        const [bandejaRes, notifs] = await Promise.all([
          requerimientosInternosService.listarBandeja({ modo, estado: filtroEstado }),
          requerimientosInternosService.listarNotificaciones().catch(() => []),
        ]);
        setRequerimientos(bandejaRes.requerimientos);
        setNotificaciones(notifs);
        const target = mantenerId ?? seleccionado?.requerimientoId;
        const match = target
          ? bandejaRes.requerimientos.find((r) => r.requerimientoId === target) ??
            bandejaRes.requerimientos[0] ??
            null
          : bandejaRes.requerimientos[0] ?? null;
        setSeleccionado(match);
      } catch (err: any) {
        setError(
          err?.response?.data?.detail ||
            err?.response?.data?.message ||
            'No se pudo cargar la bandeja de requerimientos internos.',
        );
      } finally {
        setCargando(false);
      }
    },
    [filtroEstado, modo, seleccionado?.requerimientoId],
  );

  useEffect(() => {
    void cargar();
  }, [filtroEstado, modo]); // eslint-disable-line react-hooks/exhaustive-deps

  const abrirNuevoBorrador = () => {
    setEditandoId(null);
    setAsuntoInput('');
    setJustificacionInput('');
    setPrioridadInput('NORMAL');
    setObservacionesInput('');
    setItemsInput([{ ...ITEM_VACIO }]);
    setMostrarForm(true);
    setError(null);
    setMensaje(null);
  };

  const abrirEdicionBorrador = (req: RequerimientoInternoDetalleDto) => {
    setEditandoId(req.requerimientoId);
    setAsuntoInput(req.asunto);
    setJustificacionInput(req.justificacion);
    setPrioridadInput(req.prioridad);
    setObservacionesInput(req.observaciones ?? '');
    setItemsInput(
      req.items.map((it) => ({
        tipoItem: it.tipoItem,
        nombreBienServicio: it.nombreBienServicio,
        descripcion: it.descripcion,
        cantidad: it.cantidad,
        unidadMedida: it.unidadMedida,
        observacion: it.observacion ?? '',
      })),
    );
    setMostrarForm(true);
    setError(null);
    setMensaje(null);
  };

  const handleGuardarBorrador = async (e: React.FormEvent) => {
    e.preventDefault();
    setProcesando(true);
    setError(null);
    setMensaje(null);
    try {
      let guardado: RequerimientoInternoDetalleDto;
      if (editandoId && seleccionado) {
        guardado = await requerimientosInternosService.actualizarBorrador(editandoId, {
          asunto: asuntoInput,
          justificacion: justificacionInput,
          prioridad: prioridadInput,
          observaciones: observacionesInput || null,
          items: itemsInput,
          versionEsperada: seleccionado.versionConcurrencia,
        });
        setMensaje(`Borrador ${guardado.codigoBorrador} actualizado sin asignar correlativo oficial.`);
      } else {
        guardado = await requerimientosInternosService.crearBorrador({
          asunto: asuntoInput,
          justificacion: justificacionInput,
          prioridad: prioridadInput,
          observaciones: observacionesInput || null,
          items: itemsInput,
        });
        setMensaje(`Borrador ${guardado.codigoBorrador} registrado.`);
      }
      setMostrarForm(false);
      await cargar(guardado.requerimientoId);
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.response?.data?.message || 'Error al guardar borrador.');
    } finally {
      setProcesando(false);
    }
  };

  const handleEmitir = async () => {
    if (!seleccionado) return;
    setProcesando(true);
    setError(null);
    setMensaje(null);
    try {
      const emitido = await requerimientosInternosService.emitir(
        seleccionado.requerimientoId,
        seleccionado.versionConcurrencia,
      );
      setMensaje(`Requerimiento emitido con documento ${emitido.numeroDocumento}.`);
      await cargar(emitido.requerimientoId);
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.response?.data?.message || 'Error al emitir requerimiento.');
    } finally {
      setProcesando(false);
    }
  };

  const handleAtenderDirecto = async () => {
    if (!seleccionado) return;
    setProcesando(true);
    setError(null);
    setMensaje(null);
    try {
      const cerrado = await requerimientosInternosService.atenderFirmarYArchivar(
        seleccionado.requerimientoId,
      );
      setMensaje(
        `Requerimiento ${cerrado.numeroDocumento ?? cerrado.codigoBorrador} firmado, atendido y archivado automáticamente (${cerrado.archivoAutomatico?.codigoArchivo ?? 'ARCHIVADO'}).`,
      );
      await cargar(cerrado.requerimientoId);
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.response?.data?.message || 'Error en atención directa de Abastecimiento.');
    } finally {
      setProcesando(false);
    }
  };

  const handleObservar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!seleccionado) return;
    setProcesando(true);
    setError(null);
    setMensaje(null);
    try {
      const obs = await requerimientosInternosService.observar(seleccionado.requerimientoId, {
        motivoObservacion: motivoObs,
        versionEsperada: seleccionado.versionConcurrencia,
      });
      setMotivoObs('');
      setMensaje(`Observación registrada (${obs.estado}).`);
      await cargar(obs.requerimientoId);
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.response?.data?.message || 'Error al observar.');
    } finally {
      setProcesando(false);
    }
  };

  const handleResponderObs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!seleccionado) return;
    setProcesando(true);
    setError(null);
    setMensaje(null);
    try {
      const resp = await requerimientosInternosService.responderObservacion(
        seleccionado.requerimientoId,
        { respuestaTexto: respuestaObs, versionEsperada: seleccionado.versionConcurrencia },
      );
      setRespuestaObs('');
      setMensaje(`Observación respondida (${resp.estado}).`);
      await cargar(resp.requerimientoId);
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.response?.data?.message || 'Error al responder.');
    } finally {
      setProcesando(false);
    }
  };

  const handleVerPdf = async () => {
    if (!seleccionado) return;
    try {
      const blob = await requerimientosInternosService.descargarPdfBlob(seleccionado.requerimientoId);
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err: any) {
      setError(err?.response?.data?.detail || 'No se pudo generar o descargar el PDF A4.');
    }
  };

  const noLeidas = notificaciones.filter((n) => n.estado !== 'LEIDO').length;

  return (
    <div className="min-h-screen bg-slate-50">
      <main className="mx-auto max-w-7xl px-4 sm:px-6 py-6 space-y-5">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs flex flex-wrap items-center justify-between gap-4">
          <div>
            <span className="inline-block rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-[11px] font-bold text-amber-900 uppercase">
              {esModoLaboratorio() ? 'DocuCore · Entorno de Laboratorio' : 'DocuCore · Gestión Interna'}
            </span>
            <h1 className="mt-1 text-xl font-bold text-slate-900">
              Requerimientos Internos de Bienes y Servicios
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Circuito interno institucional entre unidades orgánicas (sin mezcla con trámites TUPA ni expedientes CUT).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setVerCasillero((v) => !v)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Casillero Interno ({noLeidas})
            </button>
            <button
              type="button"
              onClick={abrirNuevoBorrador}
              className="rounded-lg bg-[#0B2E59] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#14437E] cursor-pointer"
            >
              + Nuevo Requerimiento
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
            {error}
          </div>
        )}
        {mensaje && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">
            {mensaje}
          </div>
        )}

        {verCasillero && (
          <section className="rounded-2xl border border-indigo-200 bg-white p-5 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">
                Casillero Interno — Avisos de Requerimientos Internos
              </h2>
              <button
                type="button"
                onClick={() => setVerCasillero(false)}
                className="text-xs text-slate-500 hover:text-slate-700 cursor-pointer"
              >
                Cerrar
              </button>
            </div>
            {notificaciones.length === 0 ? (
              <p className="text-xs text-slate-500">Sin avisos registrados en su casillero interno.</p>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {notificaciones.map((n) => (
                  <div
                    key={n.id}
                    className={`rounded-xl border p-3 text-xs flex items-start justify-between gap-3 ${
                      n.estado === 'LEIDO'
                        ? 'border-slate-200 bg-slate-50'
                        : 'border-indigo-200 bg-indigo-50/40'
                    }`}
                  >
                    <div>
                      <div className="font-bold text-slate-900">{n.asunto}</div>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        {String((n.cuerpo as any)?.mensaje ?? n.tipoActo)}
                      </div>
                      <div className="text-[10px] text-slate-400 mt-1">
                        {n.numeroDocumento ?? ''} · {new Date(n.fechaDeposito).toLocaleString('es-PE')}
                      </div>
                    </div>
                    {n.estado !== 'LEIDO' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await requerimientosInternosService.marcarNotificacionLeida(n.id);
                          await cargar();
                        }}
                        className="shrink-0 rounded border border-indigo-300 bg-white px-2 py-1 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-50 cursor-pointer"
                      >
                        Marcar leída
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {mostrarForm && (
          <form
            onSubmit={(e) => void handleGuardarBorrador(e)}
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">
                {editandoId ? 'Editar Borrador de Requerimiento' : 'Nuevo Borrador de Requerimiento Interno'}
              </h2>
              <button
                type="button"
                onClick={() => setMostrarForm(false)}
                className="text-xs text-slate-500 hover:text-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Asunto *</label>
                <input
                  type="text"
                  required
                  value={asuntoInput}
                  onChange={(e) => setAsuntoInput(e.target.value)}
                  placeholder="Ej. Requerimiento de 2 bidones de agua para COORD_DSI"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Prioridad</label>
                <select
                  value={prioridadInput}
                  onChange={(e) => setPrioridadInput(e.target.value as PrioridadRequerimiento)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                >
                  <option value="BAJA">BAJA</option>
                  <option value="NORMAL">NORMAL</option>
                  <option value="ALTA">ALTA</option>
                  <option value="URGENTE">URGENTE</option>
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">
                  Bienes / Servicios Estructurados
                </span>
                <button
                  type="button"
                  onClick={() => setItemsInput((prev) => [...prev, { ...ITEM_VACIO }])}
                  className="rounded border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  + Agregar ítem
                </button>
              </div>
              {itemsInput.map((it, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
                >
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] font-semibold text-slate-500">Tipo</label>
                    <select
                      value={it.tipoItem}
                      onChange={(e) =>
                        setItemsInput((prev) =>
                          prev.map((p, i) =>
                            i === idx ? { ...p, tipoItem: e.target.value as 'BIEN' | 'SERVICIO' } : p,
                          ),
                        )
                      }
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                    >
                      <option value="BIEN">BIEN</option>
                      <option value="SERVICIO">SERVICIO</option>
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[10px] font-semibold text-slate-500">Bien / Servicio *</label>
                    <input
                      type="text"
                      required
                      value={it.nombreBienServicio}
                      onChange={(e) =>
                        setItemsInput((prev) =>
                          prev.map((p, i) => (i === idx ? { ...p, nombreBienServicio: e.target.value } : p)),
                        )
                      }
                      placeholder="Bidón de agua de mesa"
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <label className="block text-[10px] font-semibold text-slate-500">Descripción *</label>
                    <input
                      type="text"
                      required
                      value={it.descripcion}
                      onChange={(e) =>
                        setItemsInput((prev) =>
                          prev.map((p, i) => (i === idx ? { ...p, descripcion: e.target.value } : p)),
                        )
                      }
                      placeholder="Bidón x 20L para actividades académicas"
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                    />
                  </div>
                  <div className="sm:col-span-1">
                    <label className="block text-[10px] font-semibold text-slate-500">Cant. *</label>
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      required
                      value={it.cantidad}
                      onChange={(e) =>
                        setItemsInput((prev) =>
                          prev.map((p, i) => (i === idx ? { ...p, cantidad: Number(e.target.value) } : p)),
                        )
                      }
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                    />
                  </div>
                  <div className="sm:col-span-2 flex items-end gap-1">
                    <div className="flex-1">
                      <label className="block text-[10px] font-semibold text-slate-500">Unidad *</label>
                      <input
                        type="text"
                        required
                        value={it.unidadMedida}
                        onChange={(e) =>
                          setItemsInput((prev) =>
                            prev.map((p, i) => (i === idx ? { ...p, unidadMedida: e.target.value } : p)),
                          )
                        }
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                      />
                    </div>
                    {itemsInput.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setItemsInput((prev) => prev.filter((_, i) => i !== idx))}
                        className="rounded border border-rose-200 bg-white px-2 py-1.5 text-rose-700 hover:bg-rose-50 cursor-pointer"
                      >
                        ×
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Justificación *</label>
                <textarea
                  required
                  rows={2}
                  value={justificacionInput}
                  onChange={(e) => setJustificacionInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Observaciones</label>
                <textarea
                  rows={2}
                  value={observacionesInput}
                  onChange={(e) => setObservacionesInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="submit"
                disabled={procesando}
                className="rounded-lg bg-[#0B2E59] px-4 py-2 text-xs font-semibold text-white hover:bg-[#14437E] disabled:opacity-50 cursor-pointer"
              >
                {editandoId ? 'Guardar Cambios del Borrador' : 'Guardar Borrador (Sin Correlativo)'}
              </button>
            </div>
          </form>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 text-xs">
            {(['TODOS', 'ENVIADOS', 'RECIBIDOS'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setModo(tab)}
                className={`rounded-lg px-3 py-1.5 font-semibold cursor-pointer ${
                  modo === tab ? 'bg-[#0B2E59] text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
          <select
            value={filtroEstado}
            onChange={(e) => setFiltroEstado(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
          >
            <option value="TODOS">Todos los estados</option>
            <option value="BORRADOR">BORRADOR</option>
            <option value="PENDIENTE_REVISION">PENDIENTE_REVISION</option>
            <option value="OBSERVADO">OBSERVADO</option>
            <option value="APROBADO">APROBADO</option>
            <option value="CERRADO">CERRADO / ARCHIVADO</option>
            <option value="RECHAZADO">RECHAZADO</option>
          </select>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Lista */}
          <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-2">
            {cargando ? (
              <p className="text-xs text-slate-500">Cargando requerimientos...</p>
            ) : requerimientos.length === 0 ? (
              <p className="text-xs text-slate-500">
                No existen requerimientos internos visibles para su unidad en esta vista.
              </p>
            ) : (
              requerimientos.map((r) => (
                <button
                  key={r.requerimientoId}
                  type="button"
                  onClick={() => setSeleccionado(r)}
                  className={`w-full text-left rounded-xl border p-3 transition cursor-pointer ${
                    seleccionado?.requerimientoId === r.requerimientoId
                      ? 'border-slate-900 bg-slate-100'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold text-slate-900">
                      {r.numeroDocumento ?? r.codigoBorrador}
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                        BADGE_ESTADO[r.estado] ?? 'bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      {r.estado}
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-slate-900 mt-1 line-clamp-1">{r.asunto}</p>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {r.areaSolicitanteCodigo} · {r.items.length} ítem(s) · {r.prioridad}
                  </div>
                </button>
              ))
            )}
          </div>

          {/* Detalle */}
          <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            {!seleccionado ? (
              <p className="text-xs text-slate-500">Seleccione un requerimiento para revisar su detalle.</p>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                  <div>
                    <div className="font-mono text-sm font-black text-slate-900">
                      {seleccionado.numeroDocumento ?? `${seleccionado.codigoBorrador} (Borrador)`}
                    </div>
                    <h2 className="text-base font-bold text-slate-900">{seleccionado.asunto}</h2>
                    <div className="text-xs text-slate-500 mt-0.5">
                      Origen: {seleccionado.areaSolicitanteNombre} ({seleccionado.areaSolicitanteCodigo}) ·
                      Responsable: {seleccionado.responsableSolicitanteNombre}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleVerPdf()}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                  >
                    Ver PDF A4
                  </button>
                </div>

                {/* 4 Etapas del circuito y unidad competente / pendiente */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                    <span className="block text-[10px] font-bold uppercase text-slate-600">
                      1. Revisión Técnica
                    </span>
                    <span className="block font-mono text-[11px] font-bold text-slate-900">
                      {seleccionado.etapaRevisionEstado ??
                        (seleccionado.configCircuito.unidadRevisionAreaId
                          ? 'EN_REVISION_PROVISIONAL_LAB'
                          : 'PENDIENTE_CONFIGURACION_INSTITUCIONAL')}
                    </span>
                    <span className="block text-[11px] text-slate-600 mt-0.5">
                      Unidad:{' '}
                      {seleccionado.configCircuito.unidadRevisionNombre ??
                        seleccionado.configCircuito.unidadRevisionCodigo ??
                        'Pendiente de configuración institucional'}
                    </span>
                  </div>
                  <div
                    className={`rounded-xl border p-2.5 ${
                      seleccionado.configCircuito.autorizacionConfirmadaInstitucional
                        ? 'border-emerald-200 bg-emerald-50/70'
                        : 'border-amber-200 bg-amber-50/70'
                    }`}
                  >
                    <span className="block text-[10px] font-bold uppercase text-amber-800">
                      2. Autorización Institucional
                    </span>
                    <span className="block font-mono text-[11px] font-bold text-amber-950">
                      {seleccionado.etapaAutorizacionEstado}
                    </span>
                    <span className="block text-[11px] text-slate-700 mt-0.5">
                      Autoridad:{' '}
                      {seleccionado.configCircuito.unidadAprobadoraNombre ??
                        seleccionado.configCircuito.unidadAprobadoraCodigo ??
                        'Pendiente de configuración institucional'}
                    </span>
                  </div>
                  <div
                    className={`rounded-xl border p-2.5 ${
                      seleccionado.configCircuito.abastecimientoConfirmadoInstitucional
                        ? 'border-emerald-200 bg-emerald-50/70'
                        : 'border-amber-200 bg-amber-50/70'
                    }`}
                  >
                    <span className="block text-[10px] font-bold uppercase text-amber-800">
                      3. Abastecimiento / Ejecutora
                    </span>
                    <span className="block font-mono text-[11px] font-bold text-amber-950">
                      {seleccionado.etapaAbastecimientoEstado}
                    </span>
                    <span className="block text-[11px] text-slate-700 mt-0.5">
                      Unidad:{' '}
                      {seleccionado.configCircuito.unidadAbastecimientoNombre ??
                        seleccionado.configCircuito.unidadEjecutoraNombre ??
                        seleccionado.configCircuito.unidadAbastecimientoCodigo ??
                        'Pendiente de configuración institucional'}
                    </span>
                  </div>
                  <div
                    className={`rounded-xl border p-2.5 ${
                      seleccionado.configCircuito.entregaConfirmadaInstitucional
                        ? 'border-emerald-200 bg-emerald-50/70'
                        : 'border-amber-200 bg-amber-50/70'
                    }`}
                  >
                    <span className="block text-[10px] font-bold uppercase text-amber-800">
                      4. Entrega y Conformidad
                    </span>
                    <span className="block font-mono text-[11px] font-bold text-amber-950">
                      {seleccionado.etapaEntregaEstado ?? 'PENDIENTE_CONFIGURACION_INSTITUCIONAL'}
                    </span>
                    <span className="block text-[11px] text-slate-700 mt-0.5">
                      Entrega / Conformidad:{' '}
                      {seleccionado.configCircuito.unidadEntregaNombre ??
                        seleccionado.configCircuito.unidadAlmacenNombre ??
                        'Pendiente de configuración institucional'}
                    </span>
                  </div>
                </div>

                {/* Tabla de ítems estructurados con diferenciación de cantidades */}
                <div className="overflow-x-auto">
                  <table className="min-w-full text-xs border border-slate-200 rounded-xl overflow-hidden">
                    <thead className="bg-slate-100 text-slate-700">
                      <tr>
                        <th className="px-2.5 py-2 text-left">Tipo</th>
                        <th className="px-2.5 py-2 text-left">Bien / Servicio</th>
                        <th className="px-2.5 py-2 text-left">Descripción</th>
                        <th className="px-2.5 py-2 text-right">Solicitada</th>
                        <th className="px-2.5 py-2 text-right">Autorizada</th>
                        <th className="px-2.5 py-2 text-right">Disp. Inf.</th>
                        <th className="px-2.5 py-2 text-right">Atendida</th>
                        <th className="px-2.5 py-2 text-right">Saldo Pend.</th>
                        <th className="px-2.5 py-2 text-left">Unidad</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {seleccionado.items.map((it) => (
                        <tr key={it.itemId}>
                          <td className="px-2.5 py-2 font-semibold">{it.tipoItem}</td>
                          <td className="px-2.5 py-2 font-bold text-slate-900">{it.nombreBienServicio}</td>
                          <td className="px-2.5 py-2 text-slate-600">
                            <div>{it.descripcion}</div>
                            {it.motivoAtencionParcial && (
                              <div className="text-[11px] text-amber-800 mt-0.5">
                                Parcial: {it.motivoAtencionParcial}
                              </div>
                            )}
                            {it.motivoRechazo && (
                              <div className="text-[11px] text-rose-700 mt-0.5">
                                Motivo no atención: {it.motivoRechazo}
                              </div>
                            )}
                          </td>
                          <td className="px-2.5 py-2 text-right font-mono font-bold">{it.cantidad}</td>
                          <td className="px-2.5 py-2 text-right font-mono">
                            {it.cantidadAprobada !== null ? it.cantidadAprobada : '—'}
                          </td>
                          <td className="px-2.5 py-2 text-right font-mono">
                            {it.disponibilidadInformada !== null && it.disponibilidadInformada !== undefined
                              ? it.disponibilidadInformada
                              : '—'}
                          </td>
                          <td className="px-2.5 py-2 text-right font-mono">
                            {it.cantidadAtendida !== null ? it.cantidadAtendida : '—'}
                          </td>
                          <td className="px-2.5 py-2 text-right font-mono">
                            {it.saldoPendiente !== null && it.saldoPendiente !== undefined
                              ? it.saldoPendiente
                              : '—'}
                          </td>
                          <td className="px-2.5 py-2">{it.unidadMedida}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs space-y-1">
                  <div className="font-bold text-slate-700">Justificación:</div>
                  <p className="text-slate-800">{seleccionado.justificacion}</p>
                  {seleccionado.observacionRevisionActual && (
                    <div className="pt-2 text-orange-800">
                      <strong>Observación recibida:</strong> {seleccionado.observacionRevisionActual}
                    </div>
                  )}
                  {seleccionado.motivoSolicitudCorreccion && (
                    <div className="pt-1 text-amber-800">
                      <strong>Corrección solicitada:</strong> {seleccionado.motivoSolicitudCorreccion}
                    </div>
                  )}
                  {seleccionado.motivoRechazo && (
                    <div className="pt-1 text-rose-800">
                      <strong>Motivo de rechazo:</strong> {seleccionado.motivoRechazo}
                    </div>
                  )}
                  {seleccionado.respuestaObservacionActual && (
                    <div className="pt-1 text-emerald-800">
                      <strong>Respuesta registrada:</strong> {seleccionado.respuestaObservacionActual}
                    </div>
                  )}
                </div>

                {/* Acciones permitidas según estado y RBAC */}
                <div className="flex flex-wrap gap-2">
                  {seleccionado.capacidades.puedeEditarBorrador && (
                    <button
                      type="button"
                      onClick={() => abrirEdicionBorrador(seleccionado)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                    >
                      Editar Borrador
                    </button>
                  )}
                  {seleccionado.capacidades.puedeEmitir && (
                    <button
                      type="button"
                      disabled={procesando}
                      onClick={() => void handleEmitir()}
                      className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                    >
                      Emitir Requerimiento (Asignar Correlativo)
                    </button>
                  )}
                  {seleccionado.capacidades.puedeAtenderDirecto && (
                    <button
                      type="button"
                      disabled={procesando}
                      onClick={() => void handleAtenderDirecto()}
                      className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                    >
                      Firmar, atender y archivar (Abastecimiento)
                    </button>
                  )}
                </div>

                {seleccionado.archivoAutomatico && (
                  <div className="rounded-xl border border-slate-300 bg-slate-50 p-3 text-xs space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold uppercase tracking-wide text-slate-900">
                        Archivo Automático Institucional
                      </span>
                      <span className="rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] font-bold text-slate-900">
                        {seleccionado.archivoAutomatico.codigoArchivo}
                      </span>
                    </div>
                    <p className="text-slate-700">
                      <strong className="text-slate-900">Serie:</strong> {seleccionado.archivoAutomatico.serieCodigo} — {seleccionado.archivoAutomatico.serieNombre} ·{' '}
                      <strong className="text-slate-900">Ubicación:</strong> {seleccionado.archivoAutomatico.estante} / {seleccionado.archivoAutomatico.balda} / {seleccionado.archivoAutomatico.caja}
                    </p>
                    <p className="text-[11px] text-slate-600">{seleccionado.archivoAutomatico.resumenHistorial}</p>
                  </div>
                )}

                {seleccionado.capacidades.puedeObservar && (
                  <form onSubmit={(e) => void handleObservar(e)} className="rounded-xl border border-orange-200 bg-orange-50/40 p-3 space-y-2 text-xs">
                    <label className="block font-bold text-orange-900">Registrar observación técnica</label>
                    <input
                      type="text"
                      required
                      value={motivoObs}
                      onChange={(e) => setMotivoObs(e.target.value)}
                      placeholder="Detalle de la observación..."
                      className="w-full rounded border border-orange-300 bg-white px-3 py-1.5"
                    />
                    <button
                      type="submit"
                      disabled={procesando}
                      className="rounded bg-orange-700 px-3 py-1.5 font-semibold text-white hover:bg-orange-800 cursor-pointer"
                    >
                      Observar Requerimiento
                    </button>
                  </form>
                )}

                {seleccionado.capacidades.puedeResponderObservacion && (
                  <form onSubmit={(e) => void handleResponderObs(e)} className="rounded-xl border border-blue-200 bg-blue-50/40 p-3 space-y-2 text-xs">
                    <label className="block font-bold text-blue-900">Responder observación</label>
                    <input
                      type="text"
                      required
                      value={respuestaObs}
                      onChange={(e) => setRespuestaObs(e.target.value)}
                      placeholder="Descargo o precisión solicitada..."
                      className="w-full rounded border border-blue-300 bg-white px-3 py-1.5"
                    />
                    <button
                      type="submit"
                      disabled={procesando}
                      className="rounded bg-blue-700 px-3 py-1.5 font-semibold text-white hover:bg-blue-800 cursor-pointer"
                    >
                      Enviar Respuesta
                    </button>
                  </form>
                )}

                {/* Avisos honestos de bloqueo institucional */}
                {seleccionado.capacidades.motivoBloqueoAprobacion && (
                  <p className="text-[11px] text-slate-600 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                    <strong>Autorización / Aprobación bloqueada:</strong>{' '}
                    {seleccionado.capacidades.motivoBloqueoAprobacion}
                  </p>
                )}
                {seleccionado.capacidades.motivoBloqueoAbastecimiento && (
                  <p className="text-[11px] text-slate-600 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                    <strong>Abastecimiento / Entrega bloqueada:</strong>{' '}
                    {seleccionado.capacidades.motivoBloqueoAbastecimiento}
                  </p>
                )}
                {seleccionado.capacidades.motivoBloqueoEntrega && (
                  <p className="text-[11px] text-slate-600 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                    <strong>Entrega institucional bloqueada:</strong>{' '}
                    {seleccionado.capacidades.motivoBloqueoEntrega}
                  </p>
                )}
                {seleccionado.capacidades.motivoBloqueoConformidad && (
                  <p className="text-[11px] text-slate-600 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                    <strong>Conformidad interna bloqueada:</strong>{' '}
                    {seleccionado.capacidades.motivoBloqueoConformidad}
                  </p>
                )}

                {/* Panel informativo de solo lectura: Circuito institucional previsto */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 text-[11px] space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-800 uppercase">
                      Circuito institucional previsto (solo lectura)
                    </span>
                    <span className="font-mono text-slate-600">
                      {seleccionado.configCircuito.codigoCircuito} v{seleccionado.configCircuito.version}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-slate-700">
                    <div>
                      <strong>Unidad solicitante:</strong> {seleccionado.areaSolicitanteCodigo}
                    </div>
                    <div>
                      <strong>Revisión técnica:</strong>{' '}
                      {seleccionado.configCircuito.unidadRevisionCodigo ?? 'Pendiente de configuración institucional'}
                    </div>
                    <div>
                      <strong>Unidad aprobadora:</strong>{' '}
                      {seleccionado.configCircuito.unidadAprobadoraCodigo ?? 'Pendiente de configuración institucional'}
                    </div>
                    <div>
                      <strong>Abastecimiento / Ejecutora:</strong>{' '}
                      {seleccionado.configCircuito.unidadAbastecimientoCodigo ??
                        seleccionado.configCircuito.unidadEjecutoraCodigo ??
                        'Pendiente de configuración institucional'}
                    </div>
                    <div>
                      <strong>Entrega / Almacén:</strong>{' '}
                      {seleccionado.configCircuito.unidadEntregaCodigo ??
                        seleccionado.configCircuito.unidadAlmacenCodigo ??
                        'Pendiente de configuración institucional'}
                    </div>
                    <div>
                      <strong>Conformidad competente:</strong>{' '}
                      {seleccionado.configCircuito.conformidadPerfilCodigo ??
                        seleccionado.configCircuito.conformidadCargoCodigo ??
                        'Pendiente de configuración institucional'}
                    </div>
                  </div>
                  {seleccionado.configCircuito.observacionInstitucional && (
                    <p className="text-slate-600 pt-1">{seleccionado.configCircuito.observacionInstitucional}</p>
                  )}
                </div>

                {seleccionado.entregas && seleccionado.entregas.length > 0 && (
                  <div className="space-y-1.5">
                    <h3 className="text-xs font-bold text-slate-700 uppercase">Entregas y Conformidad</h3>
                    <div className="space-y-1.5 text-[11px]">
                      {seleccionado.entregas.map((ent) => (
                        <div key={ent.entregaId} className="rounded border border-slate-200 bg-white px-2.5 py-2">
                          <div className="font-semibold text-slate-800">
                            Entrega: {ent.responsableEntregaNombre} → Recepción: {ent.responsableRecepcionNombre} ·{' '}
                            <span className="font-mono">{ent.conformidadEstado}</span>
                          </div>
                          <div className="text-slate-600">
                            Estado del bien: {ent.estadoBien} · Ítems entregados: {ent.detalleItems.length}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Historial de trazabilidad */}
                <div className="space-y-1.5">
                  <h3 className="text-xs font-bold text-slate-700 uppercase">Historial de Trazabilidad</h3>
                  <div className="space-y-1.5 max-h-44 overflow-y-auto text-[11px]">
                    {seleccionado.historial.map((h) => (
                      <div key={h.historialId} className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                        <span className="font-bold text-slate-800">{h.tipoEvento}</span> ·{' '}
                        <span className="font-mono text-slate-600">{h.estadoPosterior}</span>
                        {h.actorNombre && <span> · {h.actorNombre}</span>}
                        {h.detalle && <p className="text-slate-600 mt-0.5">{h.detalle}</p>}
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
