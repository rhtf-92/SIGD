import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { apiClient } from "../../api/client";
import type { DtoConsultaPublica } from "./ConsultaPublicaPage";
import {
  etiquetaEstadoPago,
  listarMediosPagoActivos,
  mensajeErrorTesoreria,
  registrarComprobantePublico,
} from "../../services/tesoreriaService";
import { useAuthStore } from "../../stores/authStore";
import type { MedioPagoDto } from "../../types/tesoreria";

export default function PortalTesoreriaPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { isAuthenticated, usuario } = useAuthStore();

  const cutParam = (searchParams.get("cut") ?? "").trim().toUpperCase();
  const [cutInput, setCutInput] = useState(cutParam);
  const [medios, setMedios] = useState<MedioPagoDto[]>([]);
  const [cargandoMedios, setCargandoMedios] = useState(true);
  const [errorMedios, setErrorMedios] = useState("");

  const [expediente, setExpediente] = useState<DtoConsultaPublica | null>(null);
  const [cargandoCut, setCargandoCut] = useState(Boolean(cutParam));
  const [errorCut, setErrorCut] = useState("");

  const [medioCodigo, setMedioCodigo] = useState("");
  const [numeroComprobante, setNumeroComprobante] = useState("");
  const [referenciaOrigen, setReferenciaOrigen] = useState("");
  const [montoPagado, setMontoPagado] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [errorRegistro, setErrorRegistro] = useState("");
  const [mensajeRegistro, setMensajeRegistro] = useState("");

  useEffect(() => {
    let activo = true;
    listarMediosPagoActivos()
      .then((items) => {
        if (!activo) return;
        setMedios(items);
        setMedioCodigo((prev) => prev || items[0]?.codigo || "");
      })
      .catch((err) => {
        if (!activo) return;
        setErrorMedios(mensajeErrorTesoreria(err));
      })
      .finally(() => {
        if (activo) setCargandoMedios(false);
      });
    return () => {
      activo = false;
    };
  }, []);

  const consultarOrdenPorCut = useCallback(async (codigoCut: string) => {
    const limpio = codigoCut.trim().toUpperCase();
    if (!limpio) {
      setExpediente(null);
      setErrorCut("");
      return;
    }

    setCargandoCut(true);
    setErrorCut("");
    setErrorRegistro("");
    setMensajeRegistro("");
    try {
      const res = await apiClient.get<DtoConsultaPublica>(
        `/api/v1/tramites/consulta-publica/${encodeURIComponent(limpio)}`,
      );
      setExpediente(res.data);
      const pago = res.data.pago;
      if (pago) {
        setMedioCodigo((prev) => pago.medioPagoCodigo || pago.mediosPagoActivos[0]?.codigo || prev);
        setNumeroComprobante(pago.numeroComprobante ?? "");
        setMontoPagado(pago.monto.toFixed(2));
      }
    } catch {
      setExpediente(null);
      setErrorCut("No se encontró un expediente con ese código CUT. Verifica el código e intenta nuevamente.");
    } finally {
      setCargandoCut(false);
    }
  }, []);

  useEffect(() => {
    if (cutParam) {
      setCutInput(cutParam);
      void consultarOrdenPorCut(cutParam);
    }
  }, [cutParam, consultarOrdenPorCut]);

  function handleBuscarCut(e: FormEvent) {
    e.preventDefault();
    const limpio = cutInput.trim().toUpperCase();
    if (!limpio) return;
    setSearchParams({ cut: limpio });
    void consultarOrdenPorCut(limpio);
  }

  async function handleRegistrarComprobante(e: FormEvent) {
    e.preventDefault();
    if (!expediente?.pago) return;
    if (!medioCodigo) {
      setErrorRegistro("Seleccione un medio de pago habilitado.");
      return;
    }
    const esDigitalExterno = medioCodigo !== "CAJA";
    const minComprobante = esDigitalExterno ? 5 : 3;
    if (numeroComprobante.trim().length < minComprobante) {
      setErrorRegistro(
        `Ingrese el número de operación, voucher o recibo (mínimo ${minComprobante} caracteres).`,
      );
      return;
    }
    if (esDigitalExterno && referenciaOrigen.trim().length < 5) {
      setErrorRegistro(
        medioCodigo === "YAPE"
          ? "Indique el celular o nombre del titular desde el cual realizó el Yape (mínimo 5 caracteres)."
          : "Indique la cuenta origen, banco o agencia desde donde realizó el depósito (mínimo 5 caracteres).",
      );
      return;
    }
    const montoNum = Number(montoPagado);
    if (!Number.isFinite(montoNum) || montoNum < expediente.pago.monto) {
      setErrorRegistro(`El monto pagado debe ser al menos S/ ${expediente.pago.monto.toFixed(2)}.`);
      return;
    }

    const observacionFinal = referenciaOrigen.trim()
      ? `${medioCodigo}: ${referenciaOrigen.trim()}`.slice(0, 300)
      : undefined;

    setErrorRegistro("");
    setMensajeRegistro("");
    setEnviando(true);
    try {
      const pagoActualizado = await registrarComprobantePublico(expediente.cut, {
        medioPagoCodigo: medioCodigo,
        numeroComprobante: numeroComprobante.trim(),
        montoPagado: montoNum,
        ...(observacionFinal ? { observacion: observacionFinal } : {}),
      });
      setExpediente((prev) => (prev ? { ...prev, pago: pagoActualizado } : prev));
      setMensajeRegistro(
        "Comprobante enviado correctamente. Tesorería verificará la operación en Caja para continuar con su trámite.",
      );
    } catch (err) {
      setErrorRegistro(mensajeErrorTesoreria(err));
    } finally {
      setEnviando(false);
    }
  }

  const esOperadorCaja =
    isAuthenticated &&
    (usuario?.rol === "ADMINISTRADOR" || usuario?.rol === "TESORERO");

  return (
    <main className="min-h-screen bg-slate-50 py-10 px-4 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-5xl space-y-8">
        {/* Cabecera */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-5">
            <div>
              <span className="inline-block rounded-full bg-blue-50 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-blue-800 border border-blue-200">
                Portal Ciudadano de Pagos
              </span>
              <h1 className="mt-2 text-2xl font-bold text-slate-900">
                Tesorería y Pagos — IESTP &ldquo;Suiza&rdquo;
              </h1>
              <p className="mt-1 text-sm text-slate-600">
                Consulta tu orden de pago por código CUT, revisa los canales habilitados y registra tu número de comprobante u operación en línea.
              </p>
            </div>
            <Link
              to="/"
              className="shrink-0 rounded-lg bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-200 transition"
            >
              ← Volver al Portal
            </Link>
          </div>

          <div className="mt-5 grid gap-3 sm:grid-cols-3 text-xs">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
              <p className="font-bold text-slate-900">1. Obtén tu código CUT</p>
              <p className="mt-1 text-slate-600">
                Al finalizar tu solicitud en Mesa de Partes Virtual se genera tu expediente (ej. <span className="font-mono">EXP-2026-000001</span>) y su orden de pago.
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
              <p className="font-bold text-slate-900">2. Paga y registra tu operación</p>
              <p className="mt-1 text-slate-600">
                Realiza el pago en Caja, Banco o Yape según la tarifa del TUPA y registra el número de operación aquí abajo sin iniciar sesión.
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
              <p className="font-bold text-slate-900">3. Validación de Tesorería</p>
              <p className="mt-1 text-slate-600">
                El personal de Caja verifica el abono y habilita automáticamente la continuidad de tu trámite hacia Subdirección.
              </p>
            </div>
          </div>
        </section>

        {/* Buscador y registro por CUT */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm space-y-5">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Consultar orden de pago y registrar comprobante
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Ingresa tu Código Único de Trámite (CUT) para ver el monto pendiente y enviar tu número de recibo u operación.
            </p>
          </div>

          <form onSubmit={handleBuscarCut} className="flex flex-col sm:flex-row gap-3">
            <label htmlFor="tesoreria-cut-input" className="sr-only">
              Código Único de Trámite (CUT)
            </label>
            <input
              id="tesoreria-cut-input"
              type="text"
              placeholder="Ejemplo: EXP-2026-000001"
              value={cutInput}
              onChange={(e) => setCutInput(e.target.value)}
              className="flex-1 rounded-lg border border-slate-300 px-4 py-2.5 font-mono text-sm uppercase focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
            <button
              type="submit"
              disabled={cargandoCut || !cutInput.trim()}
              className="rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              {cargandoCut ? "Buscando..." : "Buscar orden"}
            </button>
          </form>

          {errorCut && (
            <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              {errorCut}
            </p>
          )}

          {expediente && (
            <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-blue-200/70 pb-3">
                <div>
                  <p className="font-mono text-xs text-slate-500">
                    CUT: <strong className="text-slate-800">{expediente.cut}</strong>
                    {expediente.pago ? ` · Orden: ${expediente.pago.codigoOrden}` : ""}
                  </p>
                  <h3 className="mt-0.5 text-base font-bold text-slate-900">
                    {expediente.tipoTramite ?? expediente.asunto}
                  </h3>
                  <p className="text-xs text-slate-600">{expediente.asunto}</p>
                </div>

                {expediente.pago && (
                  <div className="text-right">
                    <span className="inline-block rounded-full border border-blue-200 bg-white px-3 py-1 text-xs font-bold text-slate-900">
                      {etiquetaEstadoPago(expediente.pago.estado)}
                    </span>
                    <p className="mt-1 font-mono text-lg font-black text-blue-900">
                      S/ {expediente.pago.monto.toFixed(2)}
                    </p>
                  </div>
                )}
              </div>

              {!expediente.pago ? (
                <p className="text-sm text-slate-600">
                  Este expediente no registra una orden de pago asociada en Tesorería.
                </p>
              ) : !expediente.pago.requierePago ? (
                <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm font-medium text-emerald-800">
                  Este procedimiento es gratuito (exonerado de pago) y no requiere comprobante en Tesorería.
                </p>
              ) : expediente.pago.estado === "VALIDADO" ? (
                <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
                  Pago validado correctamente ({expediente.pago.medioPagoNombre ?? "Tesorería"}
                  {expediente.pago.numeroComprobante ? ` · Comprobante ${expediente.pago.numeroComprobante}` : ""}).
                </p>
              ) : expediente.pago.estado === "EN_VERIFICACION" ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900 space-y-1">
                  <p className="font-bold">Comprobante enviado para verificación</p>
                  <p className="text-xs">
                    Medio: <strong>{expediente.pago.medioPagoNombre ?? "Registrado"}</strong> · Operación:{" "}
                    <strong className="font-mono">{expediente.pago.numeroComprobante ?? "—"}</strong>.
                    Tesorería validará este abono en Caja.
                  </p>
                </div>
              ) : (
                (() => {
                  const medioActivo = expediente.pago.mediosPagoActivos.find(
                    (mp) => mp.codigo === medioCodigo,
                  );
                  const esYape = medioCodigo === "YAPE";
                  const esCaja = medioCodigo === "CAJA";
                  return (
                    <form onSubmit={handleRegistrarComprobante} className="rounded-lg border border-blue-200 bg-white p-4 space-y-3">
                      <p className="text-xs font-bold uppercase tracking-wider text-slate-700">
                        Registrar comprobante u operación de pago
                      </p>

                      {expediente.pago.motivoObservacion && (
                        <p className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                          Observación previa de Tesorería: {expediente.pago.motivoObservacion}
                        </p>
                      )}

                      {errorRegistro && (
                        <p role="alert" className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                          {errorRegistro}
                        </p>
                      )}

                      {mensajeRegistro && (
                        <p role="status" className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                          {mensajeRegistro}
                        </p>
                      )}

                      {medioActivo && (
                        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-bold text-slate-900">
                              {medioActivo.nombre} ({medioActivo.codigo})
                            </span>
                            {medioActivo.numeroCuentaODestino && (
                              <span className="rounded bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-blue-900 border border-slate-200">
                                {medioActivo.numeroCuentaODestino}
                              </span>
                            )}
                          </div>
                          {medioActivo.beneficiario && (
                            <p>
                              <strong>Beneficiario:</strong> {medioActivo.beneficiario}
                              {medioActivo.entidadFinanciera ? ` · ${medioActivo.entidadFinanciera}` : ""}
                            </p>
                          )}
                          {medioActivo.instrucciones && (
                            <p className="text-[11px] text-slate-600">{medioActivo.instrucciones}</p>
                          )}
                        </div>
                      )}

                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
                        <label className="block font-semibold text-slate-700">
                          Medio de pago utilizado
                          <select
                            aria-label="Medio de pago utilizado"
                            value={medioCodigo}
                            onChange={(e) => setMedioCodigo(e.target.value)}
                            disabled={enviando || expediente.pago.mediosPagoActivos.length === 0}
                            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm font-normal"
                          >
                            {expediente.pago.mediosPagoActivos.length === 0 ? (
                              <option value="">-- Sin medios habilitados --</option>
                            ) : (
                              expediente.pago.mediosPagoActivos.map((mp) => (
                                <option key={mp.codigo} value={mp.codigo}>
                                  {mp.nombre}
                                </option>
                              ))
                            )}
                          </select>
                        </label>

                        <label className="block font-semibold text-slate-700">
                          {esCaja
                            ? "N° de recibo de Caja"
                            : esYape
                              ? "N° de operación Yape"
                              : "N° de operación / voucher"}
                          <input
                            type="text"
                            aria-label="Número de operación o recibo"
                            placeholder={
                              esCaja
                                ? "Ej: REC-2026-000001"
                                : esYape
                                  ? "Ej: 0482910"
                                  : "Ej: OP-BN-00845129"
                            }
                            value={numeroComprobante}
                            onChange={(e) => setNumeroComprobante(e.target.value)}
                            disabled={enviando}
                            className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono text-sm font-normal"
                          />
                        </label>

                        <label className="block font-semibold text-slate-700">
                          {esCaja
                            ? "Observación (opcional)"
                            : esYape
                              ? "Celular o titular del Yape"
                              : "Banco / cuenta origen"}
                          <input
                            type="text"
                            aria-label="Origen o titular del pago"
                            placeholder={
                              esCaja
                                ? "Ej: Pago presencial en ventanilla"
                                : esYape
                                  ? "Ej: 961234567 - Juan Pérez"
                                  : "Ej: Cta. 00-512-001234 / BN"
                            }
                            value={referenciaOrigen}
                            onChange={(e) => setReferenciaOrigen(e.target.value)}
                            disabled={enviando}
                            className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm font-normal"
                          />
                        </label>

                        <label className="block font-semibold text-slate-700">
                          Monto pagado (S/)
                          <input
                            type="number"
                            min={0}
                            step="0.50"
                            aria-label="Monto pagado"
                            value={montoPagado}
                            onChange={(e) => setMontoPagado(e.target.value)}
                            disabled={enviando}
                            className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono text-sm font-normal"
                          />
                        </label>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <button
                          type="submit"
                          disabled={enviando || expediente.pago.mediosPagoActivos.length === 0}
                          className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
                        >
                          {enviando ? "Enviando..." : "Enviar comprobante a Tesorería"}
                        </button>
                    <Link
                      to={`/consulta/${encodeURIComponent(expediente.cut)}`}
                      className="text-xs font-semibold text-blue-700 hover:underline"
                    >
                      Ver detalle completo del expediente →
                    </Link>
                  </div>
                </form>
                  );
                })()
              )}
            </div>
          )}
        </section>

        {/* Canales de pago habilitados */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Medios de pago habilitados
              </h2>
              <p className="text-sm text-slate-600">
                Canales autorizados por el instituto para abonar derechos de tramitación del TUPA.
              </p>
            </div>
            <Link to="/tupa" className="text-xs font-semibold text-blue-700 hover:underline">
              Consultar tasas en el TUPA →
            </Link>
          </div>

          {errorMedios && (
            <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              {errorMedios}
            </p>
          )}

          {cargandoMedios ? (
            <p className="text-sm text-slate-500">Cargando medios de pago...</p>
          ) : medios.length === 0 ? (
            <p className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              Aún no hay medios de pago habilitados en línea. Acércate a la Oficina de Tesorería del instituto indicando tu código CUT.
            </p>
          ) : (
            <div className="grid gap-4 md:grid-cols-3">
              {medios.map((mp) => (
                <article key={mp.codigo} className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900">{mp.nombre}</h3>
                    <span className="rounded-full bg-blue-100 px-2.5 py-0.5 font-mono text-[11px] font-bold text-blue-900">
                      {mp.codigo}
                    </span>
                  </div>
                  {mp.beneficiario && (
                    <p className="text-slate-700">
                      <span className="font-semibold">Beneficiario:</span> {mp.beneficiario}
                    </p>
                  )}
                  {mp.entidadFinanciera && (
                    <p className="text-slate-700">
                      <span className="font-semibold">Entidad / Canal:</span> {mp.entidadFinanciera}
                    </p>
                  )}
                  {mp.numeroCuentaODestino && (
                    <p className="text-slate-700">
                      <span className="font-semibold">Cuenta / Destino:</span> {mp.numeroCuentaODestino}
                    </p>
                  )}
                  {mp.instrucciones && (
                    <p className="border-t border-slate-200 pt-2 text-slate-600">{mp.instrucciones}</p>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>

        {/* Acceso interno */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="text-xs text-slate-600">
            <p className="text-sm font-bold text-slate-900">
              ¿Eres el Tesorero o Administrador institucional?
            </p>
            <p className="mt-0.5">
              {esOperadorCaja
                ? "Tu cuenta tiene acceso habilitado al módulo de Tesorería y Caja para validar comprobantes, configurar medios de pago y definir tarifas."
                : "La validación oficial de recibos y la administración de medios de pago/tarifas corresponden exclusivamente al Tesorero y al Administrador con sesión iniciada."}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            {esOperadorCaja ? (
              <>
                <Link
                  to="/administracion/tesoreria/caja"
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800"
                >
                  Abrir Caja y Pagos
                </Link>
                <Link
                  to="/administracion/tesoreria"
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  Configurar Medios y Tarifas
                </Link>
              </>
            ) : (
              <Link
                to="/login"
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                Iniciar sesión institucional
              </Link>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
