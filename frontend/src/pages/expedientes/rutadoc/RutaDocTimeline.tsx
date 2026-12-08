import { Link } from "react-router-dom";
import {
  abrirBlobPdfEnNuevaPestana,
  descargarAcuseRecepcionPdf,
  descargarProveidoDerivacionPdf,
} from "../../../services/derivacionInteligente.service";
import { etiquetaExpediente, formatearFechaLima } from "../../../utils/expedientePresentacion";
import type { Trazabilidad } from "./rutadoc.dto";

const titulosMovimiento: Record<string, string> = {
  RECEPCION: "Solicitud recibida",
  INICIAR_CALIFICACION: "Calificación iniciada",
  DERIVACION: "Expediente derivado",
  OBSERVACION: "Expediente observado",
  CORRECCION: "Subsanación presentada",
  INICIAR_REVISION: "Revisión iniciada",
  ENVIAR_A_FIRMA: "Pase a validación y firma",
  FIRMA: "Expediente atendido y resuelto",
  CIERRE: "Expediente archivado formalmente",
  ARCHIVAR: "Expediente archivado",
};

function etiquetaRecepcion(estado?: string): string | null {
  if (estado === "EN_TRANSITO_PENDIENTE_RECEPCION") return "En tránsito · Recepción pendiente";
  if (estado === "RECIBIDO") return "Recibido formalmente";
  return null;
}

function esMotivoRedundante(motivo?: string | null, detalleEvento?: string | null, esRecepcion?: boolean): boolean {
  if (!motivo) return true;
  const normMotivo = motivo.trim().toLowerCase();
  if (esRecepcion && normMotivo === "recepción formal en área de destino") return true;
  if (detalleEvento && detalleEvento.toLowerCase().includes(normMotivo)) return true;
  return false;
}

type Actuacion = Trazabilidad["actuaciones"][number];

function estiloEstadoDocumento(estado: string): string {
  const normalizado = estado.trim().toUpperCase();
  if (["EMITIDO", "FIRMADO", "REVISION_CONFORME", "APROBADO", "FINALIZADO"].includes(normalizado)) {
    return "bg-emerald-100 text-emerald-900 border-emerald-200";
  }
  if (["ANULADO", "RECHAZADO"].includes(normalizado)) {
    return "bg-rose-100 text-rose-900 border-rose-200";
  }
  if (normalizado === "NO DETERMINADO" || normalizado === "NO_DETERMINADO") {
    return "bg-slate-200 text-slate-800 border-slate-300";
  }
  return "bg-amber-100 text-amber-900 border-amber-300";
}

function formatearCargoRol(cargo?: string | null, rol?: string | null): string {
  const c = cargo?.trim() || "";
  const r = rol?.trim() || "";
  if (!c && !r) return "";
  if (!c) return r;
  if (!r) return c;
  const normC = c.replace(/^\[[^\]]+\]\s*/i, "").trim().toLowerCase();
  const normR = r.trim().toLowerCase();
  if (normC === normR) return c;
  return `${c} · ${r}`;
}

