import { useId, useRef, useState, type FormEvent } from "react";
import type { ModalAccionProps, ResultadoAtencion, SolicitudAtencion } from "../../types/expedienteActions";
import type { DocumentoExpedienteResumenDto, ReglaActuacionRutaDocDto } from "../../services/motorDocumental.service";
import { useFormularioExpediente } from "../../hooks/useFormularioExpediente";
import AccionModal from "./AccionModal";

export interface AtencionModalProps extends ModalAccionProps<SolicitudAtencion, ResultadoAtencion> {
  esIntermediaTecnica?: boolean;
  modoInicial?: "dictamen" | "nsp";
  esTramiteIdiomas?: boolean;
  organoInstructor?: string;
  baseLegal?: string;
  actoSalida?: string;
  documentosSustento?: readonly DocumentoExpedienteResumenDto[];
  reglasSustento?: readonly ReglaActuacionRutaDocDto[];
}

export default function AtencionModal(props: AtencionModalProps) {
  return props.open ? (
    <FormularioAtencion
      key={`${props.expediente.id}-${props.modoInicial || "dictamen"}-${props.esTramiteIdiomas ? "idiomas" : "acad"}`}
      {...props}
    />
  ) : null;
}

function FormularioAtencion({
  expediente,
  accion,
  onClose,
  esIntermediaTecnica,
  modoInicial = "dictamen",
  esTramiteIdiomas = true,
  organoInstructor,
  baseLegal,
  actoSalida,
  documentosSustento = [],
  reglasSustento = [],
}: AtencionModalProps) {
  const id = useId();
  const [modo, setModo] = useState<"dictamen" | "nsp">(modoInicial);
  const docsInfTodos = documentosSustento.filter(
    (d) => d.tipo_documental_codigo === "INF" && d.estado !== "ANULADO",
  );
  const docsInfSustentoValidos = docsInfTodos.filter(
    (d) =>
      d.estado === "EMITIDO" ||
      d.estado === "FIRMADO" ||
      d.estado_revision === "REVISION_CONFORME",
  );
  const docsInfBorradorSinConformidad = docsInfTodos.filter(
    (d) =>
      d.estado !== "EMITIDO" &&
      d.estado !== "FIRMADO" &&
      d.estado_revision !== "REVISION_CONFORME",
  );
  const reglaInf = reglasSustento.find((r) => r.tipo_documental_codigo === "INF") ?? null;
  const sustentoObligatorio = reglaInf?.modo_sustento === "OBLIGATORIO";

  const textoDictamenConforme = esIntermediaTecnica
    ? !esTramiteIdiomas && organoInstructor
      ? `Se declara PROCEDENTE la evaluación académica en ${organoInstructor} tras verificar el cumplimiento de los requisitos documentales y curriculares (${baseLegal || "Ley N.° 30512 y D.S. N.° 010-2017-MINEDU"}) para la emisión de: ${actoSalida || "Acto Resolutivo"}.`
      : "Se declara PROCEDENTE la atención técnica de la solicitud tras verificación curricular conforme en actas institucionales."
    : "Se declara PROCEDENTE la atención de la solicitud y se emite la certificación correspondiente conforme al cumplimiento cabal de los requisitos académicos normados por el IESTP Suiza.";

  const textoInasistenciaNsp =
    "MEMORÁNDUM DE INASISTENCIA (NSP): Se declara IMPROCEDENTE el trámite debido a que el solicitante NO SE PRESENTÓ a la evaluación técnica programada. Se remite informe de inasistencia y notificación inmediata al correo registrado.";

  const [resumen, setResumen] = useState(
    modoInicial === "nsp" ? textoInasistenciaNsp : textoDictamenConforme,
  );
  const [observacionInterna, setObservacionInterna] = useState(
    modoInicial === "nsp"
      ? "Cierre por inasistencia del evaluado (NSP) según normativa del Centro de Idiomas IESTP Suiza."
      : esIntermediaTecnica
        ? "Evaluación técnica conforme. Cumple requisitos del TUPA."
        : "Verificación curricular conforme en actas institucionales. Certificado emitido y suscrito digitalmente."
  );
  const [documentoInternoId, setDocumentoInternoId] = useState<string>(
    docsInfSustentoValidos.length === 1 ? docsInfSustentoValidos[0].documento_interno_id : "",
  );
  const [confirmado, setConfirmado] = useState(false);
  const [intento, setIntento] = useState(false);

  const resumenRef = useRef<HTMLTextAreaElement>(null);
  const confirmacionRef = useRef<HTMLInputElement>(null);
  const formulario = useFormularioExpediente(accion);

  const resumenValido = resumen.trim().length >= 10;
  const requiereSeleccionValidaInf = modo !== "nsp" && sustentoObligatorio && !documentoInternoId;

  function cambiarModo(nuevoModo: "dictamen" | "nsp") {
    setModo(nuevoModo);
    if (nuevoModo === "nsp") {
      setResumen(textoInasistenciaNsp);
      setObservacionInterna("Cierre por inasistencia del evaluado (NSP) según normativa del Centro de Idiomas IESTP Suiza.");
    } else {
      setResumen(textoDictamenConforme);
      setObservacionInterna(
        esIntermediaTecnica
          ? "Evaluación técnica conforme. Cumple requisitos del TUPA."
          : "Verificación curricular conforme en actas institucionales. Certificado emitido y suscrito digitalmente."
      );
    }
  }

  function cerrar() {
    if (!formulario.pending) {
      accion.restablecer();
      onClose();
    }
  }

  function enviar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (formulario.pending) return;
    setIntento(true);
    if (!resumenValido) {
      resumenRef.current?.focus();
      return;
    }
    if (requiereSeleccionValidaInf) {
      return;
    }
    if (!confirmado) {
      confirmacionRef.current?.focus();
      return;
    }

    const payload: SolicitudAtencion = {
      expediente,
      resultado_resumen: resumen.trim(),
      observacion_interna: observacionInterna.trim() || undefined,
      es_inasistencia_nsp: modo === "nsp",
      ...(modo !== "nsp" && documentoInternoId.trim()
        ? { documento_interno_id: documentoInternoId.trim() }
        : {}),
    };

    void formulario.enviar(payload, () => {
      setResumen("");
      setObservacionInterna("");
      setConfirmado(false);
      setIntento(false);
      onClose();
    });
  }

  return (
    <AccionModal
      titulo={
        modo === "nsp"
          ? "Emitir Memorándum de Inasistencia (NSP)"
          : esIntermediaTecnica
            ? !esTramiteIdiomas
              ? `Registrar Evaluación Académica — ${organoInstructor || "Subdirección Académica"}`
              : "Registrar Atención y Dictamen Técnico"
            : "Atender y Resolver Expediente"
      }
      descripcion={
        modo === "nsp"
          ? `Expediente ${expediente.codigo}. El solicitante no se presentó a la evaluación técnica. Se cerrará el trámite y se notificará fehacientemente a su correo.`
          : esIntermediaTecnica
            ? !esTramiteIdiomas
              ? `Expediente ${expediente.codigo}. Verificación curricular y documental (${baseLegal || "Régimen Académico"}) previa a elevación a Despacho de Dirección General.`
              : `Expediente ${expediente.codigo}. Registro del dictamen técnico para posterior elevación a Despacho de Dirección.`
            : `Expediente ${expediente.codigo}. Emisión del acto administrativo resolutivo y notificación a Casilla Electrónica.`
      }
      pending={formulario.pending}
      onClose={cerrar}
    >
      {esTramiteIdiomas && (
        <div className="flex items-center gap-2 p-1.5 bg-slate-100 rounded-xl mb-4 border border-slate-200">
          <button
            type="button"
            onClick={() => cambiarModo("dictamen")}
            disabled={formulario.pending}
            className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 ${
              modo === "dictamen"
                ? "bg-white text-emerald-800 shadow-xs border border-slate-200"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <span>{esIntermediaTecnica ? "Dictamen Conforme (Procedente)" : "Atención Favorable"}</span>
          </button>
          <button
            type="button"
            onClick={() => cambiarModo("nsp")}
            disabled={formulario.pending}
            className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 ${
              modo === "nsp"
                ? "bg-rose-700 text-white shadow-xs"
                : "text-rose-700 hover:bg-rose-50"
            }`}
          >
            <span>No se presentó (NSP) / Inasistencia</span>
          </button>
        </div>
      )}

      <div
        className={`rounded-lg p-3 text-xs mb-4 border ${
          modo === "nsp"
            ? "bg-rose-50 border-rose-200 text-rose-900"
            : "bg-emerald-50 border-emerald-200 text-emerald-900"
        }`}
      >
        <p className="font-semibold mb-1">
          {modo === "nsp" ? "Efecto de la Inasistencia (NSP):" : "Efecto Procesal e Institucional:"}
        </p>
        <p>
          {modo === "nsp"
            ? "Al confirmar la inasistencia (NSP), se emitirá formalmente el Memorándum de Desestimación por Inasistencia. El trámite se cerrará como IMPROCEDENTE y el sistema despachará automáticamente una notificación al correo electrónico registrado del solicitante."
            : esIntermediaTecnica
              ? "Al confirmar la atención técnica, se registrará formalmente el dictamen técnico en el workflow del expediente. El expediente permanecerá en su área para su elevación a Despacho de Dirección con la acción 'Enviar a Firma'."
              : "Al confirmar la atención, el expediente transicionará a RESUELTO. Se notificará fehacientemente al administrado en su Casilla Electrónica y se pondrá a su disposición el documento resolutivo emitido."}
        </p>
      </div>

      <form noValidate onSubmit={enviar} className="space-y-4">
        <div className="m03-field">
          <label htmlFor={`${id}-resumen`} className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
            {modo === "nsp"
              ? "Detalle del Memorándum / Informe de Inasistencia (obligatorio)"
              : esIntermediaTecnica
                ? "Dictamen / Informe de Atención Técnica (obligatorio)"
                : "Resumen del Acto Resolutivo / Dictamen de Atención (obligatorio)"}
          </label>
          <textarea
            id={`${id}-resumen`}
            ref={resumenRef}
            data-foco-inicial
            rows={4}
            className="w-full rounded-lg border border-slate-300 p-2.5 text-xs text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 shadow-inner"
            required
            value={resumen}
            onChange={(e) => setResumen(e.target.value)}
            disabled={formulario.pending}
            aria-invalid={intento && !resumenValido}
          />
          {intento && !resumenValido && (
            <p className="text-xs text-rose-700 mt-1 font-medium">
              El resumen de la atención es obligatorio (mínimo 10 caracteres).
            </p>
          )}
        </div>

        <div className="m03-field">
          <label htmlFor={`${id}-interna`} className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
            Observaciones Internas para Legajo Institucional (opcional)
          </label>
          <textarea
            id={`${id}-interna`}
            rows={2}
            className="w-full rounded-lg border border-slate-300 p-2.5 text-xs text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
            value={observacionInterna}
            onChange={(e) => setObservacionInterna(e.target.value)}
            disabled={formulario.pending}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
          <label
            htmlFor={`${id}-doc-sustento`}
            className="block text-xs font-bold text-slate-700 uppercase tracking-wider"
          >
            Sustento Documental — Informe Técnico ({sustentoObligatorio ? "obligatorio" : "opcional / laboratorio"})
          </label>
          <select
            id={`${id}-doc-sustento`}
            aria-label="Informe Técnico de sustento"
            value={documentoInternoId}
            onChange={(e) => setDocumentoInternoId(e.target.value)}
            disabled={formulario.pending}
            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
          >
            <option value="">
              {docsInfSustentoValidos.length === 0
                ? "-- Sin Informe Técnico en REVISION_CONFORME / EMITIDO --"
                : "-- Seleccione Informe Técnico aprobado en revisión (opcional) --"}
            </option>
            {docsInfSustentoValidos.map((d) => (
              <option key={d.documento_interno_id} value={d.documento_interno_id}>
                INF {d.version_documental ? `v${d.version_documental} ` : ""}·{" "}
                {d.numero_documento || "Sin correlativo"} · {d.estado_revision || d.estado} — {d.asunto}
              </option>
            ))}
            {docsInfBorradorSinConformidad.map((d) => (
              <option
                key={d.documento_interno_id}
                value={d.documento_interno_id}
                disabled
              >
                [NO APTO - {d.estado_revision || d.estado}] INF · {d.asunto}
              </option>
            ))}
          </select>
          {docsInfBorradorSinConformidad.length > 0 && docsInfSustentoValidos.length === 0 && (
            <p className="text-[11px] text-amber-800 font-medium">
              Un informe en borrador sin conformidad de revisión independiente no puede sustentar el acto ATENDER.
            </p>
          )}
          {intento && requiereSeleccionValidaInf && (
            <p className="text-xs text-rose-700 font-medium">
              Debe seleccionar un Informe Técnico válido con conformidad de revisión antes de continuar.
            </p>
          )}
        </div>

        <div className="pt-2">
          <label className="flex items-start gap-2.5 cursor-pointer text-xs font-medium text-slate-900" htmlFor={`${id}-confirmacion`}>
            <input
              ref={confirmacionRef}
              id={`${id}-confirmacion`}
              type="checkbox"
              checked={confirmado}
              onChange={(e) => setConfirmado(e.target.checked)}
              disabled={formulario.pending}
              className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            <span>
              {esIntermediaTecnica
                ? "Confirmo que he evaluado técnicamente la solicitud y el cumplimiento de requisitos académicos, emitiendo dictamen procedente para posterior elevación a Dirección."
                : "Confirmo la emisión formal del acto administrativo y su remisión inmediata a la Casilla Electrónica del administrado."}
            </span>
          </label>
          {intento && !confirmado && (
            <p className="text-xs text-rose-700 mt-1 font-medium pl-6">
              Debe marcar la confirmación formal antes de emitir la atención.
            </p>
          )}
        </div>

        {formulario.error && (
          <p role="alert" className="p-2.5 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800 font-medium">
            {formulario.error}
          </p>
        )}

        <div className="flex justify-end gap-2.5 pt-4 border-t border-slate-200">
          <button
            type="button"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
            disabled={formulario.pending}
            onClick={cerrar}
          >
            Cancelar
          </button>
          <button
            type="submit"
            className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800 transition shadow-sm disabled:opacity-50"
            disabled={formulario.pending || !accion.disponible}
          >
            {formulario.pending
              ? "Registrando..."
              : esIntermediaTecnica
                ? "Confirmar Dictamen Técnico"
                : "Emitir Resolución y Notificar"}
          </button>
        </div>
      </form>
    </AccionModal>
  );
}
