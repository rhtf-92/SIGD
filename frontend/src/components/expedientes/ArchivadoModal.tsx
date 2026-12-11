import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { ModalAccionProps, ResultadoArchivado, SolicitudArchivado } from "../../types/expedienteActions";
import { rutaDoc, type CondicionPrevalidacionArchivoDto, type PrevalidacionArchivoDto } from "../../pages/expedientes/rutadoc/rutadoc.service";
import type { DocumentoExpedienteResumenDto, ReglaActuacionRutaDocDto } from "../../services/motorDocumental.service";
import { useFormularioExpediente } from "../../hooks/useFormularioExpediente";
import AccionModal from "./AccionModal";

export type ArchivadoModalProps = ModalAccionProps<SolicitudArchivado, ResultadoArchivado> & {
  prevalidacion?: PrevalidacionArchivoDto | null;
  bloqueadoPorCapacidad?: boolean;
  motivoBloqueo?: string | null;
  documentosSustento?: readonly DocumentoExpedienteResumenDto[];
  reglasSustento?: readonly ReglaActuacionRutaDocDto[];
};

const DEFAULT_TIPOS_HABILITADOS_ARCHIVO = new Set(["PROV", "MEM", "INF"]);

interface DocumentoEvaluadoArchivo {
  doc: DocumentoExpedienteResumenDto;
  elegible: boolean;
  motivo: string;
}

function evaluarDocumentoParaArchivado(
  doc: DocumentoExpedienteResumenDto,
  expediente: ArchivadoModalProps["expediente"],
  tiposHabilitados: Set<string>,
): DocumentoEvaluadoArchivo {
  if (doc.estado === "ANULADO") {
    return { doc, elegible: false, motivo: "Documento anulado; no puede sustentar el archivamiento." };
  }
  if (!tiposHabilitados.has(doc.tipo_documental_codigo)) {
    return {
      doc,
      elegible: false,
      motivo: `Tipo ${doc.tipo_documental_codigo} no habilitado por las reglas RutaDoc para ARCHIVAR.`,
    };
  }
  if (expediente.unidadOrigenId && doc.area_emisora_id !== expediente.unidadOrigenId) {
    return {
      doc,
      elegible: false,
      motivo: `Emitido por ${doc.area_emisora_codigo} (distinta a la unidad de custodia actual).`,
    };
  }
  const shaDisponible = Boolean(doc.sha256_firmado || doc.sha256_preliminar);
  if (!shaDisponible) {
    return { doc, elegible: false, motivo: "Sin huella SHA-256 de integridad registrada." };
  }
  const esEmitido = doc.estado === "EMITIDO";
  const esInfRevisadoConforme =
    doc.tipo_documental_codigo === "INF" && doc.estado_revision === "REVISION_CONFORME";
  if (!esEmitido && !esInfRevisadoConforme) {
    const estadoMostrado =
      doc.tipo_documental_codigo === "INF" && doc.estado_revision
        ? `${doc.estado} / ${doc.estado_revision}`
        : doc.estado;
    return {
      doc,
      elegible: false,
      motivo: `Estado ${estadoMostrado} no concluido; requiere emisión formal o revisión técnica conforme.`,
    };
  }
  return {
    doc,
    elegible: true,
    motivo: esInfRevisadoConforme
      ? `Apto (lab): Informe técnico v${doc.version_documental ?? 1} con revisión independiente conforme vinculado a ${expediente.codigo}.`
      : `Apto: ${doc.tipo_documental_codigo} ${doc.estado} v${doc.version_documental ?? 1} emitido por ${doc.area_emisora_codigo} y vinculado a ${expediente.codigo}.`,
  };
}

