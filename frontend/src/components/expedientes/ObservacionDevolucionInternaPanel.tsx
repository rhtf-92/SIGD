import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import type { DocumentoExpedienteResumenDto } from "../../services/motorDocumental.service";
import {
  useDevolverExpedienteControlado,
  useMarcarNotificacionInternaLeida,
  useObservacionesInternasExpediente,
  useRegistrarObservacionInterna,
  useResponderObservacionInterna,
  useVerificarObservacionInterna,
  type ObservacionInternaDto,
} from "../../services/observacionesInternas.service";
import type { CapacidadAccionDto } from "../../pages/expedientes/rutadoc/rutadoc.service";
import { etiquetaExpediente } from "../../utils/expedientePresentacion";
import AccionModal from "./AccionModal";

export interface ObservacionDevolucionInternaPanelProps {
  expedienteId: string;
  codigoExpediente: string;
  estadoActual: string;
  areaActualId: string | null;
  areaActualNombre: string | null;
  usuarioAreaId: string | null;
  usuarioId: string | null;
  capacidadObservarInterna?: CapacidadAccionDto | null;
  capacidadDevolver?: CapacidadAccionDto | null;
  documentosVinculados: readonly DocumentoExpedienteResumenDto[];
}

function esDocumentoElegibleInterno(
  doc: DocumentoExpedienteResumenDto,
  areaEmisoraRequeridaId: string | null | undefined,
): { elegible: boolean; motivo: string } {
  if (doc.estado === "ANULADO") {
    return { elegible: false, motivo: "Documento anulado." };
  }
  if (areaEmisoraRequeridaId && doc.area_emisora_id !== areaEmisoraRequeridaId) {
    return { elegible: false, motivo: `Emitido por ${doc.area_emisora_codigo} (otra unidad).` };
  }
  if (!doc.sha256_firmado && !doc.sha256_preliminar) {
    return { elegible: false, motivo: "Sin SHA-256 de integridad." };
  }
  const emitidoOFirmado = doc.estado === "EMITIDO" || doc.estado === "FIRMADO";
  const infConforme = doc.tipo_documental_codigo === "INF" && doc.estado_revision === "REVISION_CONFORME";
  if (!emitidoOFirmado && !infConforme) {
    return {
      elegible: false,
      motivo: `Estado ${doc.estado}${doc.estado_revision ? ` / ${doc.estado_revision}` : ""}: un borrador sin consolidar no puede aprobar o sustentar actuaciones.`,
    };
  }
  return {
    elegible: true,
    motivo: `${doc.tipo_documental_codigo} v${doc.version_documental ?? 1} (${infConforme ? "REVISION_CONFORME" : doc.estado})`,
  };
}

function estiloEstadoObs(estado: ObservacionInternaDto["estado"]): string {
  switch (estado) {
    case "VERIFICADA_CONFORME":
      return "bg-emerald-100 text-emerald-900 border-emerald-200";
    case "RESPONDIDA_PENDIENTE_VERIFICACION":
      return "bg-indigo-100 text-indigo-900 border-indigo-200";
    case "RECHAZADA_INSUFICIENTE":
      return "bg-rose-100 text-rose-900 border-rose-200";
    default:
      return "bg-amber-100 text-amber-950 border-amber-300";
  }
}

function extraerMensajeError(err: unknown): string {
  if (typeof err === "object" && err !== null) {
    const resp = (err as { response?: { data?: { message?: string; detail?: string } } }).response?.data;
    if (resp?.message) return resp.message;
    if (resp?.detail) return resp.detail;
    if (err instanceof Error && err.message) return err.message;
  }
  return "No se pudo completar la operación solicitada.";
}

