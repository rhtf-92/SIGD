import { useId, useRef, useState } from "react";
import type { FormEvent } from "react";

import type { EstadoRecurso } from "../../types/ccdArchivistica";
import type { ModalAccionProps, ResultadoDerivacion, SolicitudDerivacion, UnidadDestino } from "../../types/expedienteActions";
import type { DocumentoExpedienteResumenDto, ReglaActuacionRutaDocDto } from "../../services/motorDocumental.service";
import {
  abrirBlobPdfEnNuevaPestana,
  descargarVistaPreviaProveidoPdf,
  type ContextoDerivacionInteligenteDto,
} from "../../services/derivacionInteligente.service";
import { normalizarMotivo, validarDerivacion } from "../../utils/expedienteActions";
import { useFormularioExpediente } from "../../hooks/useFormularioExpediente";
import AccionModal from "./AccionModal";

export interface DerivacionModalProps extends ModalAccionProps<SolicitudDerivacion, ResultadoDerivacion> {
  unidades: EstadoRecurso<readonly UnidadDestino[]>;
  destinoSugeridoId?: string;
  destinoSugeridoNombre?: string;
  documentosSustento?: readonly DocumentoExpedienteResumenDto[];
  reglasSustento?: readonly ReglaActuacionRutaDocDto[];
  contextoInteligente?: ContextoDerivacionInteligenteDto | null;
}

