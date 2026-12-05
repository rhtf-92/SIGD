import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import AdminPageHeader from "../../components/administracion/AdminPageHeader";
import {
  etiquetaEstadoPago,
  listarMediosPagoActivos,
  listarOrdenesPago,
  mensajeErrorTesoreria,
  rechazarOrdenPago,
  validarOrdenPago,
} from "../../services/tesoreriaService";
import { useAuthStore } from "../../stores/authStore";
import type {
  EstadoOrdenPago,
  MedioPagoDto,
  OrdenPagoResumen,
} from "../../types/tesoreria";

interface FormValidacion {
  medioPagoCodigo: string;
  numeroComprobante: string;
  montoPagado: string;
  referenciaOrigen: string;
  verificadoEnCanal: boolean;
  motivoRechazo: string;
}

interface ConfigCanalCaja {
  esDigitalExterno: boolean;
  titulo: string;
  descripcion: string;
  labelComprobante: string;
  placeholderComprobante: string;
  labelOrigen: string;
  placeholderOrigen: string;
  textoConfirmacion: string;
  claseCaja: string;
}

function obtenerConfigCanalCaja(codigo: string): ConfigCanalCaja {
  const norm = codigo.trim().toUpperCase();
  if (norm === "YAPE") {
    return {
      esDigitalExterno: true,
      titulo: "Verificación de pago por Yape Institucional",
      descripcion:
        "Para validar este pago no presencial, ingresa el código de operación Yape, el celular o nombre del remitente y confirma el ingreso en la billetera institucional.",
      labelComprobante: "N° de operación Yape / código",
      placeholderComprobante: "Ej: 0482910 o YAPE-0482910",
      labelOrigen: "Celular o titular que realizó el Yape",
      placeholderOrigen: "Ej: 961234567 — Juan Pérez",
      textoConfirmacion: "Confirmo haber verificado el ingreso real en el Yape institucional.",
      claseCaja: "border-purple-200 bg-purple-50/70 text-purple-950",
    };
  }
  if (norm === "CAJA") {
    return {
      esDigitalExterno: false,
      titulo: "Pago presencial en Caja Institucional",
      descripcion:
        "El solicitante abona directamente en la ventanilla de Tesorería. Registra el número de recibo de ingresos o genéralo automáticamente.",
      labelComprobante: "N° de recibo de Caja Institucional",
      placeholderComprobante: "Ej: REC-2026-000001",
      labelOrigen: "DNI / observacion presencial (opcional)",
      placeholderOrigen: "Ej: Pago presencial en ventanilla",
      textoConfirmacion: "",
      claseCaja: "border-emerald-200 bg-emerald-50/70 text-emerald-950",
    };
  }
  return {
    esDigitalExterno: true,
    titulo: "Verificación de pago por Banco / Transferencia",
    descripcion:
      "Para validar un abono bancario, exige el número de operación/voucher, la cuenta origen o agencia de depósito y confirma el abono en cuenta institucional.",
    labelComprobante: "N° de operación / voucher bancario",
    placeholderComprobante: "Ej: OP-BN-00845129",
    labelOrigen: "Cuenta origen, agencia o banco emisor",
    placeholderOrigen: "Ej: Cta. 00-512-001234 / Ag. Pucallpa",
    textoConfirmacion: "Confirmo haber verificado el abono en la cuenta bancaria institucional.",
    claseCaja: "border-blue-200 bg-blue-50/70 text-blue-950",
  };
}

