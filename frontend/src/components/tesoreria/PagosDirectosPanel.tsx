import { useEffect, useState } from 'react';
import { tesGet, tesPost, type OrdenFinanciera } from '../../services/tesoreriaService';

interface ConceptoPagoDirecto {
  codigo: string;
  categoriaVisible: string;
  areaResponsable: string;
  tarifaFija: string | null;
  tarifaVisible: string;
  unidadCobro: string;
  requiereVerificacionBiblioteca: boolean;
  admiteVinculoExpediente: boolean;
  descripcion: string;
}

export interface RegistroPagoDirectoUI {
  pago_directo_id: string;
  orden_id: string;
  orden_codigo: string;
  concepto: string;
  tipo_tramite_codigo: string;
  expediente_vinculado_id: string | null;
  expediente_vinculado_cut: string | null;
  solicitante_documento: string;
  solicitante_nombre: string;
  cantidad: string;
  importe_unitario: string;
  importe_total: string;
  dias_retraso_verificados: number | null;
  sustento: string | null;
  estado_pago: string;
  pago_id: string | null;
  numero_recibo: string | null;
  referencia: string | null;
  documento_id: string | null;
  entregado_en: string | null;
  observacion_entrega: string | null;
  es_prueba_controlada?: boolean;
  creado_en: string;
}

export interface PagosDirectosPanelProps {
  puedeCobrar: boolean;
  onCobrarOrden: (orden: OrdenFinanciera) => void;
  onVerComprobante: (orden: OrdenFinanciera) => void;
  onVerOperacion: (ordenId: string) => void;
  onAbrirDocumento: (endpoint: string, nombre: string) => void;
  refreshSignal: number;
}

const inputCls = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const btnPrimary = 'rounded-lg bg-[#006EC7] px-4 py-2 text-sm font-semibold text-white hover:bg-[#005294] disabled:opacity-50 cursor-pointer';
const cardCls = 'rounded-xl border border-slate-200 bg-white p-5 shadow-sm';
const fmtFecha = (value: string) =>
  new Intl.DateTimeFormat('es-PE', { timeZone: 'America/Lima', dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));

