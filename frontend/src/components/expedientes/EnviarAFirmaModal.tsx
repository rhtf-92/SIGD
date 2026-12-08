import { useId, useState, type FormEvent } from "react";
import type { ModalAccionProps, ResultadoEnviarAFirma, SolicitudEnviarAFirma } from "../../types/expedienteActions";
import type { DocumentoExpedienteResumenDto, ReglaActuacionRutaDocDto } from "../../services/motorDocumental.service";
import { useFormularioExpediente } from "../../hooks/useFormularioExpediente";
import AccionModal from "./AccionModal";

export interface EnviarAFirmaModalProps extends ModalAccionProps<SolicitudEnviarAFirma, ResultadoEnviarAFirma> {
  documentosSustento?: readonly DocumentoExpedienteResumenDto[];
  reglasSustento?: readonly ReglaActuacionRutaDocDto[];
}

export default function EnviarAFirmaModal(props: EnviarAFirmaModalProps) {
  return props.open ? <FormularioEnviarAFirma key={props.expediente.id} {...props} /> : null;
}

function FormularioEnviarAFirma({ expediente, accion, onClose, documentosSustento = [], reglasSustento = [] }: EnviarAFirmaModalProps) {
  const id = useId();
  const [motivo, setMotivo] = useState(
    "Expediente evaluado conforme. Se eleva a Despacho de Dirección para suscripción y firma digital del acto resolutivo."
  );
  const [documentoSustentoId, setDocumentoSustentoId] = useState("");
  const [errorDocSustento, setErrorDocSustento] = useState("");
  const formulario = useFormularioExpediente(accion);
  const docsConsolidados = documentosSustento.filter((d) => d.estado === "EMITIDO" || d.estado === "FIRMADO");
  const docsPendientes = documentosSustento.filter((d) => d.estado === "BORRADOR" || d.estado === "PENDIENTE_FIRMA");
  const exigeObligatorio = reglasSustento.some((r) => r.modo_sustento === "OBLIGATORIO");

  function cerrar() {
    if (!formulario.pending) {
      accion.restablecer();
      onClose();
    }
  }

  function enviar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (formulario.pending) return;

    if (exigeObligatorio && !documentoSustentoId.trim()) {
      setErrorDocSustento("La política documental vigente exige seleccionar un documento consolidado o emitido para enviar a firma.");
      return;
    }
    setErrorDocSustento("");

    const payload: SolicitudEnviarAFirma = {
      expediente,
      motivo: motivo.trim() || undefined,
      documento_interno_id: documentoSustentoId || undefined,
    };

    void formulario.enviar(payload, () => {
      setMotivo("");
      setDocumentoSustentoId("");
      onClose();
    });
  }

  return (
    <AccionModal
      titulo="Enviar Expediente a Firma"
      descripcion={`Expediente ${expediente.codigo}. El expediente transicionará a EN_FIRMA para la suscripción de la autoridad competente.`}
      pending={formulario.pending}
      onClose={cerrar}
    >
      <div className="rounded-lg bg-violet-50 border border-violet-200 p-3 text-xs text-violet-900 mb-4">
        <p className="font-semibold mb-1">Efecto Procesal Institucional:</p>
        <p>
          Al confirmar el envío, el expediente pasará a estado <strong>EN_FIRMA</strong>. La autoridad resolutiva correspondiente (Director o encargado con delegación formal) podrá firmar digitalmente el acto administrativo.
        </p>
      </div>

      <form noValidate onSubmit={enviar} className="space-y-4">
        <div>
          <label htmlFor={`${id}-motivo`} className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
            Motivo / Proveído de Elevación a Despacho
          </label>
          <textarea
            id={`${id}-motivo`}
            rows={3}
            className="w-full rounded-lg border border-slate-300 p-2.5 text-xs text-slate-900 focus:border-violet-600 focus:ring-1 focus:ring-violet-600 shadow-inner"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
          />
        </div>

        <div>
          <label htmlFor={`${id}-doc-sustento`} className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
            Documento de sustento ({exigeObligatorio ? "obligatorio" : "opcional"})
          </label>
          <p className="text-[11px] text-slate-600 mb-1.5">
            {exigeObligatorio
              ? "Se requiere adjuntar un documento consolidado/emitido para elevar el expediente."
              : "Política documental OPCIONAL: puede adjuntar un informe o proveído consolidado, o elevar directamente."}
          </p>
          {docsConsolidados.length > 0 ? (
            <select
              id={`${id}-doc-sustento`}
              className="w-full rounded-lg border border-slate-300 p-2 text-xs text-slate-900"
              value={documentoSustentoId}
              onChange={(e) => {
                setDocumentoSustentoId(e.target.value);
                if (errorDocSustento) setErrorDocSustento("");
              }}
              required={exigeObligatorio}
            >
              <option value="">
                {exigeObligatorio ? "-- Seleccione documento consolidado/emitido --" : "Sin documento institucional adjunto (elevación directa)"}
              </option>
              {docsConsolidados.map((doc) => (
                <option key={doc.documento_interno_id} value={doc.documento_interno_id}>
                  [{doc.tipo_documental_codigo}] {doc.numero_documento || "Sin numeración"} — {doc.asunto}
                </option>
              ))}
            </select>
          ) : (
            <p className="text-[11px] text-slate-500 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              No hay documentos consolidados o emitidos vinculados aún a este expediente.
            </p>
          )}
          {docsPendientes.length > 0 && (
            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5 mt-1.5">
              Hay {docsPendientes.length} documento(s) aún en {Array.from(new Set(docsPendientes.map((d) => d.estado))).join("/")} pendientes de consolidación/emisión.
            </p>
          )}
          {errorDocSustento && (
            <p role="alert" className="text-xs text-rose-700 font-medium mt-1">
              {errorDocSustento}
            </p>
          )}
        </div>

        {!accion.disponible && (
          <p role="alert" className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
            Esta acción no está disponible actualmente para su rol, custodia o estado del expediente.
          </p>
        )}

        {formulario.error && (
          <p role="alert" className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-medium text-rose-800">
            {formulario.error}
          </p>
        )}

        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            type="button"
            disabled={formulario.pending}
            onClick={cerrar}
            className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={formulario.pending || !accion.disponible}
            className="rounded-lg bg-violet-700 px-4 py-2 text-xs font-bold text-white hover:bg-violet-800 transition shadow-xs disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {formulario.pending ? "Enviando a firma..." : "Confirmar Envío a Firma"}
          </button>
        </div>
      </form>
    </AccionModal>
  );
}