function renderDetallesActuacion(act: Actuacion, expedienteId: string, detalleEvento?: string | null) {
  const recepcion = etiquetaRecepcion(act.estadoRecepcion);
  const esDevolucionInterna = act.datosAsociados?.es_devolucion_interna === true;
  const esRecepcionInicialAutomatica =
    act.evento === "RECEPCION" &&
    act.estadoAnterior === "REGISTRADO" &&
    act.estadoNuevo === "RECEPCIONADO";
  const cargoRolTexto = formatearCargoRol(act.actorCargo, act.actorRol);
  const estadoHistoricoDoc = act.documentoInternoEstadoHistorico ?? act.documentoInternoEstado ?? null;
  const estadoActualDoc = act.documentoInternoEstadoActual ?? null;
  const revHistoricaDoc = act.documentoInternoEstadoRevisionHistorico ?? null;
  const revActualDoc = act.documentoInternoEstadoRevisionActual ?? null;
  const versionHistorica = act.documentoInternoVersion ?? null;
  const versionActual = act.documentoInternoVersionActual ?? null;
  const divergeEstado = Boolean(estadoActualDoc && estadoHistoricoDoc && estadoActualDoc !== estadoHistoricoDoc);
  const divergeRevision = Boolean(revActualDoc && revHistoricaDoc && revActualDoc !== revHistoricaDoc);
  const divergeVersion =
    typeof versionActual === "number" &&
    (typeof versionHistorica !== "number" || versionActual !== versionHistorica);
  const mostrarMotivo = !esMotivoRedundante(act.motivo, detalleEvento, act.evento === "RECEPCION");
  return (
    <>
      <div className="flex flex-wrap items-center justify-end gap-2 text-[11px] text-slate-600">
        {esDevolucionInterna && (
          <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 font-bold text-amber-950">
            Devolución interna controlada
          </span>
        )}
        {act.tipoActuacion === "COMPENSATORIA" && (
          <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 font-semibold text-amber-900">
            Compensatoria
          </span>
        )}
        {esRecepcionInicialAutomatica && (
          <span className="rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">
            Recepción automática inicial
          </span>
        )}
        <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 font-medium text-slate-700">
          {etiquetaExpediente(act.estadoAnterior)} → {etiquetaExpediente(act.estadoNuevo)}
        </span>
      </div>
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 pt-1 text-xs text-slate-700">
        {act.areaAnteriorNombre && (
          <div>
            <dt className="inline font-semibold text-slate-500">Área remitente: </dt>
            <dd className="inline">
              <span>{act.areaAnteriorNombre}</span>
              {act.areaAnteriorCodigo ? <span className="text-slate-500"> ({act.areaAnteriorCodigo})</span> : null}
            </dd>
          </div>
        )}
        {act.areaDestinoNombre && (
          <div>
            <dt className="inline font-semibold text-slate-500">Área destinataria: </dt>
            <dd className="inline">
              <span>{act.areaDestinoNombre}</span>
              {act.areaDestinoCodigo ? <span className="text-slate-500"> ({act.areaDestinoCodigo})</span> : null}
            </dd>
          </div>
        )}
        {act.custodiaActual && (
          <div>
            <dt className="inline font-semibold text-slate-500">Custodia: </dt>
            <dd className="inline">{act.custodiaActual}</dd>
          </div>
        )}
        {act.usuarioResponsableNombre && (
          <div>
            <dt className="inline font-semibold text-slate-500">Responsable: </dt>
            <dd className="inline">
              {act.usuarioResponsableNombre}
              {cargoRolTexto && (
                <span className="text-slate-500">
                  {" "}
                  ({cargoRolTexto})
                </span>
              )}
            </dd>
          </div>
        )}
        {recepcion && !act.acuseRecepcionCodigo && (
          <div>
            <dt className="inline font-semibold text-slate-500">Estado de entrega: </dt>
            <dd className="inline font-medium text-indigo-800">{recepcion}</dd>
          </div>
        )}
        {act.acuseRecepcionCodigo && (
          <div className="sm:col-span-2 flex flex-wrap items-center gap-2 pt-0.5">
            <span className="rounded px-2 py-0.5 text-[10px] font-bold border bg-emerald-50 text-emerald-900 border-emerald-200">
              Acuse electrónico: {act.acuseRecepcionCodigo}
            </span>
            {act.receptorNombre && (
              <span className="text-[11px] text-slate-700">
                Receptor: <strong>{act.receptorNombre}</strong>
                {act.receptorCargo ? ` (${act.receptorCargo})` : ""}
              </span>
            )}
            <button
              type="button"
              onClick={async () => {
                try {
                  const blob = await descargarAcuseRecepcionPdf(expedienteId, act.movimientoId);
                  abrirBlobPdfEnNuevaPestana(blob, `acuse-${act.acuseRecepcionCodigo}.pdf`);
                } catch {
                  // Silencioso en historial si falla descarga puntual
                }
              }}
              className="text-[11px] font-semibold text-emerald-800 hover:text-emerald-950 underline"
            >
              Ver Acuse PDF →
            </button>
          </div>
        )}
        {(act.documentoRelacionado || act.documentoInternoId) && (
          <div className="sm:col-span-2 flex flex-wrap items-center gap-2 pt-0.5">
            <dt className="inline font-semibold text-slate-500">Documento: </dt>
            <dd className="inline font-medium text-slate-800">
              {act.documentoRelacionado ??
                `${act.documentoInternoTipo ? etiquetaExpediente(act.documentoInternoTipo) : "Documento"} — ${act.documentoInternoNumero ?? act.documentoInternoAsunto ?? "Documento interno"}`}
            </dd>
            {typeof versionHistorica === "number" && (
              <span
                className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-slate-100 text-slate-800 border border-slate-200"
                title="Versión del documento vinculada al momento del movimiento"
              >
                v{versionHistorica}
              </span>
            )}
            {divergeVersion && (
              <span
                className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-indigo-50 text-indigo-900 border border-indigo-200"
                title="La versión vigente actual del documento difiere de la versión vinculada al movimiento"
              >
                Versión actual: v{versionActual}
              </span>
            )}
            {act.documentoInternoAreaCodigo && (
              <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-sky-50 text-sky-900 border border-sky-200">
                Emisor: {act.documentoInternoAreaCodigo}
              </span>
            )}
            {estadoHistoricoDoc && (
              <span className="inline-flex items-center gap-1" title="Estado documental registrado al momento de la actuación">
                <span className="text-[10px] font-medium text-slate-500">Estado:</span>
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold border ${estiloEstadoDocumento(estadoHistoricoDoc)}`}>
                  {etiquetaExpediente(estadoHistoricoDoc)}
                </span>
              </span>
            )}
            {revHistoricaDoc && (
              <span className="inline-flex items-center gap-1" title="Estado de revisión técnica registrado al momento de la actuación">
                <span className="text-[10px] font-medium text-slate-500">Revisión:</span>
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold border ${estiloEstadoDocumento(revHistoricaDoc)}`}>
                  {etiquetaExpediente(revHistoricaDoc)}
                </span>
              </span>
            )}
            {(divergeEstado || divergeRevision) && estadoActualDoc && (
              <span
                className="inline-flex items-center gap-1"
                title="Estado vigente actual del documento en DocuCore (posterior al movimiento)"
              >
                <span className="text-[10px] font-medium text-slate-500">Estado actual:</span>
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold border ${estiloEstadoDocumento(estadoActualDoc)}`}>
                  {etiquetaExpediente(estadoActualDoc)}
                  {revActualDoc ? ` · ${etiquetaExpediente(revActualDoc)}` : ""}
                </span>
              </span>
            )}
            {act.documentoInternoSha256 && (
              <span
                className="rounded px-1.5 py-0.5 text-[10px] font-mono bg-slate-50 text-slate-600 border border-slate-200"
                title={act.documentoInternoSha256}
              >
                SHA-256: {act.documentoInternoSha256.slice(0, 12)}…
              </span>
            )}
            {act.documentoInternoId && (
              <Link
                to={`/documentos/institucionales/${act.documentoInternoId}`}
                className="text-[11px] font-semibold text-blue-700 hover:text-blue-900 underline"
              >
                Consultar documento →
              </Link>
            )}
            {act.evento === "DERIVACION" && act.documentoInternoTipo === "PROV" && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    const blob = await descargarProveidoDerivacionPdf(expedienteId, act.movimientoId);
                    abrirBlobPdfEnNuevaPestana(
                      blob,
                      `proveido-${act.documentoInternoNumero || act.movimientoId.slice(0, 8)}.pdf`,
                    );
                  } catch {
                    // Fallback al enlace institucional existente
                  }
                }}
                className="text-[11px] font-semibold text-indigo-700 hover:text-indigo-950 underline"
              >
                Ver Proveído PDF →
              </button>
            )}
          </div>
        )}
      </dl>
      {mostrarMotivo && (
        <p className="pt-1 text-xs text-slate-700">
          <span className="font-semibold text-slate-500">Motivo: </span>
          {act.motivo}
        </p>
      )}
    </>
  );
}

export default function RutaDocTimeline({ datos }: { datos: Trazabilidad }) {
  const actPorId = new Map<string, Actuacion>();
  for (const act of datos.actuaciones) {
    actPorId.set(act.movimientoId, act);
  }

  if (datos.eventos.length > 0) {
    return (
      <ol className="space-y-3" aria-label="Historial cronológico del expediente">
        {datos.eventos.map((evento) => {
          const movId = evento.id.startsWith("MOVIMIENTO:") ? evento.id.slice("MOVIMIENTO:".length) : null;
          const act = movId ? actPorId.get(movId) : undefined;
          return (
            <li key={evento.id} className="rounded-xl border border-slate-200 bg-white p-4 space-y-1.5">
              <p className="text-sm font-semibold text-slate-900">{evento.titulo}</p>
              <p className="text-xs text-slate-500">
                {act?.codigoExpediente ? `${act.codigoExpediente} · ` : ""}
                <time dateTime={evento.fechaHora}>{formatearFechaLima(evento.fechaHora, true)}</time>
              </p>
              {evento.detalle && <p className="mt-1 text-sm text-slate-600">{evento.detalle}</p>}
              {act && renderDetallesActuacion(act, datos.expedienteId, evento.detalle)}
            </li>
          );
        })}
      </ol>
    );
  }

  if (datos.actuaciones.length > 0) {
    return (
      <ol className="space-y-3" aria-label="Historial cronológico del expediente">
        {datos.actuaciones.map((act) => {
          const titulo =
            act.evento === "DERIVACION" && act.datosAsociados?.es_devolucion_interna === true && act.areaDestinoNombre
              ? `Devuelto internamente a ${act.areaDestinoNombre}`
              : act.evento === "DERIVACION" && act.areaDestinoNombre
                ? `Derivado a ${act.areaDestinoNombre}`
                : act.evento === "RECEPCION" && act.areaDestinoNombre
                  ? `Recibido por ${act.areaDestinoNombre}`
                  : titulosMovimiento[act.evento] ?? "Actuación administrativa registrada";
          return (
            <li key={act.movimientoId} className="rounded-xl border border-slate-200 bg-white p-4 space-y-1.5">
              <p className="text-sm font-semibold text-slate-900">{titulo}</p>
              <p className="text-xs text-slate-500">
                <time dateTime={act.fechaHora}>{formatearFechaLima(act.fechaHora, true)}</time>
              </p>
              {renderDetallesActuacion(act, datos.expedienteId)}
            </li>
          );
        })}
      </ol>
    );
  }

  return <p>Sin eventos registrados para este expediente.</p>;
}