export default function TesoreriaCajaPage() {
  const { usuario } = useAuthStore();
  const esAdmin = usuario?.rol === "ADMINISTRADOR";
  const [ordenes, setOrdenes] = useState<OrdenPagoResumen[]>([]);
  const [mediosActivos, setMediosActivos] = useState<MedioPagoDto[]>([]);
  const [estadoFiltro, setEstadoFiltro] = useState<EstadoOrdenPago | "">("");
  const [cutFiltro, setCutFiltro] = useState("");
  const [formularios, setFormularios] = useState<Record<string, FormValidacion>>({});
  const [cargando, setCargando] = useState(true);
  const [procesandoId, setProcesandoId] = useState<string | null>(null);
  const [cutValidado, setCutValidado] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [mensaje, setMensaje] = useState("");

  const cargar = useCallback(async () => {
    setCargando(true);
    setError("");
    try {
      const [respOrdenes, activos] = await Promise.all([
        listarOrdenesPago({ estado: estadoFiltro, cut: cutFiltro }),
        listarMediosPagoActivos(),
      ]);
      setOrdenes(respOrdenes.items);
      setMediosActivos(activos);

      const medioPorDefecto = activos[0]?.codigo ?? "";
      const iniciales: Record<string, FormValidacion> = {};
      for (const ord of respOrdenes.items) {
        iniciales[ord.ordenPagoId] = {
          medioPagoCodigo: ord.medioPagoCodigo ?? medioPorDefecto,
          numeroComprobante: ord.numeroComprobante ?? "",
          montoPagado: (ord.montoPagado ?? ord.montoRequerido).toFixed(2),
          referenciaOrigen:
            ord.estado === "EN_VERIFICACION" ? (ord.motivoObservacion ?? "") : "",
          verificadoEnCanal: false,
          motivoRechazo: "",
        };
      }
      setFormularios(iniciales);
    } catch (err) {
      setError(mensajeErrorTesoreria(err));
    } finally {
      setCargando(false);
    }
  }, [estadoFiltro, cutFiltro]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function handleValidar(orden: OrdenPagoResumen) {
    const form = formularios[orden.ordenPagoId];
    if (!form) return;
    if (!form.medioPagoCodigo) {
      setError("No hay medios de pago activos configurados.");
      return;
    }

    const canalCfg = obtenerConfigCanalCaja(form.medioPagoCodigo);
    const minComprobante = canalCfg.esDigitalExterno ? 5 : 3;
    if (form.numeroComprobante.trim().length < minComprobante) {
      setError(
        `Ingrese el ${canalCfg.labelComprobante} (mínimo ${minComprobante} caracteres).`,
      );
      return;
    }

    if (canalCfg.esDigitalExterno) {
      if (form.referenciaOrigen.trim().length < 5) {
        setError(
          `Para validar ${form.medioPagoCodigo}, complete "${canalCfg.labelOrigen}" (mínimo 5 caracteres).`,
        );
        return;
      }
      if (!form.verificadoEnCanal) {
        setError(
          `Marque la casilla de verificación confirmando el abono real en ${form.medioPagoCodigo}.`,
        );
        return;
      }
    }

    const monto = Number(form.montoPagado);
    if (!Number.isFinite(monto) || monto < orden.montoRequerido) {
      setError(`El monto pagado debe ser al menos S/ ${orden.montoRequerido.toFixed(2)}.`);
      return;
    }

    const observacionFinal = form.referenciaOrigen.trim()
      ? `${form.medioPagoCodigo}: ${form.referenciaOrigen.trim()}`.slice(0, 300)
      : undefined;

    setError("");
    setMensaje("");
    setCutValidado(null);
    setProcesandoId(orden.ordenPagoId);
    try {
      const actualizada = await validarOrdenPago(orden.ordenPagoId, {
        medioPagoCodigo: form.medioPagoCodigo,
        numeroComprobante: form.numeroComprobante.trim(),
        montoPagado: monto,
        ...(observacionFinal ? { observacion: observacionFinal } : {}),
      });
      setCutValidado(actualizada.cut ?? orden.cut ?? null);
      setMensaje(`Pago validado para ${actualizada.cut ?? actualizada.codigoOrden}. El expediente ya puede avanzar.`);
      await cargar();
    } catch (err) {
      setError(mensajeErrorTesoreria(err));
    } finally {
      setProcesandoId(null);
    }
  }

  async function handleRechazar(orden: OrdenPagoResumen) {
    const form = formularios[orden.ordenPagoId];
    if (!form || form.motivoRechazo.trim().length < 5) {
      setError("Indique el motivo del rechazo u observación (mínimo 5 caracteres).");
      return;
    }

    setError("");
    setMensaje("");
    setProcesandoId(orden.ordenPagoId);
    try {
      const actualizada = await rechazarOrdenPago(orden.ordenPagoId, form.motivoRechazo.trim());
      setMensaje(`Comprobante observado/rechazado en la orden ${actualizada.codigoOrden}.`);
      await cargar();
    } catch (err) {
      setError(mensajeErrorTesoreria(err));
    } finally {
      setProcesandoId(null);
    }
  }

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <AdminPageHeader
        title="Caja y Validación de Pagos"
        description="Valida comprobantes emitidos por los medios activos de Tesorería para habilitar el avance hacia Subdirección."
      />

      <section className="mx-auto max-w-7xl space-y-6 px-6 py-8">
        <div className="flex flex-wrap items-end gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <label className="text-xs font-semibold text-slate-700">
            Estado de orden
            <select
              aria-label="Filtrar por estado de orden"
              value={estadoFiltro}
              onChange={(e) => setEstadoFiltro(e.target.value as EstadoOrdenPago | "")}
              className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">Todos</option>
              <option value="EN_VERIFICACION">En verificación (comprobante enviado)</option>
              <option value="PENDIENTE_PAGO">Pendiente de pago</option>
              <option value="RECHAZADO">Comprobante rechazado</option>
              <option value="VALIDADO">Pago validado</option>
              <option value="EXONERADO">Exonerado (gratuito)</option>
              <option value="ANULADO">Anulado</option>
            </select>
          </label>

          <label className="min-w-[16rem] flex-1 text-xs font-semibold text-slate-700">
            Buscar por CUT o Código de Orden
            <input
              type="search"
              aria-label="Buscar por CUT o Código de Orden"
              placeholder="Ej: EXP-2026-000001 o ORD-2026-000001"
              value={cutFiltro}
              onChange={(e) => setCutFiltro(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </label>

          <button
            type="button"
            onClick={() => void cargar()}
            disabled={cargando}
            className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
          >
            Actualizar
          </button>
        </div>

        {error && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </p>
        )}
        {mensaje && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
            <span>{mensaje}</span>
            <div className="flex flex-wrap items-center gap-2">
              {esAdmin && cutValidado && (
                <Link
                  to={`/administracion/atencion?cut=${encodeURIComponent(cutValidado)}`}
                  className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800"
                >
                  Atender expediente →
                </Link>
              )}
              {esAdmin ? (
                <Link
                  to="/expedientes"
                  className="rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
                >
                  Ir a Bandeja de Expedientes
                </Link>
              ) : (
                <Link
                  to="/administracion/tesoreria"
                  className="rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
                >
                  Configurar Medios y Tarifas
                </Link>
              )}
            </div>
          </div>
        )}

        {cargando ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
            Cargando órdenes de pago...
          </div>
        ) : ordenes.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
            No se encontraron órdenes de pago para los filtros seleccionados.
          </div>
        ) : (
          <div className="space-y-4">
            {ordenes.map((orden) => {
              const form = formularios[orden.ordenPagoId];
              const puedeValidar =
                orden.estado === "PENDIENTE_PAGO" ||
                orden.estado === "EN_VERIFICACION" ||
                orden.estado === "RECHAZADO";
              const ocupado = procesandoId === orden.ordenPagoId;
              const canalCfg = form ? obtenerConfigCanalCaja(form.medioPagoCodigo) : null;
              const medioSeleccionado = form
                ? mediosActivos.find((mp) => mp.codigo === form.medioPagoCodigo)
                : undefined;

              return (
                <article
                  key={orden.ordenPagoId}
                  className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                    <div>
                      <p className="font-mono text-xs text-slate-500">
                        {orden.codigoOrden} · CUT: <strong>{orden.cut ?? "—"}</strong>
                      </p>
                      <h2 className="mt-0.5 text-base font-bold text-slate-900">
                        {orden.tramiteCodigo ? `${orden.tramiteCodigo} — ` : ""}
                        {orden.tramiteDenominacion ?? orden.asunto ?? "Trámite documentario"}
                      </h2>
                    </div>

                    <div className="text-right">
                      <span
                        className={`inline-block rounded-full px-3 py-1 text-xs font-bold ${
                          orden.estado === "VALIDADO" || orden.estado === "EXONERADO"
                            ? "bg-emerald-100 text-emerald-800"
                            : orden.estado === "RECHAZADO" || orden.estado === "ANULADO"
                              ? "bg-rose-100 text-rose-800"
                              : "bg-amber-100 text-amber-900"
                        }`}
                      >
                        {etiquetaEstadoPago(orden.estado)}
                      </span>
                      <p className="mt-1 font-mono text-lg font-black text-slate-900">
                        S/ {orden.montoRequerido.toFixed(2)}
                      </p>
                    </div>
                  </div>

                  {!puedeValidar ? (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                      <div>
                        {orden.medioPagoNombre && (
                          <span>
                            Medio: <strong>{orden.medioPagoNombre}</strong> · Comprobante:{" "}
                            <strong className="font-mono">{orden.numeroComprobante ?? "—"}</strong>
                          </span>
                        )}
                        {orden.motivoObservacion && (
                          <p className="mt-1 text-slate-500">Detalle / verificación: {orden.motivoObservacion}</p>
                        )}
                      </div>
                      {(orden.estado === "VALIDADO" || orden.estado === "EXONERADO") && orden.cut && esAdmin && (
                        <div className="flex flex-wrap gap-2">
                          <Link
                            to={`/administracion/atencion?cut=${encodeURIComponent(orden.cut)}`}
                            className="rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-800"
                          >
                            Atender expediente →
                          </Link>
                          <Link
                            to="/expedientes"
                            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            Ir a Bandeja de Expedientes
                          </Link>
                        </div>
                      )}
                    </div>
                  ) : (
                    form && canalCfg && (
                      <div className="mt-4 space-y-4">
                        {orden.estado === "EN_VERIFICACION" && (
                          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
                            <p className="font-bold">Comprobante reportado por el ciudadano para validación:</p>
                            <p className="mt-0.5">
                              Canal: <strong>{orden.medioPagoNombre ?? orden.medioPagoCodigo}</strong> · Operación:{" "}
                              <strong className="font-mono">{orden.numeroComprobante ?? "—"}</strong> · Monto:{" "}
                              <strong className="font-mono">S/ {(orden.montoPagado ?? orden.montoRequerido).toFixed(2)}</strong>
                              {orden.motivoObservacion ? (
                                <>
                                  {" "}
                                  · Origen/Detalle: <strong>{orden.motivoObservacion}</strong>
                                </>
                              ) : null}
                            </p>
                          </div>
                        )}

                        <div className={`rounded-lg border px-3.5 py-2.5 text-xs ${canalCfg.claseCaja}`}>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="font-bold">{canalCfg.titulo}</p>
                            {medioSeleccionado?.numeroCuentaODestino && (
                              <span className="rounded bg-white/80 px-2 py-0.5 font-mono text-[11px] font-semibold">
                                Destino: {medioSeleccionado.numeroCuentaODestino}
                              </span>
                            )}
                          </div>
                          <p className="mt-1 opacity-90">{canalCfg.descripcion}</p>
                          {medioSeleccionado?.beneficiario && (
                            <p className="mt-1 text-[11px] opacity-85">
                              Beneficiario: <strong>{medioSeleccionado.beneficiario}</strong>
                              {medioSeleccionado.entidadFinanciera ? ` · ${medioSeleccionado.entidadFinanciera}` : ""}
                            </p>
                          )}
                        </div>

                        <div className="grid gap-4 md:grid-cols-4">
                          <label className="block text-xs font-semibold text-slate-700">
                            Medio de pago (activos)
                            <select
                              aria-label={`Medio de pago para ${orden.codigoOrden}`}
                              value={form.medioPagoCodigo}
                              disabled={ocupado}
                              onChange={(e) =>
                                setFormularios((prev) => ({
                                  ...prev,
                                  [orden.ordenPagoId]: {
                                    ...form,
                                    medioPagoCodigo: e.target.value,
                                    verificadoEnCanal: false,
                                  },
                                }))
                              }
                              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
                            >
                              {mediosActivos.length === 0 ? (
                                <option value="">-- Sin medios activos configurados --</option>
                              ) : (
                                mediosActivos.map((mp) => (
                                  <option key={mp.codigo} value={mp.codigo}>
                                    {mp.nombre} ({mp.codigo})
                                  </option>
                                ))
                              )}
                            </select>
                            {mediosActivos.length === 0 && (
                              <span className="mt-1 block text-[11px] font-normal text-amber-700">
                                Active al menos un medio en Configuración de Tesorería.
                              </span>
                            )}
                          </label>

                          <div className="text-xs font-semibold text-slate-700">
                            <div className="flex items-center justify-between gap-2">
                              <label htmlFor={`comp-${orden.ordenPagoId}`}>
                                {canalCfg.labelComprobante}
                              </label>
                              {!canalCfg.esDigitalExterno && (
                                <button
                                  type="button"
                                  disabled={ocupado}
                                  onClick={() =>
                                    setFormularios((prev) => ({
                                      ...prev,
                                      [orden.ordenPagoId]: {
                                        ...form,
                                        numeroComprobante: `REC-${orden.codigoOrden.replace(/^ORD-/i, "")}`,
                                      },
                                    }))
                                  }
                                  className="text-[11px] font-bold text-blue-700 hover:underline"
                                >
                                  Generar N° recibo
                                </button>
                              )}
                            </div>
                            <input
                              id={`comp-${orden.ordenPagoId}`}
                              type="text"
                              aria-label={`Comprobante para ${orden.codigoOrden}`}
                              placeholder={canalCfg.placeholderComprobante}
                              value={form.numeroComprobante}
                              disabled={ocupado}
                              onChange={(e) =>
                                setFormularios((prev) => ({
                                  ...prev,
                                  [orden.ordenPagoId]: { ...form, numeroComprobante: e.target.value },
                                }))
                              }
                              className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono text-sm"
                            />
                          </div>

                          <label className="block text-xs font-semibold text-slate-700">
                            {canalCfg.labelOrigen}
                            <input
                              type="text"
                              aria-label={`Referencia de origen para ${orden.codigoOrden}`}
                              placeholder={canalCfg.placeholderOrigen}
                              value={form.referenciaOrigen}
                              disabled={ocupado}
                              onChange={(e) =>
                                setFormularios((prev) => ({
                                  ...prev,
                                  [orden.ordenPagoId]: { ...form, referenciaOrigen: e.target.value },
                                }))
                              }
                              className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm"
                            />
                          </label>

                          <label className="block text-xs font-semibold text-slate-700">
                            Monto pagado (S/)
                            <input
                              type="number"
                              min={0}
                              step="0.50"
                              aria-label={`Monto pagado para ${orden.codigoOrden}`}
                              value={form.montoPagado}
                              disabled={ocupado}
                              onChange={(e) =>
                                setFormularios((prev) => ({
                                  ...prev,
                                  [orden.ordenPagoId]: { ...form, montoPagado: e.target.value },
                                }))
                              }
                              className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono text-sm"
                            />
                          </label>
                        </div>

                        {canalCfg.esDigitalExterno && (
                          <label className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 cursor-pointer">
                            <input
                              type="checkbox"
                              aria-label={`Confirmar verificación de abono para ${orden.codigoOrden}`}
                              checked={form.verificadoEnCanal}
                              disabled={ocupado}
                              onChange={(e) =>
                                setFormularios((prev) => ({
                                  ...prev,
                                  [orden.ordenPagoId]: {
                                    ...form,
                                    verificadoEnCanal: e.target.checked,
                                  },
                                }))
                              }
                            />
                            <span>{canalCfg.textoConfirmacion}</span>
                          </label>
                        )}

                        <div className="grid gap-3 md:grid-cols-4 items-center">
                          <div className="md:col-span-2">
                            <input
                              type="text"
                              aria-label={`Motivo de rechazo para ${orden.codigoOrden}`}
                              placeholder="Motivo de rechazo / observación (solo si rechaza comprobante)..."
                              value={form.motivoRechazo}
                              disabled={ocupado}
                              onChange={(e) =>
                                setFormularios((prev) => ({
                                  ...prev,
                                  [orden.ordenPagoId]: { ...form, motivoRechazo: e.target.value },
                                }))
                              }
                              className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                            />
                          </div>
                          <div>
                            <button
                              type="button"
                              disabled={ocupado}
                              onClick={() => void handleRechazar(orden)}
                              className="w-full rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-60"
                            >
                              Rechazar comprobante
                            </button>
                          </div>
                          <div>
                            <button
                              type="button"
                              disabled={ocupado}
                              onClick={() => void handleValidar(orden)}
                              className="w-full rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
                            >
                              {ocupado ? "Procesando..." : "Validar pago"}
                            </button>
                          </div>
                        </div>
                      </div>
                    )
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
