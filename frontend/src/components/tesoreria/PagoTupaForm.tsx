import { useMemo, useState, type FormEvent } from "react";

export interface TarifaTesoreria {
  id: string;
  version: string;
  codigo: string;
  variante: string;
  seccion: string;
  concepto: string;
  unidad: string;
  montoUnitario: string | null;
  modoImporte: "FIJO" | "CONTRACTUAL" | "REVISION";
  vigenteDesde: string;
  vigenteHasta: string | null;
  fuente: string;
  observacion: string | null;
}

export interface NuevoPagoFormulario {
  tarifaId: string;
  documentoPagador: string;
  nombrePagador: string;
  referenciaExpediente?: string;
  cantidad: number;
  importeUnitario?: string;
  referenciaContrato?: string;
  medioPago: "BANCO_NACION" | "TRANSFERENCIA" | "CAJA" | "OTRO";
  referenciaPago: string;
  fechaPago: string;
}

interface PagoTupaFormProps {
  tarifas: TarifaTesoreria[];
  guardando: boolean;
  onSubmit: (entrada: NuevoPagoFormulario) => Promise<boolean>;
}

function fechaLocal(): string {
  const hoy = new Date();
  return new Date(hoy.getTime() - hoy.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

function formatoSoles(importe: number): string {
  return new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN" }).format(importe);
}

export default function PagoTupaForm({ tarifas, guardando, onSubmit }: PagoTupaFormProps) {
  const [tarifaId, setTarifaId] = useState("");
  const [documentoPagador, setDocumentoPagador] = useState("");
  const [nombrePagador, setNombrePagador] = useState("");
  const [referenciaExpediente, setReferenciaExpediente] = useState("");
  const [cantidad, setCantidad] = useState("1");
  const [importeUnitario, setImporteUnitario] = useState("");
  const [referenciaContrato, setReferenciaContrato] = useState("");
  const [medioPago, setMedioPago] = useState<NuevoPagoFormulario["medioPago"]>("BANCO_NACION");
  const [referenciaPago, setReferenciaPago] = useState("");
  const [fechaPago, setFechaPago] = useState(fechaLocal);
  const [mensaje, setMensaje] = useState("");

  const tarifasRegistrables = useMemo(
    () => tarifas.filter((tarifa) => tarifa.modoImporte !== "REVISION"),
    [tarifas],
  );
  const tarifaSeleccionada = tarifasRegistrables.find((tarifa) => tarifa.id === tarifaId);
  const esContractual = tarifaSeleccionada?.modoImporte === "CONTRACTUAL";
  const importeCalculado = tarifaSeleccionada?.modoImporte === "FIJO"
    ? Number(tarifaSeleccionada.montoUnitario) * Number(cantidad || 0)
    : Number(importeUnitario || 0) * Number(cantidad || 0);

  async function guardar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMensaje("");
    const guardado = await onSubmit({
      tarifaId,
      documentoPagador: documentoPagador.trim(),
      nombrePagador: nombrePagador.trim(),
      ...(referenciaExpediente.trim() ? { referenciaExpediente: referenciaExpediente.trim() } : {}),
      cantidad: Number(cantidad),
      ...(esContractual ? { importeUnitario, referenciaContrato: referenciaContrato.trim() } : {}),
      medioPago,
      referenciaPago: referenciaPago.trim(),
      fechaPago,
    });
    if (guardado) {
      setDocumentoPagador("");
      setNombrePagador("");
      setReferenciaExpediente("");
      setCantidad("1");
      setImporteUnitario("");
      setReferenciaContrato("");
      setReferenciaPago("");
      setFechaPago(fechaLocal());
      setTarifaId("");
      setMensaje("Comprobante registrado. Queda pendiente de validación por Tesorería.");
    }
  }

  return (
    <form onSubmit={(event) => void guardar(event)} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="mb-5">
        <h2 className="text-xl font-bold text-slate-900">Registrar comprobante</h2>
        <p className="mt-1 text-sm leading-6 text-slate-600">Registra los datos tal como aparecen en el comprobante. El sistema dejará el pago pendiente hasta revisar la operación en el medio de pago.</p>
      </div>

      {mensaje && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{mensaje}</p>}

      <div className="grid gap-4 md:grid-cols-2">
        <label className="md:col-span-2">
          <span className="mb-1.5 block text-sm font-semibold text-slate-700">Concepto TUPA</span>
          <select required value={tarifaId} onChange={(event) => setTarifaId(event.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-base focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100">
            <option value="">Selecciona un concepto</option>
            {tarifasRegistrables.map((tarifa) => (
              <option key={tarifa.id} value={tarifa.id}>
                {tarifa.codigo}{tarifa.variante ? ` · ${tarifa.variante.replaceAll("_", " ")}` : ""} — {tarifa.concepto}{tarifa.modoImporte === "FIJO" ? ` (S/ ${tarifa.montoUnitario} por ${tarifa.unidad})` : " (según contrato)"}
              </option>
            ))}
          </select>
          {tarifaSeleccionada?.observacion && <span className="mt-1 block text-sm text-amber-800">{tarifaSeleccionada.observacion}</span>}
        </label>

        <label>
          <span className="mb-1.5 block text-sm font-semibold text-slate-700">DNI, CE o RUC del pagador</span>
          <input required value={documentoPagador} onChange={(event) => setDocumentoPagador(event.target.value)} minLength={5} maxLength={20} autoComplete="off" className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" />
        </label>
        <label>
          <span className="mb-1.5 block text-sm font-semibold text-slate-700">Nombre del pagador</span>
          <input required value={nombrePagador} onChange={(event) => setNombrePagador(event.target.value)} minLength={3} maxLength={180} autoComplete="off" className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" />
        </label>
        <label>
          <span className="mb-1.5 block text-sm font-semibold text-slate-700">Medio de pago</span>
          <select value={medioPago} onChange={(event) => setMedioPago(event.target.value as NuevoPagoFormulario["medioPago"])} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-base focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100">
            <option value="BANCO_NACION">Banco de la Nación</option>
            <option value="TRANSFERENCIA">Transferencia</option>
            <option value="CAJA">Caja institucional</option>
            <option value="OTRO">Otro medio autorizado</option>
          </select>
        </label>
        <label>
          <span className="mb-1.5 block text-sm font-semibold text-slate-700">N.º de operación o comprobante</span>
          <input required value={referenciaPago} onChange={(event) => setReferenciaPago(event.target.value)} maxLength={100} autoComplete="off" className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" />
        </label>
        <label>
          <span className="mb-1.5 block text-sm font-semibold text-slate-700">Fecha del pago</span>
          <input type="date" required max={fechaLocal()} value={fechaPago} onChange={(event) => setFechaPago(event.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" />
        </label>
        <label>
          <span className="mb-1.5 block text-sm font-semibold text-slate-700">Referencia del expediente (opcional)</span>
          <input value={referenciaExpediente} onChange={(event) => setReferenciaExpediente(event.target.value)} maxLength={80} autoComplete="off" className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" />
        </label>

        {esContractual && (
          <>
            <label>
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Importe unitario pactado (S/)</span>
              <input type="number" required min="0.01" max="999999999" step="0.01" value={importeUnitario} onChange={(event) => setImporteUnitario(event.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" />
            </label>
            <label>
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Referencia del contrato</span>
              <input required minLength={3} maxLength={120} value={referenciaContrato} onChange={(event) => setReferenciaContrato(event.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" />
            </label>
          </>
        )}

        <label>
          <span className="mb-1.5 block text-sm font-semibold text-slate-700">Cantidad ({tarifaSeleccionada?.unidad ?? "unidad"})</span>
          <input type="number" required min="0.001" max="100000" step="0.001" value={cantidad} onChange={(event) => setCantidad(event.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" />
        </label>
        <div className="flex items-end justify-between rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 md:col-span-2">
          <span className="text-sm font-semibold text-blue-900">Importe calculado</span>
          <strong className="text-xl text-blue-950">{formatoSoles(importeCalculado || 0)}</strong>
        </div>
      </div>

      <button type="submit" disabled={guardando || !tarifaId || importeCalculado <= 0} className="mt-5 rounded-lg bg-blue-800 px-5 py-3 text-base font-bold text-white transition hover:bg-blue-900 disabled:cursor-not-allowed disabled:bg-slate-400">
        {guardando ? "Registrando…" : "Registrar como pendiente"}
      </button>
    </form>
  );
}
