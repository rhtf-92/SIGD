import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { apiClient } from "../../api/client";
import AdminPageHeader from "../../components/administracion/AdminPageHeader";
import {
  avanzarExpediente,
  buscarExpediente,
  mensajeDeErrorAtencion,
  obtenerTrazabilidad,
  type ExpedienteAtencion,
  type MovimientoAtencion,
} from "../../services/atencionService";
import { useAuthStore } from "../../stores/authStore";
import type { ExpedienteSGD } from "../../types/expediente";

const EVENTOS_OCULTOS = ["FIRMA"];

const ROLES_FIRMANTES = new Set(["ADMINISTRADOR", "DIRECTOR", "SECRETARIO", "ESPECIALISTA"]);

const RESUMENES_RAPIDOS = [
  "Requisitos conformes",
  "Se deriva para evaluación",
  "Revisión técnica conforme",
  "Enviado a firma digital con DNIe",
  "Cierre y archivo del expediente",
] as const;

export default function AtencionPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { usuario } = useAuthStore();
  const cutInicial = (searchParams.get("cut") ?? "").trim().toUpperCase();

  const [cut, setCut] = useState(cutInicial);
  const [expediente, setExpediente] = useState<ExpedienteAtencion | null>(null);
  const [expedientesRecientes, setExpedientesRecientes] = useState<ExpedienteSGD[]>([]);
  const [movimientos, setMovimientos] = useState<MovimientoAtencion[]>([]);
  const [resumen, setResumen] = useState("");
  const [error, setError] = useState("");
  const [mensaje, setMensaje] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const cargar = useCallback(async (valorCut: string) => {
    const exp = await buscarExpediente(valorCut);
    setExpediente(exp);
    setMovimientos(await obtenerTrazabilidad(exp.expedienteId));
  }, []);

  const cargarRecientes = useCallback(async () => {
    try {
      const { data } = await apiClient.get<ExpedienteSGD[]>("/api/v1/expedientes");
      if (Array.isArray(data)) {
        setExpedientesRecientes(data.slice(0, 8));
      }
    } catch {
      setExpedientesRecientes([]);
    }
  }, []);

  useEffect(() => {
    void cargarRecientes();
  }, [cargarRecientes]);

  useEffect(() => {
    if (!cutInicial) return;
    setCut(cutInicial);
    setError("");
    setOcupado(true);
    void cargar(cutInicial)
      .catch((e) => setError(mensajeDeErrorAtencion(e)))
      .finally(() => setOcupado(false));
  }, [cutInicial, cargar]);

  async function buscar(cutObjetivo?: string) {
    const limpio = (cutObjetivo ?? cut).trim().toUpperCase();
    if (!limpio) return;
    setCut(limpio);
    setSearchParams({ cut: limpio });
    setError("");
    setMensaje("");
    setExpediente(null);
    setMovimientos([]);
    setOcupado(true);
    try {
      await cargar(limpio);
    } catch (e) {
      setError(mensajeDeErrorAtencion(e));
    } finally {
      setOcupado(false);
    }
  }

  async function avanzar(evento: string) {
    if (!expediente) return;
    if (resumen.trim().length < 3) {
      setError("Escriba o elija un resumen de la actuación (mínimo 3 caracteres).");
      return;
    }
    setError("");
    setMensaje("");
    setOcupado(true);
    try {
      await avanzarExpediente(expediente.expedienteId, evento, resumen.trim());
      setResumen("");
      await cargar(expediente.cut);
      await cargarRecientes();
      setMensaje("Movimiento registrado.");
    } catch (e) {
      setError(mensajeDeErrorAtencion(e));
    } finally {
      setOcupado(false);
    }
  }

  const visibles = expediente?.transiciones.filter((t) => !EVENTOS_OCULTOS.includes(t.evento)) ?? [];
  const firmaPendiente =
    expediente?.estado === "EN_FIRMA" ||
    (expediente?.transiciones.some((t) => t.evento === "FIRMA") ?? false);
  const puedeFirmar = Boolean(usuario?.rol && ROLES_FIRMANTES.has(usuario.rol));

  const expedienteMeta = expedientesRecientes.find(
    (item) => item.codigoExpediente === expediente?.cut,
  );
  const asuntoParaFirma =
    expedienteMeta?.asunto ??
    (expediente ? `Resolución o constancia del expediente ${expediente.cut}` : "");

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <AdminPageHeader
        title="Atencion de expedientes"
        description="Avance un expediente por su recorrido y revise la trazabilidad registrada en la base de datos."
      />
      <section className="mx-auto max-w-4xl px-6 py-8">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <div>
            <label className="mb-1.5 block text-sm font-semibold" htmlFor="cut-atencion">
              CUT del expediente
            </label>
            <div className="flex gap-3">
              <input
                id="cut-atencion"
                value={cut}
                onChange={(ev) => setCut(ev.target.value)}
                placeholder="EXP-2026-000001"
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-mono uppercase"
              />
              <button
                type="button"
                onClick={() => void buscar()}
                disabled={ocupado || !cut.trim()}
                className="rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
              >
                Buscar
              </button>
            </div>
          </div>

          {expedientesRecientes.length > 0 && (
            <div className="border-t border-slate-100 pt-3">
              <p className="mb-2 text-xs font-semibold text-slate-600">
                Expedientes recientes (clic para abrir):
              </p>
              <div className="flex flex-wrap gap-2">
                {expedientesRecientes.map((item) => {
                  const activo = expediente?.cut === item.codigoExpediente;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={ocupado}
                      onClick={() => void buscar(item.codigoExpediente)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                        activo
                          ? "border-blue-700 bg-blue-700 text-white"
                          : "border-slate-300 bg-slate-50 text-slate-800 hover:bg-blue-50"
                      }`}
                    >
                      <span className="font-mono">{item.codigoExpediente}</span> ·{" "}
                      <span className="font-normal">{item.estadoFlujo.replace(/_/g, " ")}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {error && (
          <p className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}
        {mensaje && (
          <p className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700" role="status">
            {mensaje}
          </p>
        )}

        {expediente && (
          <>
            <div className="mt-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-sm text-slate-500">Expediente</p>
                  <p className="font-mono text-lg font-bold">{expediente.cut}</p>
                  <p className="mt-1 text-sm">
                    Estado actual:{" "}
                    <span className="font-semibold">{expediente.estado.replace(/_/g, " ")}</span>
                  </p>
                </div>
                <Link
                  to="/expedientes"
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Ver en Bandeja / Derivar
                </Link>
              </div>

              {expediente.pago && (
                <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                  <span>
                    Tesorería ({expediente.pago.codigoOrden}):{" "}
                    <strong>{expediente.pago.estado.replace(/_/g, " ")}</strong> · S/{" "}
                    {expediente.pago.montoRequerido.toFixed(2)}
                  </span>
                  {(expediente.pago.estado === "PENDIENTE_PAGO" ||
                    expediente.pago.estado === "EN_VERIFICACION" ||
                    expediente.pago.estado === "RECHAZADO") && (
                    <p className="mt-1 text-amber-800 font-semibold">
                      El expediente no puede avanzar ni derivarse hasta validar el pago en{" "}
                      <Link to="/administracion/tesoreria/caja" className="underline">
                        Caja y Validación de Pagos
                      </Link>
                      .
                    </p>
                  )}
                </div>
              )}

              {visibles.length > 0 && (
                <div className="mt-4 space-y-2.5">
                  <label className="block text-sm font-semibold" htmlFor="resumen-atencion">
                    Resumen de la actuación
                  </label>
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Resúmenes rápidos">
                    {RESUMENES_RAPIDOS.map((texto) => (
                      <button
                        key={texto}
                        type="button"
                        disabled={ocupado}
                        onClick={() => setResumen(texto)}
                        className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                          resumen === texto
                            ? "border-blue-700 bg-blue-50 text-blue-900"
                            : "border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        + {texto}
                      </button>
                    ))}
                  </div>
                  <input
                    id="resumen-atencion"
                    value={resumen}
                    onChange={(ev) => setResumen(ev.target.value)}
                    placeholder="Selecciona un resumen rápido o escribe la actuación..."
                    maxLength={300}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                  />
                  <div className="mt-3 flex flex-wrap gap-2">
                    {visibles.map((t) => (
                      <button
                        key={t.evento}
                        type="button"
                        disabled={ocupado}
                        onClick={() => void avanzar(t.evento)}
                        className="rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                      >
                        {t.evento.replace(/_/g, " ")} → {t.estadoNuevo.replace(/_/g, " ")}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {firmaPendiente && (
                <div
                  className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-950"
                  role="status"
                >
                  <div>
                    <p className="font-bold">Expediente listo para Firma Digital con DNIe</p>
                    <p className="text-xs text-emerald-800 mt-0.5">
                      {puedeFirmar
                        ? "Continúa al módulo de Firma Digital para suscribir el PDF con tu lector USB e ingresar tu PIN de DNIe."
                        : "El expediente está en EN FIRMA. Inicia sesión con una cuenta de DIRECTOR, SECRETARIO, ESPECIALISTA o ADMINISTRADOR para firmarlo con DNIe."}
                    </p>
                  </div>
                  {puedeFirmar ? (
                    <Link
                      to={`/administracion/firma-dnie?cut=${encodeURIComponent(expediente.cut)}&asunto=${encodeURIComponent(asuntoParaFirma)}`}
                      className="shrink-0 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800"
                    >
                      Ir a Firma Digital con DNIe →
                    </Link>
                  ) : (
                    <Link
                      to="/login"
                      className="shrink-0 rounded-lg border border-emerald-700 bg-white px-4 py-2 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
                    >
                      Cambiar cuenta (/login)
                    </Link>
                  )}
                </div>
              )}
            </div>

            <div className="mt-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-lg font-bold">Trazabilidad</h2>
              {movimientos.length === 0 ? (
                <p className="mt-2 text-sm text-slate-500">Sin movimientos registrados todavía.</p>
              ) : (
                <ol className="mt-3 space-y-3">
                  {movimientos.map((m) => (
                    <li key={m.secuencia} className="rounded-lg border border-slate-200 p-3 text-sm">
                      <p className="font-semibold">
                        {m.secuencia}. {m.evento.replace(/_/g, " ")} → {m.estadoNuevo.replace(/_/g, " ")}
                      </p>
                      <p className="text-slate-600">
                        {new Date(m.fechaHora).toLocaleString("es-PE", { timeZone: "America/Lima" })} · {m.usuario ?? "—"}
                      </p>
                      {m.resumen && <p className="mt-1">{m.resumen}</p>}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </>
        )}
      </section>
    </main>
  );
}