export function PagosDirectosPanel({
  puedeCobrar,
  onCobrarOrden,
  onVerComprobante,
  onVerOperacion,
  onAbrirDocumento,
  refreshSignal,
}: PagosDirectosPanelProps) {
  const [conceptos, setConceptos] = useState<ConceptoPagoDirecto[]>([]);
  const [registros, setRegistros] = useState<RegistroPagoDirectoUI[]>([]);
  const [buscar, setBuscar] = useState('');
  const [codigo, setCodigo] = useState('');
  const [documento, setDocumento] = useState('');
  const [nombre, setNombre] = useState('');
  const [cantidad, setCantidad] = useState('1');
  const [diasRetraso, setDiasRetraso] = useState('1');
  const [sustentoBib, setSustentoBib] = useState('');
  const [cutVinculado, setCutVinculado] = useState('');
  const [obsEntregaMap, setObsEntregaMap] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let activo = true;
    Promise.all([
      tesGet<{ conceptos: ConceptoPagoDirecto[] }>('/pagos-directos/catalogo'),
      tesGet<{ pagosDirectos: RegistroPagoDirectoUI[] }>(
        `/pagos-directos?limite=80${buscar.trim() ? `&buscar=${encodeURIComponent(buscar.trim())}` : ''}`,
      ),
    ])
      .then(([cat, lista]) => {
        if (!activo) return;
        setConceptos(cat.conceptos ?? []);
        setRegistros(lista.pagosDirectos ?? []);
      })
      .catch((e) => {
        if (activo) setError(e instanceof Error ? e.message : 'No se pudo cargar Pagos Directos en Caja.');
      });
    return () => {
      activo = false;
    };
  }, [buscar, version, refreshSignal]);

  const conceptoSeleccionado = conceptos.find((c) => c.codigo === codigo) ?? null;
  const esBiblioteca = conceptoSeleccionado?.codigo === 'SUZ26-067';

  const registrarLiquidacion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !codigo) return;
    setBusy(true);
    setError('');
    setAviso('');
    try {
      const payload: Record<string, unknown> = {
        codigoProcedimiento: codigo,
        solicitanteDocumento: documento.trim(),
        solicitanteNombre: nombre.trim(),
      };
      if (esBiblioteca) {
        payload.diasRetrasoVerificados = Number(diasRetraso);
        payload.sustentoBiblioteca = sustentoBib.trim();
      } else {
        payload.cantidad = Number(cantidad || '1');
      }
      if (cutVinculado.trim()) {
        payload.expedienteVinculadoCut = cutVinculado.trim().toUpperCase();
      }

      const resp = await tesPost<{
        orden: { ordenId: string; codigo: string; importe: string; concepto: string };
      }>('/pagos-directos', payload);

      setAviso(
        `Orden de pago directo ${resp.orden.codigo} generada por S/ ${resp.orden.importe} sin crear FUT ni expediente innecesario.`,
      );
      setDocumento('');
      setNombre('');
      setCantidad('1');
      setDiasRetraso('1');
      setSustentoBib('');
      setCutVinculado('');
      setVersion((v) => v + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo registrar la orden de pago directo.');
    } finally {
      setBusy(false);
    }
  };

  const registrarEntrega = async (reg: RegistroPagoDirectoUI) => {
    if (busy) return;
    setBusy(true);
    setError('');
    setAviso('');
    try {
      await tesPost(`/pagos-directos/${reg.pago_directo_id}/entrega`, {
        observacion: obsEntregaMap[reg.pago_directo_id]?.trim() || 'Bien o servicio entregado en ventanilla contra comprobante verificado.',
      });
      setAviso(`Entrega registrada para ${reg.orden_codigo} (${reg.tipo_tramite_codigo}).`);
      setVersion((v) => v + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo registrar la entrega.');
    } finally {
      setBusy(false);
    }
  };

  const toOrdenFinanciera = (r: RegistroPagoDirectoUI): OrdenFinanciera => ({
    id: r.orden_id,
    codigo: r.orden_codigo,
    importe: r.importe_total,
    moneda: 'PEN',
    tipo_tramite_id: r.tipo_tramite_codigo,
    denominacion: r.concepto,
    concepto: r.concepto,
    procedimiento: `${r.tipo_tramite_codigo} · ${r.concepto}`,
    creado_en: r.creado_en,
    cut: r.expediente_vinculado_cut ?? undefined,
    nombre_solicitante: r.solicitante_nombre,
    documento_solicitante: r.solicitante_documento,
    pago_id: r.pago_id ?? undefined,
    referencia: (r.referencia ?? r.numero_recibo) ?? undefined,
    estado_pago: r.estado_pago === 'PENDIENTE_CAJA' ? undefined : r.estado_pago,
    documento_id: r.documento_id ?? undefined,
    devoluciones: [],
  });

  return (
    <div className="space-y-5">
      <section className={cardCls}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">Liquidación de Pagos Directos en Caja (sin FUT ni expediente innecesario)</h2>
            <p className="mt-1 text-xs text-slate-600">
              Para los 10 conceptos TUPA de atención directa en Caja (formatos, protectores, medalla, caligrafiado, guía, ceremonia y demora de libro en Biblioteca).
              Opcionalmente puede vincular un expediente existente (ej. titulación) evitando cobros duplicados.
            </p>
          </div>
        </div>

        {error && <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {aviso && <p role="status" className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{aviso}</p>}

        <form onSubmit={registrarLiquidacion} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="block space-y-1 text-sm text-slate-700 sm:col-span-2 lg:col-span-3">
            <span className="font-semibold">Concepto TUPA de pago directo</span>
            <select
              className={inputCls}
              value={codigo}
              onChange={(e) => setCodigo(e.target.value)}
              required
            >
              <option value="">Seleccione concepto autorizado...</option>
              {conceptos.map((c) => (
                <option key={c.codigo} value={c.codigo}>
                  {c.codigo} — {c.descripcion} ({c.tarifaVisible} {c.unidadCobro})
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1 text-sm text-slate-700">
            <span className="font-semibold">DNI / RUC del solicitante</span>
            <input
              className={inputCls}
              value={documento}
              onChange={(e) => setDocumento(e.target.value)}
              placeholder="Ej. 76543210"
              minLength={8}
              maxLength={20}
              required
            />
          </label>

          <label className="block space-y-1 text-sm text-slate-700">
            <span className="font-semibold">Nombre completo / Razón social</span>
            <input
              className={inputCls}
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              placeholder="Nombres y apellidos"
              minLength={3}
              required
            />
          </label>

          {esBiblioteca ? (
            <>
              <label className="block space-y-1 text-sm text-slate-700">
                <span className="font-semibold text-amber-900">Días de retraso verificados (Biblioteca / ADM)</span>
                <input
                  type="number"
                  min={1}
                  max={365}
                  className={inputCls}
                  value={diasRetraso}
                  onChange={(e) => setDiasRetraso(e.target.value)}
                  required
                />
              </label>
              <label className="block space-y-1 text-sm text-slate-700 sm:col-span-2">
                <span className="font-semibold text-amber-900">Sustento / Ficha de verificación de Biblioteca o ADM</span>
                <input
                  className={inputCls}
                  value={sustentoBib}
                  onChange={(e) => setSustentoBib(e.target.value)}
                  placeholder="Ej. Registro de préstamo Biblioteca N.° 045-2026 — 3 días de demora verificados"
                  minLength={5}
                  required
                />
              </label>
            </>
          ) : (
            <label className="block space-y-1 text-sm text-slate-700">
              <span className="font-semibold">Cantidad</span>
              <input
                type="number"
                min={1}
                max={100}
                className={inputCls}
                value={cantidad}
                onChange={(e) => setCantidad(e.target.value)}
                required
              />
            </label>
          )}

          <label className="block space-y-1 text-sm text-slate-700">
            <span className="font-semibold">Vincular a expediente existente (CUT opcional)</span>
            <input
              className={inputCls}
              value={cutVinculado}
              onChange={(e) => setCutVinculado(e.target.value)}
              placeholder="Ej. EXP-2026-000015 (opcional)"
            />
          </label>

          <div className="flex items-end sm:col-span-2">
            <button type="submit" disabled={busy || !codigo} className={btnPrimary}>
              {busy ? 'Generando orden...' : 'Generar Orden de Pago Directo'}
            </button>
            {conceptoSeleccionado?.tarifaFija && (
              <span className="ml-3 text-sm font-bold text-slate-800">
                Total estimado: S/{' '}
                {(
                  Number(conceptoSeleccionado.tarifaFija) *
                  Number(esBiblioteca ? diasRetraso || 1 : cantidad || 1)
                ).toFixed(2)}
              </span>
            )}
          </div>
        </form>
      </section>

      <section className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-bold text-slate-900">Operaciones de Pago Directo en Caja ({registros.length})</h3>
          <input
            className={`${inputCls} sm:w-80`}
            placeholder="Buscar por DNI, nombre, orden, código o CUT"
            value={buscar}
            onChange={(e) => setBuscar(e.target.value)}
          />
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-slate-600">
                <th className="p-2">Orden / Concepto</th>
                <th className="p-2">Solicitante</th>
                <th className="p-2">Cant. / Importe</th>
                <th className="p-2">Estado Caja</th>
                <th className="p-2">Entrega bien/servicio</th>
                <th className="p-2">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {registros.map((r) => {
                const pagado = r.estado_pago === 'VERIFICADO' || r.estado_pago === 'PAGADO';
                const ordenObj = toOrdenFinanciera(r);
                return (
                  <tr key={r.pago_directo_id} className="border-b border-slate-100 align-top">
                    <td className="p-2">
                      <span className="font-mono font-bold text-slate-900 block">{r.orden_codigo}</span>
                      <span className="text-slate-700 block">{r.tipo_tramite_codigo} · {r.concepto}</span>
                      {r.expediente_vinculado_cut && (
                        <span className="inline-block mt-0.5 rounded bg-blue-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-blue-800">
                          Vinculado: {r.expediente_vinculado_cut}
                        </span>
                      )}
                      {r.es_prueba_controlada && (
                        <span className="ml-1 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                          PRUEBA CONTROLADA
                        </span>
                      )}
                      <span className="block text-[11px] text-slate-500">{fmtFecha(r.creado_en)}</span>
                    </td>
                    <td className="p-2">
                      <span className="font-semibold text-slate-900 block">{r.solicitante_nombre}</span>
                      <span className="font-mono text-xs text-slate-600">Doc: {r.solicitante_documento}</span>
                    </td>
                    <td className="p-2 whitespace-nowrap">
                      <span className="font-bold text-slate-900 block">S/ {r.importe_total}</span>
                      <span className="text-xs text-slate-500">
                        {r.dias_retraso_verificados
                          ? `${r.dias_retraso_verificados} día(s) × S/ ${r.importe_unitario}`
                          : `${r.cantidad} × S/ ${r.importe_unitario}`}
                      </span>
                    </td>
                    <td className="p-2">
                      <span
                        className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${
                          pagado
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {pagado ? 'PAGADO / VERIFICADO' : 'PENDIENTE CAJA'}
                      </span>
                      {r.numero_recibo && <span className="block mt-1 font-mono text-[11px] text-slate-600">{r.numero_recibo}</span>}
                    </td>
                    <td className="p-2">
                      {r.entregado_en ? (
                        <div>
                          <span className="inline-block rounded-full bg-indigo-100 px-2 py-0.5 text-xs font-bold text-indigo-800">
                            ENTREGADO
                          </span>
                          <span className="block text-[11px] text-slate-500 mt-0.5">{fmtFecha(r.entregado_en)}</span>
                        </div>
                      ) : pagado ? (
                        <div className="space-y-1">
                          <input
                            type="text"
                            placeholder="Obs. entrega..."
                            value={obsEntregaMap[r.pago_directo_id] ?? ''}
                            onChange={(e) =>
                              setObsEntregaMap((prev) => ({ ...prev, [r.pago_directo_id]: e.target.value }))
                            }
                            className="w-36 rounded border border-slate-300 px-2 py-1 text-xs"
                          />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void registrarEntrega(r)}
                            className="block rounded bg-indigo-700 px-2.5 py-1 text-xs font-bold text-white hover:bg-indigo-800 cursor-pointer"
                          >
                            Registrar entrega
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">Requiere pago</span>
                      )}
                    </td>
                    <td className="p-2 whitespace-nowrap">
                      <div className="flex flex-col gap-1.5">
                        {!pagado && puedeCobrar && (
                          <button
                            type="button"
                            onClick={() => onCobrarOrden(ordenObj)}
                            className="rounded bg-[#006EC7] px-2.5 py-1 text-xs font-bold text-white hover:bg-[#005294] cursor-pointer"
                          >
                            💵 Cobrar en Caja
                          </button>
                        )}
                        {pagado && (
                          <>
                            <button
                              type="button"
                              onClick={() => onVerComprobante(ordenObj)}
                              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                            >
                              🧾 Comprobante 80 mm
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onAbrirDocumento(
                                  `/api/v1/tesoreria/ordenes/${encodeURIComponent(r.orden_id)}/comprobante/pdf?descargar=1`,
                                  `Comprobante_80mm_${r.orden_codigo}.pdf`,
                                )
                              }
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                            >
                              Descargar PDF
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => onVerOperacion(r.orden_id)}
                          className="text-left text-xs font-semibold text-[#006EC7] underline cursor-pointer"
                        >
                          Ver detalle / Orden PDF
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {registros.length === 0 && (
            <p className="py-4 text-sm text-slate-500">No existen registros de pagos directos que coincidan con el filtro.</p>
          )}
        </div>
      </section>
    </div>
  );
}
