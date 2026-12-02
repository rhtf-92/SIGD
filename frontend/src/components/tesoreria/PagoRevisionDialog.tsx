import { useState, type FormEvent } from "react";

export type AccionRevision = "VERIFICADO" | "RECHAZADO" | "ANULADO";

interface PagoRevisionDialogProps {
  referencia: string;
  importe: string;
  accion: AccionRevision;
  guardando: boolean;
  onCancelar: () => void;
  onConfirmar: (motivo?: string) => Promise<void>;
}

const TITULO: Record<AccionRevision, string> = {
  VERIFICADO: "Verificar pago",
  RECHAZADO: "Rechazar comprobante",
  ANULADO: "Anular pago verificado",
};

export default function PagoRevisionDialog({
  referencia,
  importe,
  accion,
  guardando,
  onCancelar,
  onConfirmar,
}: PagoRevisionDialogProps) {
  const [motivo, setMotivo] = useState("");
  const [conciliado, setConciliado] = useState(false);
  const requiereMotivo = accion !== "VERIFICADO";

  function enviar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void onConfirmar(motivo.trim() || undefined);
  }

  return (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-slate-950/60 p-4" role="presentation">
      <section role="dialog" aria-modal="true" aria-labelledby="tesoreria-revision-title" className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl">
        <h2 id="tesoreria-revision-title" className="text-xl font-bold text-slate-950">{TITULO[accion]}</h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          Comprobante <strong className="text-slate-900">{referencia}</strong> por <strong className="text-slate-900">S/ {importe}</strong>.
        </p>

        {accion === "VERIFICADO" ? (
          <label className="mt-5 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
            <input type="checkbox" checked={conciliado} onChange={(event) => setConciliado(event.target.checked)} className="mt-1 h-4 w-4 accent-blue-800" />
            <span>Confirmo que verifiqué la operación en el canal oficial (Banco de la Nación, caja u otro medio autorizado) y que el importe coincide.</span>
          </label>
        ) : (
          <form id="revision-pago-form" onSubmit={enviar}>
            <label className="mt-5 block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Motivo {requiereMotivo ? "(obligatorio)" : ""}</span>
              <textarea required value={motivo} onChange={(event) => setMotivo(event.target.value)} maxLength={500} rows={3} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" />
            </label>
          </form>
        )}

        <div className="mt-6 flex flex-col-reverse justify-end gap-2 sm:flex-row">
          <button type="button" onClick={onCancelar} disabled={guardando} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">Cancelar</button>
          <button
            type={accion === "VERIFICADO" ? "button" : "submit"}
            form={accion === "VERIFICADO" ? undefined : "revision-pago-form"}
            onClick={accion === "VERIFICADO" ? () => void onConfirmar() : undefined}
            disabled={guardando || (accion === "VERIFICADO" && !conciliado)}
            className={`rounded-lg px-4 py-2.5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:bg-slate-400 ${accion === "VERIFICADO" ? "bg-emerald-700 hover:bg-emerald-800" : accion === "RECHAZADO" ? "bg-amber-700 hover:bg-amber-800" : "bg-red-700 hover:bg-red-800"}`}
          >
            {guardando ? "Guardando…" : accion === "VERIFICADO" ? "Confirmar verificación" : accion === "RECHAZADO" ? "Rechazar comprobante" : "Confirmar anulación"}
          </button>
        </div>
      </section>
    </div>
  );
}