function generarClaveIdempotencia(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `deriv-${crypto.randomUUID()}`;
  }
  return `deriv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function DerivacionModal(props: DerivacionModalProps) {
  return props.open ? (
    <FormularioDerivacion
      key={`${props.expediente.id}-${props.contextoInteligente ? "ctx" : "base"}`}
      {...props}
    />
  ) : null;
}

interface DocumentoEvaluadoDerivacion {
  doc: DocumentoExpedienteResumenDto;
  elegible: boolean;
  motivo: string;
}

function evaluarDocumentoParaDerivacion(
  doc: DocumentoExpedienteResumenDto,
  expediente: DerivacionModalProps["expediente"],
  tiposHabilitados: Set<string> | null,
): DocumentoEvaluadoDerivacion {
  if (doc.estado === "ANULADO") {
    return { doc, elegible: false, motivo: "Documento anulado; no puede sustentar derivación." };
  }
  if (tiposHabilitados && !tiposHabilitados.has(doc.tipo_documental_codigo)) {
    return {
      doc,
      elegible: false,
      motivo: `Tipo ${doc.tipo_documental_codigo} no habilitado por las reglas RutaDoc para DERIVAR.`,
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
  const esEmitidoOFirmado = doc.estado === "EMITIDO" || doc.estado === "FIRMADO";
  const esInfRevisadoConforme =
    doc.tipo_documental_codigo === "INF" && doc.estado_revision === "REVISION_CONFORME";
  if (!esEmitidoOFirmado && !esInfRevisadoConforme) {
    const estadoMostrado =
      doc.tipo_documental_codigo === "INF" && doc.estado_revision
        ? `${doc.estado} / ${doc.estado_revision}`
        : doc.estado;
    return {
      doc,
      elegible: false,
      motivo: `Estado ${estadoMostrado} no concluido; requiere consolidación, emisión o revisión independiente conforme.`,
    };
  }
  return {
    doc,
    elegible: true,
    motivo: esInfRevisadoConforme
      ? `Habilitado (lab): Informe técnico v${doc.version_documental ?? 1} con revisión independiente conforme, vinculado a ${expediente.codigo}.`
      : `Habilitado: ${doc.tipo_documental_codigo} ${doc.estado} v${doc.version_documental ?? 1} emitido por ${doc.area_emisora_codigo} y vinculado a ${expediente.codigo}.`,
  };
}

function FormularioDerivacion({
  expediente,
  unidades,
  accion,
  onClose,
  destinoSugeridoId,
  destinoSugeridoNombre,
  documentosSustento = [],
  reglasSustento = [],
  contextoInteligente = null,
}: DerivacionModalProps) {
  const id = useId();
  const destinoInicial =
    destinoSugeridoId || contextoInteligente?.procedimiento_tupa?.unidad_responsable_id || "";
  const destinoNombreInicial =
    destinoSugeridoNombre ||
    contextoInteligente?.procedimiento_tupa?.unidad_responsable_nombre ||
    undefined;

  const [destino, setDestino] = useState(destinoInicial);
  const [proveido, setProveido] = useState(
    contextoInteligente?.borrador_proveido?.instruccion_sugerida ?? "",
  );
  const [asuntoProveido, setAsuntoProveido] = useState(
    contextoInteligente?.borrador_proveido?.asunto_sugerido ?? "",
  );
  const [generarProveidoAuto, setGenerarProveidoAuto] = useState(Boolean(contextoInteligente));
  const [mostrarVistaPrevia, setMostrarVistaPrevia] = useState(false);
  const [cargandoPreviewPdf, setCargandoPreviewPdf] = useState(false);
  const [errorPreviewPdf, setErrorPreviewPdf] = useState<string | null>(null);
  const [justificacionDesviacion, setJustificacionDesviacion] = useState("");
  const [documentoSustentoId, setDocumentoSustentoId] = useState("");
  const [errores, setErrores] = useState({
    unidadDestinoId: "",
    proveido: "",
    justificacionDesviacion: "",
    documentoSustentoId: "",
  });

  const destinoRef = useRef<HTMLSelectElement>(null);
  const proveidoRef = useRef<HTMLTextAreaElement>(null);
  const justificacionRef = useRef<HTMLTextAreaElement>(null);
  const claveIdempotenciaRef = useRef<{ firma: string; clave: string } | null>(null);

  const formulario = useFormularioExpediente(accion);
  const opciones = unidades.estado === "listo" ? unidades.datos : [];
  const esDesviacion = Boolean(destinoInicial && destino && destino !== destinoInicial);

  const unidadDestinoSeleccionada = opciones.find((u) => u.id === destino) ?? null;
  const esDestinoSugeridoSeleccionado = Boolean(
    contextoInteligente?.destino_sugerido &&
      destino === contextoInteligente.destino_sugerido.areaId,
  );
  const destinatarioNombreDetectado = esDestinoSugeridoSeleccionado
    ? contextoInteligente?.destino_sugerido?.destinatarioNombre ?? null
    : null;
  const destinatarioCargoDetectado = esDestinoSugeridoSeleccionado
    ? contextoInteligente?.destino_sugerido?.destinatarioCargo ?? null
    : null;

  const tiposReglaDerivar = reglasSustento
    .filter((r) => r.modo_sustento !== "NO_REQUIERE")
    .map((r) => r.tipo_documental_codigo);
  const conjuntoTiposHabilitados = tiposReglaDerivar.length > 0 ? new Set(tiposReglaDerivar) : null;

  const docsEvaluados = documentosSustento.map((d) =>
    evaluarDocumentoParaDerivacion(d, expediente, conjuntoTiposHabilitados),
  );
  const docsElegibles = docsEvaluados.filter((e) => e.elegible);
  const docsBloqueados = docsEvaluados.filter((e) => !e.elegible);
  const exigeObligatorio =
    !generarProveidoAuto && reglasSustento.some((r) => r.modo_sustento === "OBLIGATORIO");
  const seleccionadoEval =
    docsEvaluados.find((e) => e.doc.documento_interno_id === documentoSustentoId) ?? null;

  const docVinculadosPrev = contextoInteligente?.documentos_vinculados ?? [];

  function cerrar() {
    if (!formulario.pending && !cargandoPreviewPdf) {
      claveIdempotenciaRef.current = null;
      accion.restablecer();
      onClose();
    }
  }

  async function manejarVistaPreviaPdf() {
    if (!destino || !normalizarMotivo(proveido)) {
      setErrorPreviewPdf(
        "Seleccione el área destinataria e indique la instrucción o motivo antes de generar la vista previa PDF.",
      );
      return;
    }
    setCargandoPreviewPdf(true);
    setErrorPreviewPdf(null);
    try {
      const blob = await descargarVistaPreviaProveidoPdf(expediente.id, {
        area_destino_id: destino,
        proveido: normalizarMotivo(proveido),
        asunto_proveido: asuntoProveido.trim() || undefined,
        destinatario_nombre: destinatarioNombreDetectado,
        destinatario_cargo: destinatarioCargoDetectado,
      });
      abrirBlobPdfEnNuevaPestana(
        blob,
        `vista-previa-proveido-${expediente.codigo || expediente.id.slice(0, 8)}.pdf`,
      );
    } catch {
      setErrorPreviewPdf("No se pudo generar la vista previa PDF del Proveído en este momento.");
    } finally {
      setCargandoPreviewPdf(false);
    }
  }

  function enviar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (formulario.pending) return;

    const validacion = validarDerivacion(
      destino,
      proveido,
      expediente,
      opciones,
      destinoInicial || undefined,
      justificacionDesviacion,
    );
    const errorDocSustento =
      exigeObligatorio && !documentoSustentoId.trim()
        ? "La política documental vigente exige seleccionar un documento consolidado o emitido para ejecutar esta derivación."
        : seleccionadoEval && !seleccionadoEval.elegible
          ? seleccionadoEval.motivo
          : "";
    setErrores({
      unidadDestinoId: validacion.unidadDestinoId,
      proveido: validacion.proveido,
      justificacionDesviacion: validacion.justificacionDesviacion ?? "",
      documentoSustentoId: errorDocSustento,
    });
    if (validacion.unidadDestinoId) {
      destinoRef.current?.focus();
      return;
    }
    if (validacion.proveido) {
      proveidoRef.current?.focus();
      return;
    }
    if (validacion.justificacionDesviacion) {
      justificacionRef.current?.focus();
      return;
    }
    if (errorDocSustento) return;

    const usaProveidoAuto = Boolean(generarProveidoAuto && !documentoSustentoId);
    const firmaPeticion = JSON.stringify({
      expedienteId: expediente.id,
      destino,
      proveido: normalizarMotivo(proveido),
      asunto: asuntoProveido.trim(),
      usaProveidoAuto,
      documentoSustentoId,
      justificacionDesviacion: esDesviacion ? normalizarMotivo(justificacionDesviacion) : "",
    });
    if (!claveIdempotenciaRef.current || claveIdempotenciaRef.current.firma !== firmaPeticion) {
      claveIdempotenciaRef.current = {
        firma: firmaPeticion,
        clave: generarClaveIdempotencia(),
      };
    }

    const shaSeleccionado = seleccionadoEval
      ? (seleccionadoEval.doc.sha256_firmado ?? seleccionadoEval.doc.sha256_preliminar ?? undefined) ||
        undefined
      : undefined;

    void formulario.enviar(
      {
        expediente,
        unidadDestinoId: destino,
        proveido: normalizarMotivo(proveido),
        justificacion_desviacion: esDesviacion ? normalizarMotivo(justificacionDesviacion) : undefined,
        ...(usaProveidoAuto
          ? {
              generar_proveido_automatico: true,
              ...(asuntoProveido.trim() ? { asunto_proveido: asuntoProveido.trim() } : {}),
              ...(destinatarioNombreDetectado
                ? { destinatario_nombre: destinatarioNombreDetectado }
                : {}),
              ...(destinatarioCargoDetectado
                ? { destinatario_cargo: destinatarioCargoDetectado }
                : {}),
            }
          : {}),
        documento_interno_id: documentoSustentoId || undefined,
        ...(documentoSustentoId && seleccionadoEval
          ? {
              version_documental_esperada: seleccionadoEval.doc.version_documental ?? 1,
              ...(shaSeleccionado ? { sha256_documento_esperado: shaSeleccionado } : {}),
            }
          : {}),
        clave_idempotencia: claveIdempotenciaRef.current.clave,
      },
      () => {
        claveIdempotenciaRef.current = null;
        setDestino("");
        setProveido("");
        setAsuntoProveido("");
        setJustificacionDesviacion("");
        setDocumentoSustentoId("");
        onClose();
      },
    );
  }

  return (
    <AccionModal
      titulo="Derivar expediente"
      descripcion={`Expediente ${expediente.codigo}. El proveído motivará el pase formal a la unidad orgánica competente.`}
      pending={formulario.pending}
      onClose={cerrar}
    >
      <form noValidate onSubmit={enviar}>
        {contextoInteligente && (
          <div
            data-testid="identidad-remitente-autocompletada"
            className="rounded-xl border border-slate-200 bg-slate-50/90 p-3 text-xs text-slate-800 mb-3 space-y-1"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-slate-900">Remitente y Origen Autocompletados</span>
              <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                Plantilla PROVEIDO_A4_V1
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-0.5 text-[11px]">
              <div>
                <span className="font-semibold text-slate-500">Remitente: </span>
                <span>{contextoInteligente.remitente.nombreCompleto}</span>
              </div>
              <div>
                <span className="font-semibold text-slate-500">Cargo / Rol: </span>
                <span>
                  {contextoInteligente.remitente.cargoNombre} · {contextoInteligente.remitente.rolNombre}
                </span>
              </div>
              <div>
                <span className="font-semibold text-slate-500">Área de origen: </span>
                <span>
                  {contextoInteligente.expediente.area_actual_nombre ??
                    contextoInteligente.remitente.areaNombre ??
                    "Mesa de Partes"}
                  {contextoInteligente.expediente.area_actual_codigo
                    ? ` (${contextoInteligente.expediente.area_actual_codigo})`
                    : ""}
                </span>
              </div>
              <div>
                <span className="font-semibold text-slate-500">Procedimiento: </span>
                <span>
                  {contextoInteligente.procedimiento_tupa.nombre ??
                    contextoInteligente.expediente.asunto}
                </span>
              </div>
            </div>
            {contextoInteligente.jerarquia_documental && (
              <div className="mt-2 rounded-lg border border-indigo-200 bg-indigo-50/70 px-2.5 py-1.5 text-[11px] text-indigo-950">
                <span className="font-bold">
                  Criterio jerárquico ({contextoInteligente.jerarquia_documental.relacion} ·{" "}
                  {contextoInteligente.jerarquia_documental.tipo_documental_sugerido}):{" "}
                </span>
                <span>{contextoInteligente.jerarquia_documental.regla_aplicada}</span>
              </div>
            )}
          </div>
        )}

        {destinoNombreInicial && (
          <div className="rounded-xl border border-blue-200 bg-blue-50/80 p-3 text-xs text-blue-900 mb-3 flex items-start gap-2">
            <span className="text-base shrink-0" aria-hidden="true">💡</span>
            <div>
              <span className="font-bold">Destino sugerido según TUPA: </span>
              <span>{destinoNombreInicial}</span>
              {destinatarioNombreDetectado && (
                <p className="text-[11px] text-blue-800 mt-0.5">
                  Destinatario detectado: <strong>{destinatarioNombreDetectado}</strong>
                  {destinatarioCargoDetectado ? ` (${destinatarioCargoDetectado})` : ""}
                </p>
              )}
              <p className="text-[11px] text-blue-700 mt-0.5">
                Puede confirmar esta unidad orgánica sugerida o seleccionar un destino diferente según corresponda.
              </p>
            </div>
          </div>
        )}

        <div className="m03-field">
          <label htmlFor={`${id}-destino`}>Unidad de destino (obligatoria)</label>
          <select
            id={`${id}-destino`}
            ref={destinoRef}
            data-foco-inicial
            className="input-sigd"
            value={destino}
            onChange={(event) => setDestino(event.target.value)}
            required
            disabled={formulario.pending || unidades.estado !== "listo"}
            aria-invalid={Boolean(errores.unidadDestinoId)}
            aria-describedby={errores.unidadDestinoId ? `${id}-destino-error` : undefined}
          >
            <option value="">Seleccione una unidad</option>
            {opciones.map((unidad) => {
              const noHabilitada = !unidad.habilitada;
              const esOrigen = unidad.id === expediente.unidadOrigenId;
              const noEnrutable = unidad.enrutable === false;
              const disabled = noHabilitada || esOrigen || noEnrutable;
              let sufijo = "";
              if (esOrigen) sufijo = " (unidad de origen)";
              else if (noEnrutable) sufijo = " (no enrutable: sin personal habilitado)";

              return (
                <option key={unidad.id} value={unidad.id} disabled={disabled}>
                  {unidad.nombre}
                  {sufijo}
                </option>
              );
            })}
          </select>
          {errores.unidadDestinoId ? (
            <p id={`${id}-destino-error`} className="m03-error">
              {errores.unidadDestinoId}
            </p>
          ) : null}
        </div>

        {unidades.estado === "cargando" ? (
          <p role="status">Cargando unidades…</p>
        ) : unidades.estado === "error" ? (
          <p role="alert" className="m03-alert">
            {unidades.mensaje}
          </p>
        ) : opciones.length === 0 ? (
          <p role="status">No hay unidades de destino disponibles.</p>
        ) : null}

        {esDesviacion && (
          <div className="m03-field">
            <label htmlFor={`${id}-justificacion`}>
              Justificación de desviación TUPA (obligatoria al cambiar de unidad sugerida)
            </label>
            <textarea
              id={`${id}-justificacion`}
              ref={justificacionRef}
              className="input-sigd"
              value={justificacionDesviacion}
              onChange={(event) => setJustificacionDesviacion(event.target.value)}
              required
              disabled={formulario.pending}
              placeholder="Indique el motivo técnico o administrativo para derivar a un área distinta a la sugerida por TUPA..."
              aria-invalid={Boolean(errores.justificacionDesviacion)}
              aria-describedby={errores.justificacionDesviacion ? `${id}-justificacion-error` : undefined}
            />
            {errores.justificacionDesviacion ? (
              <p id={`${id}-justificacion-error`} className="m03-error">
                {errores.justificacionDesviacion}
              </p>
            ) : null}
          </div>
        )}

        {contextoInteligente && (
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 mb-3 space-y-2">
            <label className="flex items-start gap-2 text-xs font-semibold text-indigo-950 cursor-pointer">
              <input
                type="checkbox"
                checked={generarProveidoAuto}
                disabled={formulario.pending || Boolean(documentoSustentoId)}
                onChange={(event) => {
                  const checked = event.target.checked;
                  setGenerarProveidoAuto(checked);
                  if (checked) {
                    setDocumentoSustentoId("");
                    setErrores((prev) => ({ ...prev, documentoSustentoId: "" }));
                  }
                }}
                className="mt-0.5"
              />
              <span>
                Generar y emitir Proveído de Derivación automático (asigna correlativo único al confirmar)
              </span>
            </label>

            {generarProveidoAuto && !documentoSustentoId && (
              <div className="m03-field mb-0">
                <label htmlFor={`${id}-asunto-proveido`} className="text-xs font-semibold text-slate-700">
                  Asunto del Proveído (editable)
                </label>
                <input
                  id={`${id}-asunto-proveido`}
                  type="text"
                  className="input-sigd"
                  value={asuntoProveido}
                  onChange={(event) => setAsuntoProveido(event.target.value)}
                  disabled={formulario.pending}
                  maxLength={300}
                />
              </div>
            )}
          </div>
        )}

        <div className="m03-field">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={`${id}-proveido`}>Proveído motivado (obligatorio)</label>
            {contextoInteligente?.borrador_proveido?.instruccion_sugerida && (
              <button
                type="button"
                className="text-[11px] font-semibold text-blue-800 hover:underline"
                disabled={formulario.pending}
                onClick={() =>
                  setProveido(contextoInteligente.borrador_proveido.instruccion_sugerida)
                }
              >
                Restaurar sugerencia
              </button>
            )}
          </div>
          <textarea
            id={`${id}-proveido`}
            ref={proveidoRef}
            className="input-sigd"
            value={proveido}
            onChange={(event) => setProveido(event.target.value)}
            required
            disabled={formulario.pending}
            aria-invalid={Boolean(errores.proveido)}
            aria-describedby={errores.proveido ? `${id}-proveido-error` : undefined}
          />
          {errores.proveido ? (
            <p id={`${id}-proveido-error`} className="m03-error">
              {errores.proveido}
            </p>
          ) : null}
        </div>

        {contextoInteligente && generarProveidoAuto && !documentoSustentoId && (
          <div className="rounded-xl border border-slate-200 bg-white p-3 mb-3 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-800">
                Vista previa antes de confirmar ({docVinculadosPrev.length} documento(s) vinculado(s))
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMostrarVistaPrevia((prev) => !prev)}
                  className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                >
                  {mostrarVistaPrevia ? "Ocultar vista previa" : "Ver borrador del Proveído"}
                </button>
                <button
                  type="button"
                  disabled={cargandoPreviewPdf || formulario.pending}
                  onClick={() => void manejarVistaPreviaPdf()}
                  className="rounded-lg border border-indigo-300 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-900 hover:bg-indigo-100 disabled:opacity-50"
                >
                  {cargandoPreviewPdf ? "Generando PDF..." : "Vista previa PDF"}
                </button>
              </div>
            </div>
            {errorPreviewPdf && <p className="text-[11px] text-rose-700">{errorPreviewPdf}</p>}
            {mostrarVistaPrevia && (
              <div
                data-testid="vista-previa-proveido-estructurada"
                className="rounded-lg border border-amber-200 bg-amber-50/40 p-2.5 text-[11px] text-slate-800 space-y-1"
              >
                <div className="font-bold text-amber-900">
                  PROVEÍDO DE DERIVACIÓN · BORRADOR — Sin correlativo asignado hasta confirmar
                </div>
                <div>
                  <strong>CUT:</strong> {contextoInteligente.expediente.cut} ·{" "}
                  <strong>TUPA:</strong>{" "}
                  {contextoInteligente.procedimiento_tupa.nombre ??
                    contextoInteligente.expediente.asunto}
                </div>
                <div>
                  <strong>De:</strong> {contextoInteligente.remitente.nombreCompleto} (
                  {contextoInteligente.remitente.cargoNombre}) —{" "}
                  {contextoInteligente.expediente.area_actual_nombre ?? "Mesa de Partes"}
                </div>
                <div>
                  <strong>Para:</strong>{" "}
                  {unidadDestinoSeleccionada?.nombre ?? destinoNombreInicial ?? "Seleccione destino"}
                  {destinatarioNombreDetectado ? ` · ${destinatarioNombreDetectado}` : ""}
                </div>
                <div>
                  <strong>Asunto:</strong> {asuntoProveido || "Derivación de expediente"}
                </div>
                <div>
                  <strong>Disposición:</strong> {proveido || "(Sin instrucción)"}
                </div>
                <div>
                  <strong>Estado al emitir:</strong> En tránsito — Pendiente de recepción en destino
                </div>
                <div>
                  <strong>Documentos adjuntos ({docVinculadosPrev.length}):</strong>{" "}
                  {docVinculadosPrev.length > 0
                    ? docVinculadosPrev.map((d) => d.nombreArchivo).join(", ")
                    : "Sin adjuntos previos"}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="m03-field">
          <label htmlFor={`${id}-doc-sustento`}>
            Documento institucional de sustento ({exigeObligatorio ? "obligatorio por política" : "opcional"})
          </label>
          <p className="text-[11px] text-slate-600 mb-1.5">
            {exigeObligatorio
              ? "La regla documental de esta unidad exige adjuntar un documento consolidado o emitido antes de derivar."
              : generarProveidoAuto && !documentoSustentoId
                ? "Al confirmar con emisión automática, SIGD generará y vinculará el Proveído de Derivación oficial."
                : "Política documental OPCIONAL: puede adjuntar un documento consolidado/emitido o derivar únicamente con el proveído directo."}
          </p>
          {docsElegibles.length > 0 || docsBloqueados.length > 0 ? (
            <select
              id={`${id}-doc-sustento`}
              className="input-sigd"
              value={documentoSustentoId}
              onChange={(event) => {
                const val = event.target.value;
                setDocumentoSustentoId(val);
                if (val) {
                  setGenerarProveidoAuto(false);
                }
                if (errores.documentoSustentoId) {
                  setErrores((prev) => ({ ...prev, documentoSustentoId: "" }));
                }
              }}
              disabled={formulario.pending}
              required={exigeObligatorio}
              aria-invalid={Boolean(errores.documentoSustentoId)}
            >
              <option value="">
                {exigeObligatorio
                  ? "-- Seleccione un documento emitido o revisado conforme --"
                  : "Sin documento institucional adjunto (solo proveído directo)"}
              </option>
              {docsElegibles.map(({ doc }) => (
                <option key={doc.documento_interno_id} value={doc.documento_interno_id}>
                  [{doc.tipo_documental_codigo}] v{doc.version_documental ?? 1} ·{" "}
                  {doc.estado_revision || doc.estado} · {doc.numero_documento || "Sin numeración"} —{" "}
                  {doc.asunto}
                </option>
              ))}
              {docsBloqueados.map(({ doc }) => (
                <option key={doc.documento_interno_id} value={doc.documento_interno_id} disabled>
                  [NO APTO - {doc.estado_revision || doc.estado}] {doc.tipo_documental_codigo} v
                  {doc.version_documental ?? 1} · {doc.area_emisora_codigo} — {doc.asunto}
                </option>
              ))}
            </select>
          ) : (
            <p className="text-[11px] text-slate-500 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              No existen documentos consolidados, emitidos o revisados listos para sustentar esta derivación.
            </p>
          )}
          {seleccionadoEval && (
            <div
              data-testid="resumen-sustento-derivacion"
              className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50/70 p-2.5 text-[11px] text-slate-800 space-y-0.5"
            >
              <div className="font-semibold text-slate-900">
                Documento: {seleccionadoEval.doc.numero_documento || seleccionadoEval.doc.asunto} (
                {seleccionadoEval.doc.asunto})
              </div>
              <div>
                Tipo: <strong>{seleccionadoEval.doc.tipo_documental_codigo}</strong> (
                {seleccionadoEval.doc.tipo_documental_nombre}) · Versión:{" "}
                <strong>v{seleccionadoEval.doc.version_documental ?? 1}</strong> · Estado:{" "}
                <strong>{seleccionadoEval.doc.estado_revision || seleccionadoEval.doc.estado}</strong>
              </div>
              <div>
                Unidad emisora: <strong>{seleccionadoEval.doc.area_emisora_codigo}</strong> (
                {seleccionadoEval.doc.area_emisora_nombre}) · Expediente vinculado:{" "}
                <strong>{expediente.codigo}</strong>
              </div>
              <div className="text-emerald-900 font-medium">{seleccionadoEval.motivo}</div>
            </div>
          )}
          {docsBloqueados.length > 0 && (
            <ul
              data-testid="bloqueos-sustento-derivacion"
              className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded px-2.5 py-2 mt-1.5 space-y-1"
            >
              {docsBloqueados.map(({ doc, motivo }) => (
                <li key={doc.documento_interno_id}>
                  <strong>
                    {doc.tipo_documental_codigo} v{doc.version_documental ?? 1} (
                    {doc.estado_revision || doc.estado} · {doc.area_emisora_codigo} ·{" "}
                    {expediente.codigo}):
                  </strong>{" "}
                  {doc.asunto} — <span>{motivo}</span>
                </li>
              ))}
            </ul>
          )}
          {errores.documentoSustentoId ? (
            <p className="m03-error mt-1">{errores.documentoSustentoId}</p>
          ) : null}
        </div>

        {!accion.disponible ? (
          <p className="m03-notice" role="status">
            Derivación no disponible: pendiente de integración con el servidor.
          </p>
        ) : null}
        {formulario.error ? (
          <p role="alert" className="m03-alert">
            {formulario.error}
          </p>
        ) : null}
        <div className="m03-actions">
          <button
            type="button"
            className="btn-secondary"
            disabled={formulario.pending}
            onClick={cerrar}
          >
            Cancelar
          </button>
          <button
            type="submit"
            className="btn-primary"
            disabled={formulario.pending || !accion.disponible || opciones.length === 0}
          >
            {formulario.pending ? "Procesando…" : "Confirmar derivación"}
          </button>
        </div>
      </form>
    </AccionModal>
  );
}
