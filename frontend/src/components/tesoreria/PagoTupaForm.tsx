import { useEffect, useMemo, useState, type FormEvent } from "react";
import { apiClient } from "../../api/client";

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
  documentoAdjuntoId?: string;
  cantidadDesglose?: { horas: number; equipos: number };
  adeudosVerificados?: boolean;
  contratoVerificado?: boolean;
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
  initialValues?: { cut: string; nombre: string; documento: string };
  onSubmit: (entrada: NuevoPagoFormulario) => Promise<boolean>;
}

function fechaLocal(): string {
  const hoy = new Date();
  return new Date(hoy.getTime() - hoy.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

function formatoSoles(importe: number): string {
  return new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN" }).format(importe);
}

export default function PagoTupaForm({ tarifas, guardando, initialValues, onSubmit }: PagoTupaFormProps) {
  const [tarifaId, setTarifaId] = useState("");
  const [documentoPagador, setDocumentoPagador] = useState(initialValues?.documento ?? "");
  const [nombrePagador, setNombrePagador] = useState(initialValues?.nombre ?? "");
  const [referenciaExpediente, setReferenciaExpediente] = useState(initialValues?.cut ?? "");
  const [documentoAdjuntoId, setDocumentoAdjuntoId] = useState("");
  const [consultaDocumentos, setConsultaDocumentos] = useState<{
    cut: string;
    documentos: Array<{ id: string; nombreArchivo: string; tamanoBytes: number }>;
    error: boolean;
  } | null>(null);
  const [cantidad, setCantidad] = useState("1");
  const [horas, setHoras] = useState("1");
  const [equipos, setEquipos] = useState("1");
  const [adeudosVerificados, setAdeudosVerificados] = useState(false);
  const [contratoVerificado, setContratoVerificado] = useState(false);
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
  const esHoraEquipo = tarifaSeleccionada?.unidad.toLocaleLowerCase("es-PE") === "hora-equipo";
  const requiereVerificarAdeudos = tarifaSeleccionada?.codigo === "ACA-17";
  const requiereVerificarContrato = tarifaSeleccionada?.codigo === "BIE-05";
  const cantidadCobro = esHoraEquipo ? Number(horas || 0) * Number(equipos || 0) : Number(cantidad);
  const importeCalculado = tarifaSeleccionada?.modoImporte === "FIJO"
    ? Number(tarifaSeleccionada.montoUnitario) * cantidadCobro
    : Number(importeUnitario || 0) * cantidadCobro;

  const cut = referenciaExpediente.trim().toUpperCase();
  const cutValido = /^EXP-\d{4}-\d{6}$/.test(cut);

  useEffect(() => {
    if (!cutValido) return;
    let activo = true;
    void apiClient.get<{ documentos: Array<{ id: string; nombreArchivo: string; tamanoBytes: number }> }>("/api/v1/tesoreria/admin/documentos", {
      params: { cut },
    }).then(({ data }) => {
      if (activo) setConsultaDocumentos({ cut, documentos: data.documentos, error: false });
    }).catch(() => {
      if (activo) setConsultaDocumentos({ cut, documentos: [], error: true });
    });
    return () => { activo = false; };
  }, [cut, cutValido]);

  const consultaDocumentosActual = consultaDocumentos?.cut === cut ? consultaDocumentos : null;
  const documentosExpediente = consultaDocumentosActual?.documentos ?? [];
  const cargandoDocumentos = cutValido && !consultaDocumentosActual;

  async function guardar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMensaje("");
    const guardado = await onSubmit({
      tarifaId,
      documentoPagador: documentoPagador.trim(),
      nombrePagador: nombrePagador.trim(),
      ...(referenciaExpediente.trim() ? { referenciaExpediente: referenciaExpediente.trim() } : {}),
      ...(documentoAdjuntoId ? { documentoAdjuntoId } : {}),
      ...(esHoraEquipo ? { cantidadDesglose: { horas: Number(horas), equipos: Number(equipos) } } : {}),
      ...(requiereVerificarAdeudos ? { adeudosVerificados } : {}),
      ...(requiereVerificarContrato ? { contratoVerificado } : {}),
      cantidad: cantidadCobro,
      ...(esContractual ? { importeUnitario, referenciaContrato: referenciaContrato.trim() } : {}),
      medioPago,
      referenciaPago: referenciaPago.trim(),
      fechaPago,
    });
    if (guardado) {
      setDocumentoPagador("");
      setNombrePagador("");
      setReferenciaExpediente("");
      setDocumentoAdjuntoId("");
      setCantidad("1");
      setHoras("1");
      setEquipos("1");
      setAdeudosVerificados(false);
      setContratoVerificado(false);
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
          <input required value={documentoPagador} readOnly={Boolean(initialValues?.documento)} onChange={(event) => setDocumentoPagador(event.target.value)} minLength={5} maxLength={20} autoComplete="off" className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base read-only:bg-slate-50 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" />
        </label>
        <label>
          <span className="mb-1.5 block text-sm font-semibold text-slate-700">Nombre del pagador</span>
          <input required value={nombrePagador} readOnly={Boolean(initialValues?.nombre)} onChange={(event) => setNombrePagador(event.target.value)} minLength={3} maxLength={180} autoComplete="off" className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base read-only:bg-slate-50 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" />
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
          <span className="mb-1.5 block text-sm font-semibold text-slate-700">CUT del expediente{initialValues?.cut ? " (fijado al expediente recibido)" : " (opcional)"}</span>
          <input required={Boolean(initialValues?.cut)} readOnly={Boolean(initialValues?.cut)} value={referenciaExpediente} onChange={(event) => { setReferenciaExpediente(event.target.value.toUpperCase()); setDocumentoAdjuntoId(""); }} maxLength={15} autoComplete="off" placeholder="EXP-2026-000123" className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base read-only:bg-slate-50 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" />
        </label>

        {documentosExpediente.length > 0 && (
          <label className="md:col-span-2">
            <span className="mb-1.5 block text-sm font-semibold text-slate-700">PDF de respaldo adjunto al expediente (opcional)</span>
            <select value={documentoAdjuntoId} onChange={(event) => setDocumentoAdjuntoId(event.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-base focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100">
              <option value="">No asociar PDF</option>
              {documentosExpediente.map((documento) => <option key={documento.id} value={documento.id}>{documento.nombreArchivo} · {(documento.tamanoBytes / 1024).toFixed(0)} KB</option>)}
            </select>
            <span className="mt-1 block text-xs text-slate-500">Adjuntar un PDF no confirma el pago; Tesorería debe cotejar la operación en el canal oficial.</span>
          </label>
        )}
        {cargandoDocumentos && <p className="text-xs text-slate-500 md:col-span-2">Buscando PDF del expediente…</p>}
        {consultaDocumentosActual?.error && <p role="status" className="text-xs text-amber-800 md:col-span-2">No se pudo cargar la lista de PDF; el comprobante se puede registrar sin asociar un adjunto.</p>}

        {esContractual && (
          <>
            <label>
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Importe unitario autorizado en el contrato (S/)</span>
              <input type="number" required min="0.01" max="999999999" step="0.01" value={importeUnitario} onChange={(event) => setImporteUnitario(event.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" />
            </label>
            <label>
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Referencia del contrato</span>
              <input required minLength={3} maxLength={120} value={referenciaContrato} onChange={(event) => setReferenciaContrato(event.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" />
            </label>
          </>
        )}

        {esHoraEquipo ? (
          <>
            <label>
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Horas de uso</span>
              <input type="number" required min="0.001" max="100000" step="0.001" value={horas} onChange={(event) => setHoras(event.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" />
            </label>
            <label>
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Cantidad de equipos</span>
              <input type="number" required min="1" max="100000" step="1" value={equipos} onChange={(event) => setEquipos(event.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" />
            </label>
            <p className="text-sm text-slate-600 md:col-span-2">Unidades de cobro: {horas} horas × {equipos} equipos = {cantidadCobro} hora(s)-equipo(s).</p>
          </>
        ) : (
          <label>
            <span className="mb-1.5 block text-sm font-semibold text-slate-700">Cantidad ({tarifaSeleccionada?.unidad ?? "unidad"})</span>
            <input type="number" required min="0.001" max="100000" step="0.001" value={cantidad} onChange={(event) => setCantidad(event.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" />
          </label>
        )}
        {requiereVerificarAdeudos && (
          <label className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 md:col-span-2">
            <input type="checkbox" checked={adeudosVerificados} onChange={(event) => setAdeudosVerificados(event.target.checked)} required className="mt-1 h-4 w-4 accent-amber-700" />
            <span><strong>Confirmo que consulté los adeudos previos en el registro institucional.</strong> El derecho de matrícula se registra por separado; los adeudos no se calculan ni se suman automáticamente.</span>
          </label>
        )}
        {requiereVerificarContrato && (
          <label className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 md:col-span-2">
            <input type="checkbox" checked={contratoVerificado} onChange={(event) => setContratoVerificado(event.target.checked)} required className="mt-1 h-4 w-4 accent-amber-700" />
            <span><strong>Confirmo que verifiqué el contrato vigente y el importe autorizado.</strong> El valor registrado debe coincidir con el contrato institucional; el sistema no asigna ni estima una tarifa contractual.</span>
          </label>
        )}
        <div className="flex items-end justify-between rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 md:col-span-2">
          <span className="text-sm font-semibold text-blue-900">Importe calculado</span>
          <strong className="text-xl text-blue-950">{formatoSoles(importeCalculado || 0)}</strong>
        </div>
      </div>

      <button type="submit" disabled={guardando || !tarifaId || importeCalculado <= 0 || (requiereVerificarAdeudos && !adeudosVerificados) || (requiereVerificarContrato && !contratoVerificado)} className="mt-5 rounded-lg bg-blue-800 px-5 py-3 text-base font-bold text-white transition hover:bg-blue-900 disabled:cursor-not-allowed disabled:bg-slate-400">
        {guardando ? "Registrando…" : "Registrar como pendiente"}
      </button>
    </form>
  );
}
