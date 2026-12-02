import { useEffect, useState, type FormEvent } from "react";
import { apiClient } from "../../api/client";

export interface PagoSubsanable {
  id: string;
  codigo: string;
  concepto: string;
  referenciaExpediente: string | null;
  importeTotal: string;
  notaRevision: string | null;
}

export interface CorreccionPago {
  medioPago: "BANCO_NACION" | "TRANSFERENCIA" | "CAJA" | "OTRO";
  referenciaPago: string;
  documentoAdjuntoId?: string;
}

interface AdjuntoExpediente {
  id: string;
  nombreArchivo: string;
  tamanoBytes: number;
}

interface Props {
  pago: PagoSubsanable;
  guardando: boolean;
  onCancelar: () => void;
  onConfirmar: (correccion: CorreccionPago) => Promise<void>;
}

export default function PagoSubsanarDialog({ pago, guardando, onCancelar, onConfirmar }: Props) {
  const [medioPago, setMedioPago] = useState<CorreccionPago["medioPago"]>("BANCO_NACION");
  const [referenciaPago, setReferenciaPago] = useState("");
  const [documentoAdjuntoId, setDocumentoAdjuntoId] = useState("");
  const [consultaAdjuntos, setConsultaAdjuntos] = useState<{
    cut: string;
    adjuntos: AdjuntoExpediente[];
    error: string;
  } | null>(null);
  const cut = pago.referenciaExpediente ?? "";

  useEffect(() => {
    if (!cut) return;
    let activo = true;
    void apiClient.get<{ documentos: AdjuntoExpediente[] }>("/api/v1/tesoreria/admin/documentos", {
      params: { cut },
    }).then(({ data }) => {
      if (activo) setConsultaAdjuntos({ cut, adjuntos: data.documentos, error: "" });
    }).catch(() => {
      if (activo) setConsultaAdjuntos({ cut, adjuntos: [], error: "No se pudo cargar la lista de PDF del expediente." });
    });
    return () => { activo = false; };
  }, [cut]);

  const consultaActual = consultaAdjuntos?.cut === cut ? consultaAdjuntos : null;
  const adjuntos = consultaActual?.adjuntos ?? [];
  const cargandoAdjuntos = Boolean(cut) && !consultaActual;
  const errorAdjuntos = consultaActual?.error ?? "";

  function guardar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void onConfirmar({
      medioPago,
      referenciaPago: referenciaPago.trim(),
      ...(documentoAdjuntoId ? { documentoAdjuntoId } : {}),
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !guardando) onCancelar(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="subsanar-pago-heading" className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-7">
        <p className="text-xs font-bold uppercase tracking-wide text-amber-800">Subsanación enlazada · {pago.codigo}</p>
        <h2 id="subsanar-pago-heading" className="mt-1 text-xl font-black text-slate-950">Corregir comprobante observado</h2>
        <p className="mt-1 text-sm text-slate-600">{pago.concepto} · {pago.referenciaExpediente ?? "Sin CUT"}</p>
        <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
          El pago original conserva su historial. La corrección se registrará como un nuevo movimiento con el mismo concepto, importe, versión TUPA y CUT.
          {pago.notaRevision ? <span className="mt-1 block"><strong>Observación:</strong> {pago.notaRevision}</span> : null}
        </p>

        <form onSubmit={guardar} className="mt-5 space-y-4">
          <label className="block">
            <span className="mb-1 block text-sm font-semibold text-slate-700">Medio de pago</span>
            <select value={medioPago} onChange={(event) => setMedioPago(event.target.value as CorreccionPago["medioPago"])} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5">
              <option value="BANCO_NACION">Banco de la Nación</option>
              <option value="TRANSFERENCIA">Transferencia</option>
              <option value="CAJA">Caja institucional</option>
              <option value="OTRO">Otro medio autorizado</option>
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-semibold text-slate-700">N.º de operación o comprobante corregido</span>
            <input required value={referenciaPago} onChange={(event) => setReferenciaPago(event.target.value)} maxLength={100} autoComplete="off" className="w-full rounded-lg border border-slate-300 px-3 py-2.5" />
          </label>
          {pago.referenciaExpediente && (
            <label className="block">
              <span className="mb-1 block text-sm font-semibold text-slate-700">PDF adjunto al expediente (opcional)</span>
              <select value={documentoAdjuntoId} onChange={(event) => setDocumentoAdjuntoId(event.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5">
                <option value="">Sin cambiar el adjunto</option>
                {adjuntos.map((adjunto) => <option key={adjunto.id} value={adjunto.id}>{adjunto.nombreArchivo} · {(adjunto.tamanoBytes / 1024).toFixed(0)} KB</option>)}
              </select>
              {cargandoAdjuntos && <span className="mt-1 block text-xs text-slate-500">Cargando PDF del expediente…</span>}
              {errorAdjuntos && <span className="mt-1 block text-xs text-amber-800">{errorAdjuntos}</span>}
            </label>
          )}
          <p className="text-xs leading-5 text-slate-500">Un PDF adjunto facilita la revisión, pero no acredita el abono por sí solo. Tesorería debe contrastar la operación en el registro oficial.</p>
          <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-4">
            <button type="button" onClick={onCancelar} disabled={guardando} className="rounded-lg border border-slate-300 px-4 py-2 font-semibold text-slate-700 disabled:opacity-50">Cancelar</button>
            <button type="submit" disabled={guardando || !referenciaPago.trim()} className="rounded-lg bg-blue-800 px-4 py-2 font-bold text-white hover:bg-blue-900 disabled:opacity-50">
              {guardando ? "Registrando…" : "Registrar subsanación"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
