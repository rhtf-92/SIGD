import { useState, useEffect, useCallback } from 'react';
import { esModoLaboratorio } from '../../config/env';
import {
  atencionComercialService,
  type SolicitudComercialDetalleDto,
} from '../../services/atencionComercial.service';

const ESTADOS_FILTRO = [
  'TODOS',
  'SOLICITADA',
  'EN_REVISION',
  'DISPONIBILIDAD_CONFIRMADA',
  'PENDIENTE_CONFIRMACION_CIUDADANO',
  'SIN_STOCK',
  'PENDIENTE_PAGO',
  'PAGADA',
  'PENDIENTE_AUTORIZACION_SALIDA',
  'LISTA_PARA_ENTREGA',
  'ENTREGADA',
  'CERRADA',
  'CANCELADA',
] as const;

function badgeClaseEstado(estado: string): string {
  switch (estado) {
    case 'SOLICITADA':
    case 'EN_REVISION':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'DISPONIBILIDAD_CONFIRMADA':
    case 'PENDIENTE_CONFIRMACION_CIUDADANO':
      return 'bg-indigo-50 text-indigo-800 border-indigo-200';
    case 'PENDIENTE_PAGO':
    case 'PENDIENTE_AUTORIZACION_SALIDA':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'PAGADA':
    case 'LISTA_PARA_ENTREGA':
    case 'ENTREGADA':
    case 'CERRADA':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'SIN_STOCK':
    case 'CANCELADA':
      return 'bg-rose-50 text-rose-800 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export default function BandejaComercialPage() {
  const [area, setArea] = useState<{ id: string; codigo: string; nombre: string } | null>(null);
  const [solicitudes, setSolicitudes] = useState<SolicitudComercialDetalleDto[]>([]);
  const [filtroEstado, setFiltroEstado] = useState<string>('TODOS');
  const [seleccionada, setSeleccionada] = useState<SolicitudComercialDetalleDto | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [accionMsg, setAccionMsg] = useState<string | null>(null);
  const [procesando, setProcesando] = useState(false);

  const [dispInput, setDispInput] = useState<string>('0');
  const [ofrecidaInput, setOfrecidaInput] = useState<string>('0');
  const [obsDispInput, setObsDispInput] = useState<string>('');
  const [entregaInput, setEntregaInput] = useState<string>('1');
  const [obsEntregaInput, setObsEntregaInput] = useState<string>('');

  const cargar = useCallback(async (mantenerCodigo?: string) => {
    setCargando(true);
    setError(null);
    try {
      const resp = await atencionComercialService.listarBandejaArea(filtroEstado);
      setArea(resp.area);
      setSolicitudes(resp.solicitudes);
      const targetCode = mantenerCodigo ?? seleccionada?.codigoSolicitud;
      const match = targetCode
        ? resp.solicitudes.find((s) => s.codigoSolicitud === targetCode) ?? resp.solicitudes[0] ?? null
        : resp.solicitudes[0] ?? null;
      setSeleccionada(match);
      if (match) {
        setDispInput(String(match.cantidadDisponible ?? match.cantidadSolicitada ?? 0));
        setOfrecidaInput(String(match.cantidadOfrecida ?? match.cantidadSolicitada ?? 0));
        setObsDispInput(match.observacionOperativa ?? '');
        setEntregaInput(String(match.cantidadAceptada ?? match.cantidadOfrecida ?? match.cantidadSolicitada ?? 1));
      }
    } catch (err: any) {
      const msg = err?.response?.data?.detail || err?.response?.data?.message || err?.message || 'No se pudo cargar la bandeja comercial del área.';
      setError(msg);
    } finally {
      setCargando(false);
    }
  }, [filtroEstado, seleccionada?.codigoSolicitud]);

  useEffect(() => {
    void cargar();
  }, [filtroEstado]);

  const seleccionar = (s: SolicitudComercialDetalleDto) => {
    setSeleccionada(s);
    setAccionMsg(null);
    setError(null);
    setDispInput(String(s.cantidadDisponible ?? s.cantidadSolicitada ?? 0));
    setOfrecidaInput(String(s.cantidadOfrecida ?? s.cantidadSolicitada ?? 0));
    setObsDispInput(s.observacionOperativa ?? '');
    setEntregaInput(String(s.cantidadAceptada ?? s.cantidadOfrecida ?? s.cantidadSolicitada ?? 1));
    setObsEntregaInput('');
  };

  const handleRegistrarDisponibilidad = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!seleccionada) return;
    setProcesando(true);
    setError(null);
    setAccionMsg(null);
    try {
      const updated = await atencionComercialService.registrarDisponibilidad(seleccionada.codigoSolicitud, {
        cantidadDisponible: Number(dispInput),
        cantidadOfrecida: Number(ofrecidaInput),
        observacionOperativa: obsDispInput.trim() || undefined,
        versionEsperada: seleccionada.versionConcurrencia,
      });
      setAccionMsg(`Disponibilidad registrada (${updated.estado}).`);
      await cargar(updated.codigoSolicitud);
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.response?.data?.message || 'No se pudo registrar disponibilidad.');
    } finally {
      setProcesando(false);
    }
  };

  const handleValidarPapeletaLab = async () => {
    if (!seleccionada) return;
    setProcesando(true);
    setError(null);
    setAccionMsg(null);
    try {
      const updated = await atencionComercialService.aprobarPapeletaSinteticaLab(seleccionada.codigoSolicitud, {
        observacion: esModoLaboratorio()
          ? `Actuación sintética controlada [sigd_lab] ejecutada por ${area?.codigo}.`
          : `Validación de orden de salida registrada por ${area?.codigo}.`,
        versionEsperada: seleccionada.versionConcurrencia,
      });
      setAccionMsg(`Papeleta sintética validada (${updated.autorizacionSalidaRef}). Listo para entrega.`);
      await cargar(updated.codigoSolicitud);
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.response?.data?.message || 'No se pudo validar la papeleta de salida.');
    } finally {
      setProcesando(false);
    }
  };

  const handleRegistrarEntrega = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!seleccionada) return;
    setProcesando(true);
    setError(null);
    setAccionMsg(null);
    try {
      const updated = await atencionComercialService.registrarEntregaYCierre(seleccionada.codigoSolicitud, {
        cantidadEntregada: Number(entregaInput),
        observacionEntrega: obsEntregaInput.trim() || undefined,
        cerrarSolicitud: true,
        versionEsperada: seleccionada.versionConcurrencia,
      });
      setAccionMsg(`Entrega registrada conforme. Solicitud en estado ${updated.estado}.`);
      await cargar(updated.codigoSolicitud);
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.response?.data?.message || 'No se pudo registrar la entrega.');
    } finally {
      setProcesando(false);
    }
  };

  const puedeEditarDisponibilidad = Boolean(
    seleccionada &&
    ['SOLICITADA', 'EN_REVISION', 'DISPONIBILIDAD_CONFIRMADA', 'PENDIENTE_CONFIRMACION_CIUDADANO', 'SIN_STOCK'].includes(
      seleccionada.estado,
    ),
  );

  return (
    <div className="min-h-screen bg-slate-50">
      <main className="mx-auto max-w-7xl px-4 sm:px-6 py-6 space-y-5">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs flex flex-wrap items-center justify-between gap-4">
          <div>
            <span className="inline-block rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 uppercase">
              {esModoLaboratorio() ? 'Gestión Comercial (Entorno Lab)' : 'Gestión Comercial y Productiva'}
            </span>
            <h1 className="mt-1 text-xl font-bold text-slate-900">
              Bandeja de Atención Comercial — {area ? `${area.nombre} (${area.codigo})` : 'Unidad Productiva'}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Gestión acotada exclusivamente a las solicitudes comerciales (SOL) asignadas a su unidad orgánica.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              aria-label="Filtrar por estado comercial"
              value={filtroEstado}
              onChange={(e) => setFiltroEstado(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
            >
              {ESTADOS_FILTRO.map((est) => (
                <option key={est} value={est}>
                  {est}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void cargar()}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Actualizar
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800" role="alert">
            {error}
          </div>
        )}
        {accionMsg && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 font-semibold">
            {accionMsg}
          </div>
        )}

        {cargando ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
            Cargando solicitudes comerciales asignadas...
          </div>
        ) : solicitudes.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-xs text-slate-500">
            No existen solicitudes comerciales asignadas a su unidad con el filtro seleccionado.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
              <div className="border-b border-slate-100 bg-slate-50 px-4 py-3 text-xs font-bold text-slate-700 uppercase">
                Solicitudes del Área ({solicitudes.length})
              </div>
              <div className="divide-y divide-slate-100 max-h-[680px] overflow-y-auto">
                {solicitudes.map((sol) => (
                  <button
                    key={sol.idSolicitud}
                    type="button"
                    onClick={() => seleccionar(sol)}
                    className={`w-full text-left p-4 transition hover:bg-slate-50 ${
                      seleccionada?.idSolicitud === sol.idSolicitud ? 'bg-sky-50/70 border-l-4 border-sky-600' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-blue-800">{sol.codigoSolicitud}</span>
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${badgeClaseEstado(sol.estado)}`}>
                        {sol.estado}
                      </span>
                    </div>
                    <p className="mt-1 text-xs font-semibold text-slate-900 line-clamp-1">{sol.denominacion}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {sol.nombreSolicitante} · Solicitado: {sol.cantidadSolicitada ?? 1} {sol.unidadMedida}
                      {sol.varianteCodigo ? ` (${sol.varianteCodigo})` : ''}
                    </p>
                  </button>
                ))}
              </div>
            </div>

            {seleccionada && (
              <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-5 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-black text-blue-900">{seleccionada.codigoSolicitud}</span>
                      <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${badgeClaseEstado(seleccionada.estado)}`}>
                        {seleccionada.estado}
                      </span>
                    </div>
                    <h2 className="mt-1 text-base font-bold text-slate-900">{seleccionada.denominacion}</h2>
                    <p className="text-slate-500">
                      TUPA: <span className="font-mono">{seleccionada.codigoTupa}</span>
                      {seleccionada.varianteCodigo ? ` · Variante: ${seleccionada.varianteCodigo}` : ''}
                      {seleccionada.precioUnitarioAplicado ? ` · Precio unitario: S/ ${seleccionada.precioUnitarioAplicado.toFixed(2)}` : ''}
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Importe Total</span>
                    <span className="font-mono text-base font-black text-slate-900">
                      S/ {seleccionada.montoTotal.toFixed(2)}
                    </span>
                  </div>
                </div>

                {/* Datos del solicitante */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl bg-slate-50 border border-slate-200 p-3">
                  <div>
                    <span className="text-[10px] font-bold uppercase text-slate-400 block">Solicitante</span>
                    <span className="font-semibold text-slate-800">{seleccionada.nombreSolicitante}</span>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-slate-400 block">Correo</span>
                    <span className="text-slate-700 break-all">{seleccionada.correo}</span>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-slate-400 block">Teléfono</span>
                    <span className="text-slate-700">{seleccionada.telefono || 'No registrado'}</span>
                  </div>
                </div>

                {/* Cantidades explícitas (Fase 4) */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {[
                    { label: 'Solicitada', val: seleccionada.cantidadSolicitada },
                    { label: 'Disponible', val: seleccionada.cantidadDisponible },
                    { label: 'Ofrecida', val: seleccionada.cantidadOfrecida },
                    { label: 'Aceptada', val: seleccionada.cantidadAceptada },
                    { label: 'Entregada', val: seleccionada.cantidadEntregada },
                  ].map((item) => (
                    <div key={item.label} className="rounded-lg border border-slate-200 p-2 text-center bg-white">
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">{item.label}</span>
                      <span className="font-mono text-sm font-bold text-slate-900">
                        {item.val !== null && item.val !== undefined ? item.val : '—'}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Registro manual de disponibilidad */}
                {puedeEditarDisponibilidad && (
                  <form onSubmit={(e) => void handleRegistrarDisponibilidad(e)} className="rounded-xl border border-sky-200 bg-sky-50/40 p-4 space-y-3">
                    <h3 className="font-bold text-slate-900">Registrar Disponibilidad Manual</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">
                          Cantidad Disponible ({seleccionada.unidadMedida})
                        </label>
                        <input
                          type="number"
                          min={0}
                          step="1"
                          value={dispInput}
                          onChange={(e) => setDispInput(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                          required
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">
                          Cantidad Ofrecida (0 = sin stock)
                        </label>
                        <input
                          type="number"
                          min={0}
                          step="1"
                          value={ofrecidaInput}
                          onChange={(e) => setOfrecidaInput(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                          required
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Observación operativa</label>
                      <textarea
                        rows={2}
                        value={obsDispInput}
                        onChange={(e) => setObsDispInput(e.target.value)}
                        placeholder="Indique condiciones de stock, peso o fecha de retiro..."
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={procesando}
                      className="rounded-lg bg-sky-700 hover:bg-sky-800 text-white px-4 py-2 font-bold disabled:opacity-50"
                    >
                      {procesando ? 'Guardando...' : 'Registrar Disponibilidad y Notificar'}
                    </button>
                  </form>
                )}

                {/* Pago en Tesorería y Autorización de salida */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-xl border border-slate-200 p-3.5 space-y-1.5">
                    <span className="text-[10px] font-bold uppercase text-slate-400 block">Tesorería</span>
                    {seleccionada.ordenPago ? (
                      <>
                        <p className="font-mono font-bold text-slate-900">
                          {seleccionada.ordenPago.codigoPago} · {seleccionada.ordenPago.estado}
                        </p>
                        <p className="text-slate-600">
                          Monto: S/ {seleccionada.ordenPago.monto.toFixed(2)}
                          {seleccionada.ordenPago.codigoRecibo ? ` · Recibo: ${seleccionada.ordenPago.codigoRecibo}` : ''}
                        </p>
                      </>
                    ) : (
                      <p className="text-slate-500">Sin orden generada (pendiente aceptación ciudadana).</p>
                    )}
                  </div>

                  <div className="rounded-xl border border-slate-200 p-3.5 space-y-1.5">
                    <span className="text-[10px] font-bold uppercase text-slate-400 block">Autorización de Salida (TUPA)</span>
                    <p className="font-semibold text-slate-800">
                      Estado: {seleccionada.autorizacionSalidaEstado ?? 'NO_APLICA'}
                      {seleccionada.autorizacionSalidaRef ? ` (${seleccionada.autorizacionSalidaRef})` : ''}
                    </p>
                    {seleccionada.esProvisionalLab &&
                      seleccionada.estado === 'PENDIENTE_AUTORIZACION_SALIDA' && (
                        <button
                          type="button"
                          disabled={procesando}
                          onClick={() => void handleValidarPapeletaLab()}
                          className="mt-1 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 px-3 py-1 font-bold"
                        >
                          {esModoLaboratorio() ? '[Lab] Validar Papeleta Sintética de Salida' : 'Autorizar Orden de Salida'}
                        </button>
                      )}
                  </div>
                </div>

                {/* Registro de Entrega y Cierre */}
                {(seleccionada.estado === 'LISTA_PARA_ENTREGA' || seleccionada.estado === 'PAGADA') && (
                  <form onSubmit={(e) => void handleRegistrarEntrega(e)} className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
                    <h3 className="font-bold text-emerald-950">Registrar Entrega y Cierre Formal</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">Cantidad Entregada</label>
                        <input
                          type="number"
                          min={1}
                          step="1"
                          value={entregaInput}
                          onChange={(e) => setEntregaInput(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                          required
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">Conformidad / Nota de entrega</label>
                        <input
                          type="text"
                          value={obsEntregaInput}
                          onChange={(e) => setObsEntregaInput(e.target.value)}
                          placeholder="Ej. Entregado en centro productivo con papeleta"
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                        />
                      </div>
                    </div>
                    <button
                      type="submit"
                      disabled={procesando}
                      className="rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white px-4 py-2 font-bold disabled:opacity-50"
                    >
                      {procesando ? 'Registrando...' : 'Confirmar Entrega y Cerrar Solicitud'}
                    </button>
                  </form>
                )}

                {/* Historial auditable */}
                <div>
                  <h3 className="font-bold text-slate-800 uppercase text-[11px] mb-2">
                    Historial Trazable ({seleccionada.historial.length})
                  </h3>
                  <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                    {seleccionada.historial.map((h) => (
                      <div key={h.historialId} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-slate-800">
                            {h.tipoEvento}: {h.estadoAnterior ? `${h.estadoAnterior} → ` : ''}{h.estadoPosterior}
                          </span>
                          <span className="text-[10px] text-slate-500">
                            {new Date(h.creadoEn).toLocaleString('es-PE')}
                            {h.actorAreaCodigo ? ` · ${h.actorAreaCodigo}` : ''}
                          </span>
                        </div>
                        {h.detalle && <p className="text-slate-600 mt-0.5">{h.detalle}</p>}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
