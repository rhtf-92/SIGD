import { useCallback, useEffect, useMemo, useState } from "react";
import AdminPageHeader from "../../components/administracion/AdminPageHeader";
import {
  actualizarMedioPagoAdmin,
  configurarAreaSubdireccionAdmin,
  configurarTarifaAdmin,
  listarMediosPagoAdmin,
  listarTarifasAdmin,
  mensajeErrorTesoreria,
  obtenerConfiguracionFlujoAdmin,
} from "../../services/tesoreriaService";
import type {
  ConfiguracionFlujoDto,
  MedioPagoDto,
  TarifaTramiteDto,
} from "../../types/tesoreria";

interface EdicionMedio {
  nombre: string;
  activo: boolean;
  beneficiario: string;
  entidadFinanciera: string;
  numeroCuentaODestino: string;
  instrucciones: string;
}

interface EdicionTarifa {
  monto: string;
  esGratuito: boolean;
  observacion: string;
}

export default function TesoreriaConfigPage() {
  const [medios, setMedios] = useState<MedioPagoDto[]>([]);
  const [edicionesMedios, setEdicionesMedios] = useState<Record<string, EdicionMedio>>({});
  const [tarifas, setTarifas] = useState<TarifaTramiteDto[]>([]);
  const [edicionesTarifas, setEdicionesTarifas] = useState<Record<string, EdicionTarifa>>({});
  const [flujo, setFlujo] = useState<ConfiguracionFlujoDto | null>(null);
  const [areaSubdirSeleccionada, setAreaSubdirSeleccionada] = useState<string>("");
  const [busquedaTarifa, setBusquedaTarifa] = useState("");
  const [cargando, setCargando] = useState(true);
  const [guardandoId, setGuardandoId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [mensaje, setMensaje] = useState("");

  const cargarTodo = useCallback(async () => {
    setCargando(true);
    setError("");
    try {
      const [listaMedios, listaTarifas, configFlujo] = await Promise.all([
        listarMediosPagoAdmin(),
        listarTarifasAdmin(),
        obtenerConfiguracionFlujoAdmin(),
      ]);
      setMedios(listaMedios);
      const mapMedios: Record<string, EdicionMedio> = {};
      for (const m of listaMedios) {
        mapMedios[m.codigo] = {
          nombre: m.nombre,
          activo: m.activo,
          beneficiario: m.beneficiario ?? "",
          entidadFinanciera: m.entidadFinanciera ?? "",
          numeroCuentaODestino: m.numeroCuentaODestino ?? "",
          instrucciones: m.instrucciones ?? "",
        };
      }
      setEdicionesMedios(mapMedios);

      setTarifas(listaTarifas);
      const mapTarifas: Record<string, EdicionTarifa> = {};
      for (const t of listaTarifas) {
        mapTarifas[t.tramiteVersionId] = {
          monto: String(t.montoEfectivo.toFixed(2)),
          esGratuito: t.esGratuito,
          observacion: t.observacion ?? "",
        };
      }
      setEdicionesTarifas(mapTarifas);

      setFlujo(configFlujo);
      setAreaSubdirSeleccionada(configFlujo.areaId ?? "");
    } catch (err) {
      setError(mensajeErrorTesoreria(err));
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    void cargarTodo();
  }, [cargarTodo]);

  const tarifasFiltradas = useMemo(() => {
    const q = busquedaTarifa.trim().toLowerCase();
    if (!q) return tarifas;
    return tarifas.filter(
      (t) =>
        t.codigo.toLowerCase().includes(q) ||
        t.denominacion.toLowerCase().includes(q) ||
        t.rubro.toLowerCase().includes(q),
    );
  }, [tarifas, busquedaTarifa]);

  async function guardarMedio(codigo: string) {
    const ed = edicionesMedios[codigo];
    if (!ed) return;
    setError("");
    setMensaje("");
    setGuardandoId(`medio-${codigo}`);
    try {
      const actualizado = await actualizarMedioPagoAdmin(codigo, {
        nombre: ed.nombre.trim(),
        activo: ed.activo,
        beneficiario: ed.beneficiario.trim() || null,
        entidadFinanciera: ed.entidadFinanciera.trim() || null,
        numeroCuentaODestino: ed.numeroCuentaODestino.trim() || null,
        instrucciones: ed.instrucciones.trim() || null,
      });
      setMedios((prev) => prev.map((m) => (m.codigo === codigo ? actualizado : m)));
      setEdicionesMedios((prev) => ({
        ...prev,
        [codigo]: {
          nombre: actualizado.nombre,
          activo: actualizado.activo,
          beneficiario: actualizado.beneficiario ?? "",
          entidadFinanciera: actualizado.entidadFinanciera ?? "",
          numeroCuentaODestino: actualizado.numeroCuentaODestino ?? "",
          instrucciones: actualizado.instrucciones ?? "",
        },
      }));
      setMensaje(`Medio de pago ${actualizado.codigo} actualizado correctamente.`);
    } catch (err) {
      setError(mensajeErrorTesoreria(err));
    } finally {
      setGuardandoId(null);
    }
  }

  async function guardarTarifa(tramiteVersionId: string) {
    const ed = edicionesTarifas[tramiteVersionId];
    if (!ed) return;
    const montoNum = ed.esGratuito ? 0 : Number(ed.monto);
    if (!Number.isFinite(montoNum) || montoNum < 0) {
      setError("Ingrese un monto válido mayor o igual a 0.00.");
      return;
    }
    setError("");
    setMensaje("");
    setGuardandoId(`tarifa-${tramiteVersionId}`);
    try {
      const actualizada = await configurarTarifaAdmin(tramiteVersionId, {
        monto: montoNum,
        esGratuito: ed.esGratuito,
        observacion: ed.observacion.trim() || null,
      });
      setTarifas((prev) =>
        prev.map((t) => (t.tramiteVersionId === tramiteVersionId ? actualizada : t)),
      );
      setMensaje(`Tarifa del trámite ${actualizada.codigo} guardada (S/ ${actualizada.montoEfectivo.toFixed(2)}).`);
    } catch (err) {
      setError(mensajeErrorTesoreria(err));
    } finally {
      setGuardandoId(null);
    }
  }

  async function guardarSubdireccion() {
    setError("");
    setMensaje("");
    setGuardandoId("subdireccion");
    try {
      const nuevoFlujo = await configurarAreaSubdireccionAdmin(areaSubdirSeleccionada || null);
      setFlujo(nuevoFlujo);
      setAreaSubdirSeleccionada(nuevoFlujo.areaId ?? "");
      setMensaje("Área de Subdirección para el flujo de derivación actualizada.");
    } catch (err) {
      setError(mensajeErrorTesoreria(err));
    } finally {
      setGuardandoId(null);
    }
  }

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <AdminPageHeader
        title="Tesorería: Medios de Pago y Tarifas"
        description="Configura medios de pago (CAJA, BANCO, YAPE), a quién y cómo se paga, montos por trámite TUPA y el área de Subdirección."
      />

      <section className="mx-auto max-w-7xl space-y-8 px-6 py-8">
        {error && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </p>
        )}
        {mensaje && (
          <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
            {mensaje}
          </p>
        )}

        {cargando ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
            Cargando configuración de Tesorería...
          </div>
        ) : (
          <>
            {/* 1. Medios de Pago Configurables */}
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="text-lg font-bold text-slate-900">
                1. Medios de Pago Configurables
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Define a quién y cómo se paga en cada canal. CAJA, BANCO y YAPE inician desactivados hasta que Administración cargue sus datos y los active.
              </p>

              <div className="mt-5 grid gap-5 lg:grid-cols-3">
                {medios.map((medio) => {
                  const ed = edicionesMedios[medio.codigo];
                  if (!ed) return null;
                  const ocupado = guardandoId === `medio-${medio.codigo}`;
                  const sinDatos =
                    !ed.beneficiario.trim() &&
                    !ed.entidadFinanciera.trim() &&
                    !ed.numeroCuentaODestino.trim() &&
                    !ed.instrucciones.trim();
                  return (
                    <article
                      key={medio.codigo}
                      className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50 p-4"
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-sm font-bold text-blue-800">
                            {medio.codigo}
                          </span>
                          <label className="inline-flex items-center gap-2 text-xs font-semibold">
                            <input
                              type="checkbox"
                              aria-label={`Activar medio ${medio.codigo}`}
                              checked={ed.activo}
                              onChange={(e) =>
                                setEdicionesMedios((prev) => ({
                                  ...prev,
                                  [medio.codigo]: { ...ed, activo: e.target.checked },
                                }))
                              }
                            />
                            <span
                              className={`rounded-full px-2.5 py-0.5 ${
                                ed.activo
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-slate-200 text-slate-700"
                              }`}
                            >
                              {ed.activo ? "Activo" : "Desactivado"}
                            </span>
                          </label>
                        </div>

                        {sinDatos && (
                          <p className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800">
                            Sin datos configurados aún. Complete los campos antes de activar este canal.
                          </p>
                        )}

                        <div>
                          <label className="block text-xs font-semibold text-slate-700">
                            Nombre visible
                            <input
                              type="text"
                              value={ed.nombre}
                              onChange={(e) =>
                                setEdicionesMedios((prev) => ({
                                  ...prev,
                                  [medio.codigo]: { ...ed, nombre: e.target.value },
                                }))
                              }
                              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                            />
                          </label>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-slate-700">
                            Beneficiario (a quién se paga)
                            <input
                              type="text"
                              value={ed.beneficiario}
                              onChange={(e) =>
                                setEdicionesMedios((prev) => ({
                                  ...prev,
                                  [medio.codigo]: { ...ed, beneficiario: e.target.value },
                                }))
                              }
                              placeholder="Razón social o unidad receptora"
                              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                            />
                          </label>
                        </div>

                        <div className="grid gap-2 sm:grid-cols-2">
                          <label className="block text-xs font-semibold text-slate-700">
                            Entidad
                            <input
                              type="text"
                              value={ed.entidadFinanciera}
                              onChange={(e) =>
                                setEdicionesMedios((prev) => ({
                                  ...prev,
                                  [medio.codigo]: { ...ed, entidadFinanciera: e.target.value },
                                }))
                              }
                              placeholder="Banco, billetera o ventanilla"
                              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                            />
                          </label>
                          <label className="block text-xs font-semibold text-slate-700">
                            Cuenta / Número destino
                            <input
                              type="text"
                              value={ed.numeroCuentaODestino}
                              onChange={(e) =>
                                setEdicionesMedios((prev) => ({
                                  ...prev,
                                  [medio.codigo]: { ...ed, numeroCuentaODestino: e.target.value },
                                }))
                              }
                              placeholder="N° cuenta o celular"
                              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                            />
                          </label>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-slate-700">
                            Instrucciones (cómo se paga)
                            <textarea
                              rows={3}
                              value={ed.instrucciones}
                              onChange={(e) =>
                                setEdicionesMedios((prev) => ({
                                  ...prev,
                                  [medio.codigo]: { ...ed, instrucciones: e.target.value },
                                }))
                              }
                              placeholder="Indicaciones para realizar el pago y presentar comprobante"
                              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                            />
                          </label>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={ocupado}
                        onClick={() => void guardarMedio(medio.codigo)}
                        className="mt-4 w-full rounded-lg bg-blue-700 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                      >
                        {ocupado ? "Guardando..." : `Guardar ${medio.codigo}`}
                      </button>
                    </article>
                  );
                })}
              </div>
            </section>

            {/* 2. Configuración de Subdirección en el flujo */}
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="text-lg font-bold text-slate-900">
                2. Unidad de Subdirección en el Flujo de Derivación
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                {flujo?.descripcion ??
                  "Asigna el área del organigrama institucional correspondiente a Subdirección (Mesa de Partes → Subdirección → Área)."}
              </p>

              <div className="mt-4 flex flex-wrap items-end gap-3">
                <label className="min-w-[20rem] flex-1 text-xs font-semibold text-slate-700">
                  Área asignada como Subdirección
                  <select
                    aria-label="Área asignada como Subdirección"
                    value={areaSubdirSeleccionada}
                    onChange={(e) => setAreaSubdirSeleccionada(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">-- Sin asignar (pendiente de configurar) --</option>
                    {(flujo?.areasDisponibles ?? []).map((area) => (
                      <option key={area.areaId} value={area.areaId}>
                        {area.codigo} — {area.nombre}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  disabled={guardandoId === "subdireccion"}
                  onClick={() => void guardarSubdireccion()}
                  className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                >
                  {guardandoId === "subdireccion" ? "Guardando..." : "Guardar Subdirección"}
                </button>
              </div>
            </section>

            {/* 3. Tarifas por Trámite TUPA */}
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">
                    3. Tarifas Vigentes por Trámite TUPA
                  </h2>
                  <p className="mt-1 text-sm text-slate-600">
                    El monto configurado aquí se usa al final del wizard, en Caja y en la Consulta Pública.
                  </p>
                </div>
                <input
                  type="search"
                  aria-label="Buscar trámite por código o nombre"
                  placeholder="Filtrar por código o trámite..."
                  value={busquedaTarifa}
                  onChange={(e) => setBusquedaTarifa(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm sm:w-72"
                />
              </div>

              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[48rem] border-collapse text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-600">
                    <tr>
                      <th className="p-3">Código</th>
                      <th className="p-3">Trámite</th>
                      <th className="p-3">TUPA ref.</th>
                      <th className="p-3">Monto (S/)</th>
                      <th className="p-3">Gratuito</th>
                      <th className="p-3">Acción</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tarifasFiltradas.map((t) => {
                      const ed = edicionesTarifas[t.tramiteVersionId];
                      if (!ed) return null;
                      const ocupado = guardandoId === `tarifa-${t.tramiteVersionId}`;
                      return (
                        <tr key={t.tramiteVersionId} className="border-t border-slate-100">
                          <td className="p-3 font-mono text-xs">{t.codigo}</td>
                          <td className="p-3">
                            <p className="font-semibold text-slate-900">{t.denominacion}</p>
                            <p className="text-xs text-slate-500">{t.rubro}</p>
                          </td>
                          <td className="p-3 font-mono text-xs text-slate-600">
                            {t.montoTupa !== null ? `S/ ${t.montoTupa.toFixed(2)}` : t.derechoTexto || "0.00"}
                          </td>
                          <td className="p-3">
                            <input
                              type="number"
                              min={0}
                              step="0.50"
                              aria-label={`Monto para ${t.codigo}`}
                              disabled={ed.esGratuito || ocupado}
                              value={ed.esGratuito ? "0.00" : ed.monto}
                              onChange={(e) =>
                                setEdicionesTarifas((prev) => ({
                                  ...prev,
                                  [t.tramiteVersionId]: { ...ed, monto: e.target.value },
                                }))
                              }
                              className="w-28 rounded-lg border border-slate-300 px-2.5 py-1 font-mono text-sm disabled:bg-slate-100"
                            />
                          </td>
                          <td className="p-3">
                            <input
                              type="checkbox"
                              aria-label={`Gratuito para ${t.codigo}`}
                              checked={ed.esGratuito}
                              disabled={ocupado}
                              onChange={(e) =>
                                setEdicionesTarifas((prev) => ({
                                  ...prev,
                                  [t.tramiteVersionId]: {
                                    ...ed,
                                    esGratuito: e.target.checked,
                                    monto: e.target.checked ? "0.00" : ed.monto,
                                  },
                                }))
                              }
                            />
                          </td>
                          <td className="p-3">
                            <button
                              type="button"
                              disabled={ocupado}
                              onClick={() => void guardarTarifa(t.tramiteVersionId)}
                              className="rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                            >
                              {ocupado ? "Guardando..." : "Guardar"}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </section>
    </main>
  );
}