export default function ObservacionDevolucionInternaPanel({
  expedienteId,
  codigoExpediente,
  estadoActual,
  areaActualId,
  areaActualNombre,
  usuarioAreaId,
  usuarioId,
  capacidadObservarInterna,
  capacidadDevolver,
  documentosVinculados,
}: ObservacionDevolucionInternaPanelProps) {
  const panelQuery = useObservacionesInternasExpediente(expedienteId, Boolean(expedienteId));
  const registrarMut = useRegistrarObservacionInterna(expedienteId);
  const devolverMut = useDevolverExpedienteControlado(expedienteId);
  const responderMut = useResponderObservacionInterna(expedienteId);
  const verificarMut = useVerificarObservacionInterna(expedienteId);
  const marcarLeidaMut = useMarcarNotificacionInternaLeida(expedienteId);

  const [modalModo, setModalModo] = useState<
    null | { tipo: "observar" } | { tipo: "devolver"; obsId?: string } | { tipo: "responder"; obs: ObservacionInternaDto } | { tipo: "verificar"; obs: ObservacionInternaDto }
  >(null);

  const [areaDestinoId, setAreaDestinoId] = useState("");
  const [motivo, setMotivo] = useState("");
  const [faltantesTexto, setFaltantesTexto] = useState("");
  const [documentoId, setDocumentoId] = useState("");
  const [resultadoVerif, setResultadoVerif] = useState<"CONFORME" | "RECHAZAR">("CONFORME");
  const [errorForm, setErrorForm] = useState<string | null>(null);

  const observaciones = panelQuery.data?.observaciones ?? [];
  const rutas = panelQuery.data?.rutasDevolucion?.rutas ?? [];
  const rutasPermitidas = rutas.filter((r) => r.permitida);
  const rutasBloqueadas = rutas.filter((r) => !r.permitida);
  const notificaciones = panelQuery.data?.notificacionesInternas ?? [];

  const pendientesCount = observaciones.filter((o) => o.estado !== "VERIFICADA_CONFORME").length;
  const puedeObservarInt = Boolean(capacidadObservarInterna?.habilitado);
  const puedeDevolver = Boolean(capacidadDevolver?.habilitado) && rutasPermitidas.length > 0;
  const motivoBloqueoObservar =
    capacidadObservarInterna?.motivo ?? "Sin custodia o estado incompatible para observación interna.";
  const motivoBloqueoDevolver = !capacidadDevolver?.habilitado
    ? capacidadDevolver?.motivo ?? "Sin custodia o facultad para devolver el expediente."
    : rutasPermitidas.length === 0
      ? rutasBloqueadas[0]?.motivo ?? "No existe unidad remitente inmediata habilitada para devolución."
      : capacidadDevolver?.motivo ?? "";

  function limpiarFormulario() {
    setAreaDestinoId("");
    setMotivo("");
    setFaltantesTexto("");
    setDocumentoId("");
    setResultadoVerif("CONFORME");
    setErrorForm(null);
  }

  function abrirObservar() {
    limpiarFormulario();
    if (rutas[0]?.areaId) setAreaDestinoId(rutas[0].areaId);
    setModalModo({ tipo: "observar" });
  }

  function abrirDevolver(obsPrevia?: ObservacionInternaDto) {
    limpiarFormulario();
    if (rutasPermitidas[0]?.areaId) setAreaDestinoId(rutasPermitidas[0].areaId);
    setModalModo({ tipo: "devolver", obsId: obsPrevia?.observacionInternaId });
  }

  function abrirResponder(obs: ObservacionInternaDto) {
    limpiarFormulario();
    setModalModo({ tipo: "responder", obs });
  }

  function abrirVerificar(obs: ObservacionInternaDto) {
    limpiarFormulario();
    setModalModo({ tipo: "verificar", obs });
  }

  const docsEvaluadosCustodia = documentosVinculados.map((d) => ({
    doc: d,
    ...esDocumentoElegibleInterno(
      d,
      modalModo?.tipo === "responder" ? modalModo.obs.areaDestinoId : areaActualId,
    ),
  }));
  const docsElegibles = docsEvaluadosCustodia.filter((x) => x.elegible);
  const docsBloqueados = docsEvaluadosCustodia.filter((x) => !x.elegible);

  async function manejarSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorForm(null);
    if (!modalModo) return;

    const docSel = docsElegibles.find((x) => x.doc.documento_interno_id === documentoId)?.doc ?? null;
    const shaDoc = docSel ? docSel.sha256_firmado || docSel.sha256_preliminar : null;

    try {
      if (modalModo.tipo === "observar") {
        if (!areaDestinoId) {
          setErrorForm("Seleccione la unidad destinataria de la observación interna.");
          return;
        }
        if (motivo.trim().length < 10) {
          setErrorForm("El motivo debe detallar al menos 10 caracteres.");
          return;
        }
        const faltantes = faltantesTexto
          .split(/\n|,/)
          .map((s) => s.trim())
          .filter(Boolean);
        await registrarMut.mutateAsync({
          area_destino_id: areaDestinoId,
          motivo: motivo.trim(),
          documentos_faltantes: faltantes,
          documento_interno_id: docSel?.documento_interno_id ?? null,
          version_documental_esperada: docSel?.version_documental ?? null,
          sha256_documento_esperado: shaDoc,
          clave_idempotencia: `obs-int-${crypto.randomUUID()}`,
        });
        setModalModo(null);
      } else if (modalModo.tipo === "devolver") {
        if (!areaDestinoId) {
          setErrorForm("No existe unidad destino permitida para devolución controlada.");
          return;
        }
        if (motivo.trim().length < 10) {
          setErrorForm("El motivo de devolución debe tener al menos 10 caracteres.");
          return;
        }
        const faltantes = faltantesTexto
          .split(/\n|,/)
          .map((s) => s.trim())
          .filter(Boolean);
        await devolverMut.mutateAsync({
          area_destino_id: areaDestinoId,
          motivo: motivo.trim(),
          observacion_interna_id: modalModo.obsId ?? null,
          documentos_faltantes: faltantes,
          documento_interno_id: docSel?.documento_interno_id ?? null,
          version_documental_esperada: docSel?.version_documental ?? null,
          sha256_documento_esperado: shaDoc,
          clave_idempotencia: `dev-int-${crypto.randomUUID()}`,
        });
        setModalModo(null);
      } else if (modalModo.tipo === "responder") {
        if (motivo.trim().length < 10) {
          setErrorForm("La respuesta interna debe detallar la corrección en al menos 10 caracteres.");
          return;
        }
        await responderMut.mutateAsync({
          observacionId: modalModo.obs.observacionInternaId,
          payload: {
            detalle: motivo.trim(),
            documento_respuesta_id: docSel?.documento_interno_id ?? null,
            version_documental_esperada: docSel?.version_documental ?? null,
            sha256_documento_esperado: shaDoc,
            clave_idempotencia: `resp-int-${crypto.randomUUID()}`,
          },
        });
        setModalModo(null);
      } else if (modalModo.tipo === "verificar") {
        if (motivo.trim().length < 5) {
          setErrorForm("Registre el sustento de la verificación (mínimo 5 caracteres).");
          return;
        }
        await verificarMut.mutateAsync({
          observacionId: modalModo.obs.observacionInternaId,
          payload: {
            resultado: resultadoVerif,
            detalle: motivo.trim(),
            clave_idempotencia: `verif-int-${crypto.randomUUID()}`,
          },
        });
        setModalModo(null);
      }
    } catch (err) {
      setErrorForm(extraerMensajeError(err));
    }
  }

  const pending =
    registrarMut.isPending || devolverMut.isPending || responderMut.isPending || verificarMut.isPending;

  return (
    <section
      aria-label="Observaciones y Devoluciones Internas entre Unidades"
      data-testid="panel-observaciones-devoluciones-internas"
      className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs space-y-4"
    >
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-950 border border-amber-200">
              Coordinación interna entre áreas
            </span>
            <h2 className="text-base font-bold text-slate-900">
              Observaciones y Devoluciones Internas entre Unidades
            </h2>
            {pendientesCount > 0 && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-900 border border-rose-200">
                {pendientesCount} pendiente(s) de cierre conforme
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500">
            Custodia actual: <strong className="text-slate-700">{areaActualNombre ?? "Sin asignar"}</strong> · Estado:{" "}
            <strong className="text-slate-700">{etiquetaExpediente(estadoActual)}</strong>. Flujo interno separado de la subsanación ciudadana.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={!puedeObservarInt}
            title={!puedeObservarInt ? motivoBloqueoObservar : undefined}
            onClick={puedeObservarInt ? abrirObservar : undefined}
            className="rounded-xl border border-amber-700 bg-amber-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-amber-800 transition disabled:border-slate-200 disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed"
          >
            Observar internamente
          </button>
          <button
            type="button"
            disabled={!puedeDevolver}
            title={!puedeDevolver ? motivoBloqueoDevolver : undefined}
            onClick={puedeDevolver ? () => abrirDevolver() : undefined}
            className="rounded-xl border border-rose-700 bg-rose-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-rose-800 transition disabled:border-slate-200 disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed"
          >
            Devolver expediente
          </button>
        </div>
      </div>

      {(!puedeObservarInt || !puedeDevolver) && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[11px] text-slate-600 space-y-1">
          {!puedeObservarInt && (
            <p>
              <strong className="text-slate-800">Observar internamente:</strong> {motivoBloqueoObservar}
            </p>
          )}
          {!puedeDevolver && (
            <p>
              <strong className="text-slate-800">Devolver expediente:</strong> {motivoBloqueoDevolver}
            </p>
          )}
        </div>
      )}

      {notificaciones.length > 0 && (
        <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-3 space-y-2">
          <p className="text-xs font-bold text-sky-950">Avisos del Casillero Interno</p>
          <ul className="space-y-1.5">
            {notificaciones.map((n) => (
              <li
                key={n.id}
                className="flex flex-wrap items-center justify-between gap-2 text-xs bg-white/90 rounded-lg border border-sky-100 px-3 py-1.5"
              >
                <div>
                  <span className="font-semibold text-slate-800">{n.asunto}</span>
                  <span className="ml-2 text-[10px] text-slate-500">
                    {new Date(n.fechaDeposito).toLocaleString("es-PE")} · {n.estado}
                  </span>
                </div>
                {n.estado !== "LEIDO" && (
                  <button
                    type="button"
                    onClick={() => marcarLeidaMut.mutate(n.id)}
                    className="text-[11px] font-semibold text-sky-800 hover:text-sky-950 underline"
                  >
                    Marcar leída
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {panelQuery.isLoading ? (
        <p className="text-xs text-slate-500">Consultando observaciones y devoluciones internas...</p>
      ) : observaciones.length === 0 ? (
        <p className="text-xs text-slate-500 italic">
          Este expediente no registra observaciones internas ni devoluciones entre unidades hasta el momento.
        </p>
      ) : (
        <div className="space-y-3">
          {observaciones.map((obs) => {
            const actorEnDestino = Boolean(usuarioAreaId && usuarioAreaId === obs.areaDestinoId);
            const actorEnEmisora = Boolean(usuarioAreaId && usuarioAreaId === obs.areaEmisoraId);
            const recepcionPendienteTrasDevolucion =
              obs.esConDevolucion &&
              (areaActualId !== obs.areaDestinoId || !["EN_CALIFICACION", "EN_REVISION"].includes(estadoActual));
            const puedeResponder =
              actorEnDestino &&
              ["PENDIENTE_ATENCION", "RECHAZADA_INSUFICIENTE"].includes(obs.estado) &&
              !recepcionPendienteTrasDevolucion;

            const ultimaResp = [...obs.respuestas].reverse().find((r) => r.tipoActuacion === "RESPUESTA_INTERNA");
            const mismoAutorUltimaResp = Boolean(usuarioId && ultimaResp && ultimaResp.usuarioActorId === usuarioId);
            const puedeVerificar =
              actorEnEmisora &&
              obs.estado === "RESPONDIDA_PENDIENTE_VERIFICACION" &&
              !mismoAutorUltimaResp;

            return (
              <article
                key={obs.observacionInternaId}
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-900">Observación interna #{obs.numeroObservacion}</span>
                    <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${estiloEstadoObs(obs.estado)}`}>
                      {obs.estado}
                    </span>
                    {obs.esConDevolucion && (
                      <span className="px-2 py-0.5 rounded border text-[10px] font-bold bg-rose-50 text-rose-900 border-rose-200">
                        Con devolución controlada
                      </span>
                    )}
                    <span className="text-slate-600 font-medium">
                      {obs.areaEmisoraCodigo ?? obs.areaEmisoraNombre} → {obs.areaDestinoCodigo ?? obs.areaDestinoNombre}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    {obs.emisorNombre ?? "Operador"} · {new Date(obs.creadoEn).toLocaleString("es-PE")}
                  </span>
                </div>

                <p className="text-slate-800">{obs.motivo}</p>

                {obs.documentosFaltantes.length > 0 && (
                  <div className="text-[11px] text-slate-700">
                    <span className="font-semibold text-slate-600">Documentos / anexos faltantes: </span>
                    {obs.documentosFaltantes.join(", ")}
                  </div>
                )}

                {obs.documentoSustentoId && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-700 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
                    <span className="font-semibold text-slate-500">Sustento:</span>
                    <span>
                      [{obs.documentoSustentoTipo ?? "DOC"}] {obs.documentoSustentoNumero ?? obs.documentoSustentoId}
                    </span>
                    {typeof obs.documentoSustentoVersion === "number" && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 font-semibold">
                        v{obs.documentoSustentoVersion}
                      </span>
                    )}
                    {obs.documentoSustentoSha256 && (
                      <span className="font-mono text-[10px] text-slate-500" title={obs.documentoSustentoSha256}>
                        SHA-256: {obs.documentoSustentoSha256.slice(0, 12)}…
                      </span>
                    )}
                    <Link
                      to={`/documentos/institucionales/${obs.documentoSustentoId}`}
                      className="text-blue-700 hover:text-blue-900 underline font-semibold"
                    >
                      Consultar →
                    </Link>
                  </div>
                )}

                {obs.respuestas.length > 0 && (
                  <div className="space-y-1.5 pl-3 border-l-2 border-slate-300">
                    {obs.respuestas.map((resp) => (
                      <div key={resp.respuestaId} className="rounded-lg bg-white border border-slate-200 p-2.5 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span className="font-bold text-slate-800">
                            #{resp.numeroSecuencia} · {resp.tipoActuacion} ({resp.areaActorCodigo ?? resp.areaActorNombre})
                          </span>
                          <span className="text-slate-500">
                            {resp.actorNombre ?? "Operador"} · {new Date(resp.creadoEn).toLocaleString("es-PE")}
                          </span>
                        </div>
                        <p className="text-slate-700">{resp.detalle}</p>
                        {resp.documentoRespuestaId && (
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                            <span>
                              Doc. respuesta: [{resp.documentoRespuestaTipo ?? "DOC"}]{" "}
                              {resp.documentoRespuestaNumero ?? resp.documentoRespuestaId}
                            </span>
                            {typeof resp.documentoRespuestaVersion === "number" && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 font-semibold">
                                v{resp.documentoRespuestaVersion}
                              </span>
                            )}
                            {resp.documentoRespuestaSha256 && (
                              <span className="font-mono text-[10px]" title={resp.documentoRespuestaSha256}>
                                SHA-256: {resp.documentoRespuestaSha256.slice(0, 12)}…
                              </span>
                            )}
                            <Link
                              to={`/documentos/institucionales/${resp.documentoRespuestaId}`}
                              className="text-blue-700 hover:text-blue-900 underline font-semibold"
                            >
                              Consultar →
                            </Link>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {["PENDIENTE_ATENCION", "RECHAZADA_INSUFICIENTE"].includes(obs.estado) && (
                    <button
                      type="button"
                      disabled={!puedeResponder}
                      title={
                        !actorEnDestino
                          ? `Solo la unidad observada (${obs.areaDestinoCodigo ?? obs.areaDestinoNombre}) puede responder.`
                          : recepcionPendienteTrasDevolucion
                            ? "Recepcione primero el expediente devuelto para responder."
                            : undefined
                      }
                      onClick={puedeResponder ? () => abrirResponder(obs) : undefined}
                      className="rounded-lg bg-indigo-700 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-indigo-800 disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed"
                    >
                      Responder observación
                    </button>
                  )}

                  {obs.estado === "RESPONDIDA_PENDIENTE_VERIFICACION" && (
                    <button
                      type="button"
                      disabled={!puedeVerificar}
                      title={
                        !actorEnEmisora
                          ? `Solo la unidad observadora (${obs.areaEmisoraCodigo ?? obs.areaEmisoraNombre}) verifica la corrección.`
                          : mismoAutorUltimaResp
                            ? "Segregación de funciones: quien respondió no puede aprobar su propia respuesta."
                            : undefined
                      }
                      onClick={puedeVerificar ? () => abrirVerificar(obs) : undefined}
                      className="rounded-lg bg-emerald-700 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed"
                    >
                      Verificar corrección
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {modalModo && (
        <AccionModal
          titulo={
            modalModo.tipo === "observar"
              ? "Registrar observación interna"
              : modalModo.tipo === "devolver"
                ? "Devolución controlada del expediente"
                : modalModo.tipo === "responder"
                  ? `Responder observación interna #${modalModo.obs.numeroObservacion}`
                  : `Verificar corrección interna #${modalModo.obs.numeroObservacion}`
          }
          descripcion={`Expediente ${codigoExpediente}`}
          pending={pending}
          onClose={() => !pending && setModalModo(null)}
        >
          <form onSubmit={manejarSubmit} className="space-y-3 text-xs">
            {(modalModo.tipo === "observar" || modalModo.tipo === "devolver") && (
              <div className="m03-field">
                <label className="font-semibold text-slate-700">
                  {modalModo.tipo === "devolver"
                    ? "Unidad destino autorizada para devolución"
                    : "Unidad participante observada"}
                </label>
                <select
                  className="input-sigd"
                  value={areaDestinoId}
                  onChange={(e) => setAreaDestinoId(e.target.value)}
                  disabled={pending}
                >
                  <option value="">Seleccione una unidad...</option>
                  {(modalModo.tipo === "devolver" ? rutasPermitidas : rutas).map((r) => (
                    <option key={r.areaId} value={r.areaId} disabled={!r.enrutable}>
                      {r.codigo ? `${r.codigo} — ` : ""}{r.nombre}
                      {r.esRemitenteInmediato ? " (Remitente inmediato)" : ""}
                    </option>
                  ))}
                </select>
                {modalModo.tipo === "devolver" && rutasBloqueadas.length > 0 && (
                  <ul className="mt-1.5 space-y-1 text-[11px] text-slate-600 list-disc pl-4">
                    {rutasBloqueadas.map((b) => (
                      <li key={b.areaId}>
                        <strong>{b.codigo ?? b.nombre}:</strong> {b.motivo}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {modalModo.tipo === "verificar" && (
              <div className="m03-field">
                <label className="font-semibold text-slate-700">Resultado de verificación</label>
                <select
                  className="input-sigd"
                  value={resultadoVerif}
                  onChange={(e) => setResultadoVerif(e.target.value as "CONFORME" | "RECHAZAR")}
                  disabled={pending}
                >
                  <option value="CONFORME">CONFORME — Corrección verificada</option>
                  <option value="RECHAZAR">RECHAZAR — Corrección insuficiente</option>
                </select>
              </div>
            )}

            <div className="m03-field">
              <label className="font-semibold text-slate-700">
                {modalModo.tipo === "responder"
                  ? "Detalle de respuesta o subsanación interna (obligatorio)"
                  : modalModo.tipo === "verificar"
                    ? "Sustento de verificación (obligatorio)"
                    : "Motivo concreto (obligatorio, mínimo 10 caracteres)"}
              </label>
              <textarea
                className="input-sigd"
                rows={3}
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                disabled={pending}
                required
              />
            </div>

            {(modalModo.tipo === "observar" || modalModo.tipo === "devolver") && (
              <div className="m03-field">
                <label className="font-semibold text-slate-700">
                  Documentos o anexos faltantes (opcional, separados por coma o línea)
                </label>
                <input
                  type="text"
                  className="input-sigd"
                  value={faltantesTexto}
                  onChange={(e) => setFaltantesTexto(e.target.value)}
                  placeholder="Ej. Acta de notas consolidada, Anexo 02"
                  disabled={pending}
                />
              </div>
            )}

            {modalModo.tipo !== "verificar" && (
              <div className="m03-field">
                <label className="font-semibold text-slate-700">
                  {modalModo.tipo === "responder"
                    ? "Documento institucional de respuesta (opcional)"
                    : "Documento institucional de sustento (opcional)"}
                </label>
                <select
                  className="input-sigd"
                  value={documentoId}
                  onChange={(e) => setDocumentoId(e.target.value)}
                  disabled={pending}
                >
                  <option value="">Sin documento adjunto adicional</option>
                  {docsElegibles.map(({ doc, motivo: desc }) => (
                    <option key={doc.documento_interno_id} value={doc.documento_interno_id}>
                      [{doc.tipo_documental_codigo}] {doc.numero_documento ?? doc.asunto} — {desc}
                    </option>
                  ))}
                </select>
                {docsBloqueados.length > 0 && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    Documentos excluidos por ser borradores sin conformidad o de otra unidad:{" "}
                    {docsBloqueados.map((b) => `[${b.doc.tipo_documental_codigo}] ${b.motivo}`).join(" · ")}
                  </p>
                )}
              </div>
            )}

            {errorForm && (
              <p role="alert" className="m03-alert">
                {errorForm}
              </p>
            )}

            <div className="m03-actions">
              <button
                type="button"
                className="btn-secondary"
                disabled={pending}
                onClick={() => setModalModo(null)}
              >
                Cancelar
              </button>
              <button type="submit" className="btn-primary" disabled={pending}>
                {pending ? "Procesando…" : "Confirmar"}
              </button>
            </div>
          </form>
        </AccionModal>
      )}
    </section>
  );
}