function badgeEstadoCondicion(estado: CondicionPrevalidacionArchivoDto["estado"]): {
  texto: string;
  clases: string;
} {
  switch (estado) {
    case "CUMPLIDA":
      return { texto: "Cumplida", clases: "bg-emerald-100 text-emerald-800 border-emerald-200" };
    case "PENDIENTE":
      return { texto: "Pendiente", clases: "bg-rose-100 text-rose-800 border-rose-200" };
    case "NO_VERIFICABLE":
      return { texto: "No verificable", clases: "bg-amber-100 text-amber-900 border-amber-300" };
    case "NO_APLICABLE":
    default:
      return { texto: "No aplicable", clases: "bg-slate-100 text-slate-700 border-slate-200" };
  }
}

export default function ArchivadoModal(props: ArchivadoModalProps) {
  return props.open ? <FormularioArchivado key={props.expediente.id} {...props} /> : null;
}

function FormularioArchivado({
  expediente,
  accion,
  onClose,
  prevalidacion,
  bloqueadoPorCapacidad,
  motivoBloqueo,
  documentosSustento = [],
  reglasSustento = [],
}: ArchivadoModalProps) {
  const id = useId();
  const [estante, setEstante] = useState("EST-04");
  const [balda, setBalda] = useState("B-02");
  const [caja, setCaja] = useState("CAJ-2026-11");
  const [observaciones, setObservaciones] = useState("Legajo completo foliado y clasificado en custodia física del Archivo Central.");
  const [documentoSustentoId, setDocumentoSustentoId] = useState("");
  const [errorDocumentoSustento, setErrorDocumentoSustento] = useState("");
  const [confirmado, setConfirmado] = useState(false);
  const [intento, setIntento] = useState(false);

  const estanteRef = useRef<HTMLInputElement>(null);
  const baldaRef = useRef<HTMLInputElement>(null);
  const cajaRef = useRef<HTMLInputElement>(null);
  const confirmacionRef = useRef<HTMLInputElement>(null);
  const formulario = useFormularioExpediente(accion);
  const [sugerenciaAuto, setSugerenciaAuto] = useState<Awaited<ReturnType<typeof rutaDoc.archivoSugerido>> | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    void rutaDoc
      .archivoSugerido(expediente.id, ctrl.signal)
      .then((sug) => {
        setSugerenciaAuto(sug);
        if (sug.estante) setEstante(sug.estante);
        if (sug.balda) setBalda(sug.balda);
        if (sug.caja) setCaja(sug.caja);
        if (sug.observaciones) setObservaciones(sug.observaciones);
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [expediente.id]);

  const tiposReglaArchivar = reglasSustento
    .filter((r) => r.modo_sustento !== "NO_REQUIERE")
    .map((r) => r.tipo_documental_codigo);
  const conjuntoTiposHabilitados =
    tiposReglaArchivar.length > 0 ? new Set(tiposReglaArchivar) : DEFAULT_TIPOS_HABILITADOS_ARCHIVO;

  const docsEvaluados = documentosSustento.map((d) =>
    evaluarDocumentoParaArchivado(d, expediente, conjuntoTiposHabilitados),
  );
  const docsElegibles = docsEvaluados.filter((e) => e.elegible);
  const docsBloqueados = docsEvaluados.filter((e) => !e.elegible);
  const exigeObligatorio = reglasSustento.some((r) => r.modo_sustento === "OBLIGATORIO");
  const seleccionadoEval = docsEvaluados.find((e) => e.doc.documento_interno_id === documentoSustentoId) ?? null;

  const prevalidacionBloqueada = Boolean(
    bloqueadoPorCapacidad || (prevalidacion && !prevalidacion.elegible),
  );
  const puedeConfirmarArchivo = Boolean(accion.disponible && !prevalidacionBloqueada);
  const camposValidos = estante.trim().length > 0 && balda.trim().length > 0 && caja.trim().length > 0;

  function cerrar() {
    if (!formulario.pending) {
      accion.restablecer();
      onClose();
    }
  }

  function enviar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (formulario.pending || prevalidacionBloqueada) return;
    setIntento(true);
    const errorDoc =
      exigeObligatorio && !documentoSustentoId.trim()
        ? "La política vigente exige seleccionar un documento de sustento apto antes de archivar."
        : seleccionadoEval && !seleccionadoEval.elegible
          ? seleccionadoEval.motivo
          : "";
    setErrorDocumentoSustento(errorDoc);
    if (!estante.trim()) {
      estanteRef.current?.focus();
      return;
    }
    if (!balda.trim()) {
      baldaRef.current?.focus();
      return;
    }
    if (!caja.trim()) {
      cajaRef.current?.focus();
      return;
    }
    if (errorDoc) {
      return;
    }
    if (!confirmado) {
      confirmacionRef.current?.focus();
      return;
    }

    const shaSeleccionado = seleccionadoEval
      ? (seleccionadoEval.doc.sha256_firmado ?? seleccionadoEval.doc.sha256_preliminar ?? undefined) || undefined
      : undefined;

    const payload: SolicitudArchivado = {
      expediente,
      estante: estante.trim(),
      balda: balda.trim(),
      caja: caja.trim(),
      observaciones: observaciones.trim() || undefined,
      documento_interno_id: documentoSustentoId || undefined,
      ...(documentoSustentoId && seleccionadoEval
        ? {
            version_documental_esperada: seleccionadoEval.doc.version_documental ?? 1,
            ...(shaSeleccionado ? { sha256_documento_esperado: shaSeleccionado } : {}),
          }
        : {}),
    };

    void formulario.enviar(payload, () => {
      setConfirmado(false);
      setIntento(false);
      setDocumentoSustentoId("");
      setErrorDocumentoSustento("");
      onClose();
    });
  }

  return (
    <AccionModal
      titulo="Archivar Expediente Formalmente"
      descripcion={`Expediente ${expediente.codigo}. Registro del depósito y custodia física en el Archivo Institucional.`}
      pending={formulario.pending}
      onClose={cerrar}
    >
      <div className="rounded-lg bg-slate-50 border border-slate-300 p-3 text-xs text-slate-900 mb-3 space-y-1">
        <p className="font-semibold">Clasificación Automática del Archivo Institucional:</p>
        {sugerenciaAuto ? (
          <>
            <p className="font-mono text-[11px] font-bold text-slate-900">
              {sugerenciaAuto.codigoArchivo} · {sugerenciaAuto.serieCodigo} ({sugerenciaAuto.serieNombre})
            </p>
            <p className="text-[11px] text-slate-600">{sugerenciaAuto.resumenHistorial}</p>
          </>
        ) : (
          <p className="text-slate-600">
            El sistema asigna automáticamente estante, balda, caja y serie según el tipo de trámite, número e historial.
          </p>
        )}
      </div>

      {prevalidacion && (
        <div
          data-testid="prevalidacion-archivo-panel"
          className="mb-4 rounded-xl border border-slate-200 bg-slate-50/80 p-3 space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-800">
              Prevalidación de Archivamiento
            </span>
            <span
              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                prevalidacion.elegible
                  ? "bg-emerald-100 text-emerald-800 border-emerald-200"
                  : "bg-rose-100 text-rose-800 border-rose-200"
              }`}
            >
              {prevalidacion.elegible ? "Apto para archivar" : "Archivamiento bloqueado"}
            </span>
          </div>

          {!prevalidacion.elegible && (prevalidacion.motivoBloqueoPrincipal || motivoBloqueo) && (
            <p className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-xs font-medium text-rose-900">
              {prevalidacion.motivoBloqueoPrincipal ?? motivoBloqueo}
            </p>
          )}

          <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
            {prevalidacion.condiciones.map((c) => {
              const badge = badgeEstadoCondicion(c.estado);
              return (
                <div
                  key={c.codigo}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[11px] space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="font-semibold text-slate-900">{c.nombre}</span>
                    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${badge.clases}`}>
                      {badge.texto}
                    </span>
                  </div>
                  {c.evidencia && (
                    <p className="text-slate-600">
                      <span className="font-medium">Evidencia:</span> {c.evidencia}
                    </p>
                  )}
                  {c.motivoBloqueo && (
                    <p className="text-rose-800 font-medium">
                      <span className="font-semibold">Bloqueo:</span> {c.motivoBloqueo}
                    </p>
                  )}
                  {c.accionPendiente && (
                    <p className="text-amber-900">
                      <span className="font-medium">Acción pendiente:</span> {c.accionPendiente}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {!prevalidacion && prevalidacionBloqueada && (
        <div
          role="alert"
          className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs font-medium text-rose-900"
        >
          {motivoBloqueo ?? "La prevalidación de archivamiento no se completó o presenta bloqueos vigentes."}
        </div>
      )}

      <form noValidate onSubmit={enviar} className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <div>
            <label htmlFor={`${id}-estante`} className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Estante / Módulo *
            </label>
            <input
              id={`${id}-estante`}
              ref={estanteRef}
              data-foco-inicial
              type="text"
              className="w-full rounded-lg border border-slate-300 p-2 text-xs text-slate-900 focus:border-amber-600 focus:ring-1 focus:ring-amber-600"
              required
              value={estante}
              onChange={(e) => setEstante(e.target.value)}
              disabled={formulario.pending}
            />
          </div>
          <div>
            <label htmlFor={`${id}-balda`} className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Balda / Nivel *
            </label>
            <input
              id={`${id}-balda`}
              ref={baldaRef}
              type="text"
              className="w-full rounded-lg border border-slate-300 p-2 text-xs text-slate-900 focus:border-amber-600 focus:ring-1 focus:ring-amber-600"
              required
              value={balda}
              onChange={(e) => setBalda(e.target.value)}
              disabled={formulario.pending}
            />
          </div>
          <div>
            <label htmlFor={`${id}-caja`} className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Caja / Archivador *
            </label>
            <input
              id={`${id}-caja`}
              ref={cajaRef}
              type="text"
              className="w-full rounded-lg border border-slate-300 p-2 text-xs text-slate-900 focus:border-amber-600 focus:ring-1 focus:ring-amber-600"
              required
              value={caja}
              onChange={(e) => setCaja(e.target.value)}
              disabled={formulario.pending}
            />
          </div>
        </div>
        {intento && !camposValidos && (
          <p className="text-xs text-rose-700 font-medium">
            Estante, balda y caja son campos obligatorios para el inventario físico.
          </p>
        )}

        <div>
          <label htmlFor={`${id}-doc-sustento`} className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
            Sustento documental institucional ({exigeObligatorio ? "obligatorio por política" : "opcional"})
          </label>
          <p className="text-[11px] text-slate-600 mb-1.5">
            Opcional: puede asociar un documento institucional consolidado o emitido de esta unidad (PROV, MEM o INF conforme) para respaldar el movimiento de archivo. No omite la prevalidación obligatoria.
          </p>
          {docsElegibles.length > 0 || docsBloqueados.length > 0 ? (
            <select
              id={`${id}-doc-sustento`}
              data-testid="select-sustento-archivo"
              className="w-full rounded-lg border border-slate-300 bg-white p-2 text-xs text-slate-900 focus:border-amber-600 focus:ring-1 focus:ring-amber-600"
              value={documentoSustentoId}
              onChange={(event) => {
                setDocumentoSustentoId(event.target.value);
                if (errorDocumentoSustento) {
                  setErrorDocumentoSustento("");
                }
              }}
              disabled={formulario.pending}
              aria-invalid={Boolean(errorDocumentoSustento)}
            >
              <option value="">
                Sin documento institucional adjunto (solo inventario físico)
              </option>
              {docsElegibles.map(({ doc }) => (
                <option key={doc.documento_interno_id} value={doc.documento_interno_id}>
                  [{doc.tipo_documental_codigo}] v{doc.version_documental ?? 1} · {doc.estado_revision || doc.estado} · {doc.numero_documento || "Sin numeración"} — {doc.asunto}
                </option>
              ))}
              {docsBloqueados.map(({ doc }) => (
                <option key={doc.documento_interno_id} value={doc.documento_interno_id} disabled>
                  [NO APTO - {doc.estado_revision || doc.estado}] {doc.tipo_documental_codigo} v{doc.version_documental ?? 1} · {doc.area_emisora_codigo} — {doc.asunto}
                </option>
              ))}
            </select>
          ) : (
            <p
              data-testid="sin-docs-sustento-archivo"
              className="text-[11px] text-slate-600 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
            >
              No existen documentos institucionales vinculados listos para asociar; si la prevalidación está apta, puede archivar únicamente con el inventario físico.
            </p>
          )}
          {seleccionadoEval && (
            <div
              data-testid="resumen-sustento-archivo"
              className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50/70 p-2.5 text-[11px] text-slate-800 space-y-0.5"
            >
              <div className="font-semibold text-slate-900">
                Documento: {seleccionadoEval.doc.numero_documento || seleccionadoEval.doc.asunto} ({seleccionadoEval.doc.asunto})
              </div>
              <div>
                Tipo: <strong>{seleccionadoEval.doc.tipo_documental_codigo}</strong> ({seleccionadoEval.doc.tipo_documental_nombre}) ·
                Versión: <strong>v{seleccionadoEval.doc.version_documental ?? 1}</strong> ·
                Estado: <strong>{seleccionadoEval.doc.estado_revision || seleccionadoEval.doc.estado}</strong>
              </div>
              <div>
                Unidad emisora: <strong>{seleccionadoEval.doc.area_emisora_codigo}</strong> ({seleccionadoEval.doc.area_emisora_nombre}) ·
                Expediente: <strong>{expediente.codigo}</strong>
              </div>
              <div className="text-emerald-900 font-medium">{seleccionadoEval.motivo}</div>
            </div>
          )}
          {docsBloqueados.length > 0 && (
            <ul
              data-testid="bloqueos-sustento-archivo"
              className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded px-2.5 py-2 mt-1.5 space-y-1"
            >
              {docsBloqueados.map(({ doc, motivo }) => (
                <li key={doc.documento_interno_id}>
                  <strong>
                    {doc.tipo_documental_codigo} v{doc.version_documental ?? 1} ({doc.estado_revision || doc.estado} · {doc.area_emisora_codigo}):
                  </strong>{" "}
                  {doc.asunto} — <span>{motivo}</span>
                </li>
              ))}
            </ul>
          )}
          {errorDocumentoSustento && (
            <p className="text-xs text-rose-700 mt-1 font-medium">{errorDocumentoSustento}</p>
          )}
        </div>

        <div>
          <label htmlFor={`${id}-observaciones`} className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
            Observaciones del Depósito (opcional)
          </label>
          <textarea
            id={`${id}-observaciones`}
            rows={2}
            className="w-full rounded-lg border border-slate-300 p-2.5 text-xs text-slate-900 focus:border-amber-600 focus:ring-1 focus:ring-amber-600"
            value={observaciones}
            onChange={(e) => setObservaciones(e.target.value)}
            disabled={formulario.pending}
          />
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
              className="mt-0.5 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
            />
            <span>
              Confirmo que el expediente ha sido inventariado físicamente y depositado en la ubicación declarada.
            </span>
          </label>
          {intento && !confirmado && (
            <p className="text-xs text-rose-700 mt-1 font-medium pl-6">
              Debe marcar la confirmación antes de archivar el expediente.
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
            className="rounded-lg bg-amber-700 px-4 py-2 text-xs font-bold text-white hover:bg-amber-800 transition shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
            disabled={formulario.pending || !puedeConfirmarArchivo}
          >
            {formulario.pending ? "Archivando..." : "Confirmar Archivado"}
          </button>
        </div>
      </form>
    </AccionModal>
  );
}
