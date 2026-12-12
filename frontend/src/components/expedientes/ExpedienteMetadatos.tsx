import type { ReactNode } from "react";
import { ETIQUETAS_ESTADO_FLUJO, type ExpedienteSGD, type ExpedienteDetalleRutaDoc } from "../../types/expediente";
import { etiquetaExpediente, fechaExpediente, plazoExpediente } from "../../utils/expedientePresentacion";

const ETIQUETAS_EVENTO_EXPEDIENTE: Record<string, string> = {
  RADICACION_ASIENTO_REGISTRAL: "Radicación (Asiento registral)",
  ORDEN_PAGO_GENERADA: "Orden de pago generada",
  PAGO_CONFIRMADO: "Pago confirmado",
  EXPEDIENTE_HABILITADO: "Expediente habilitado",
  RECEPCION: "Recepción formal",
  INICIAR_CALIFICACION: "Iniciar calificación",
  DERIVACION: "Derivación",
  OBSERVACION: "Observación",
  SUBSANACION: "Subsanación",
  ASIGNACION_EVALUADOR_DOCENTE: "Asignación de docente evaluador",
  PROYECTO_RESOLUCION_ELABORADO: "Proyecto de resolución elaborado",
  RESERVADO_PARA_FIRMA: "Reservado para firma",
  ENVIAR_A_FIRMA: "Enviado a firma",
  ELEVAR_A_FIRMA: "Elevado a firma",
  FIRMA_DIGITAL: "Firma digital",
  NOTIFICACION_DEPOSITADA_CASILLA: "Notificación depositada en casilla",
  ACUSE_DIGITAL_GENERADO: "Acuse digital generado",
  CIERRE_ADMINISTRATIVO: "Cierre administrativo",
  CUSTODIA_ARCHIVO_CENTRAL: "Custodia en Archivo Central",
};

function Dato({ etiqueta, children }: { etiqueta: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">{etiqueta}</dt>
      <dd className="mt-1 break-words text-sm leading-6 text-slate-800">{children}</dd>
    </div>
  );
}

export default function ExpedienteMetadatos({ expediente }: { expediente: ExpedienteSGD | ExpedienteDetalleRutaDoc }) {
  if ("idExpediente" in expediente) {
    const estadoEconomico =
      expediente.ordenPagoInfo?.pagoVerificado ||
      expediente.habilitacionInfo?.estadoPago === "PAGADO" ||
      expediente.habilitacionInfo?.estadoPago === "VERIFICADO" ||
      expediente.habilitacionInfo?.pagoVerificado
        ? "Pagado (verificado en Tesorería)"
        : expediente.ordenPagoInfo?.pendienteVerificacion ||
          expediente.habilitacionInfo?.requierePago ||
          expediente.habilitacionInfo?.estadoPago === "PENDIENTE"
        ? "Pago pendiente"
        : "Sin costo / Gratuito";

    const solicitanteVisible = expediente.solicitanteNombre
      ? `${expediente.solicitanteNombre}${expediente.solicitanteDocumento ? ` (${expediente.solicitanteDocumento})` : ""}`
      : expediente.solicitanteId
      ? "Solicitante registrado (nombre pendiente en padrón)"
      : "No registrado";

    const areaVisible =
      expediente.areaActualNombre ??
      (expediente.areaActualId ? "Unidad orgánica asignada" : "Pendiente de asignación");

    const operadorVisible = expediente.ultimoMovimiento
      ? expediente.ultimoMovimiento.usuarioOperadorNombre ??
        (/^\d+$/.test(expediente.ultimoMovimiento.usuarioOperadorId)
          ? `Operador histórico #${expediente.ultimoMovimiento.usuarioOperadorId}`
          : expediente.ultimoMovimiento.usuarioOperadorId)
      : null;

    const plazoVisible = expediente.sla
      ? `${expediente.sla.diasHabilesConsumidos}/${expediente.sla.diasHabilesLimite} días hábiles (${expediente.sla.plazoFuente === "TUPA" ? "Plazo TUPA" : "Referencia LPAG"} · vence ${expediente.sla.fechaLimite}${expediente.sla.suspendidoActualmente ? " · suspendido por observación" : ""})`
      : expediente.tipoTramitePlazoDias
      ? `${expediente.tipoTramitePlazoDias} días hábiles (Plazo TUPA)`
      : "Referencia legal: hasta 30 días hábiles (LPAG Art. 39)";

    const difiereFechaLegal =
      Boolean(expediente.fechaIngreso) &&
      expediente.fechaIngreso!.slice(0, 10) !== expediente.fechaRadicacion.slice(0, 10);

    return (
      <section aria-labelledby="metadatos-titulo" className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <h2 id="metadatos-titulo" className="text-lg font-bold text-slate-900">Metadatos del Expediente</h2>
        <dl className="mt-6 grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
          <Dato etiqueta="CUT">{expediente.cut}</Dato>
          <Dato etiqueta="Asunto">{expediente.asunto}</Dato>
          <Dato etiqueta="Solicitante">{solicitanteVisible}</Dato>
          <Dato etiqueta="Estado documentario actual">{(ETIQUETAS_ESTADO_FLUJO as Record<string, string>)[expediente.estadoActual] ?? expediente.estadoActual}</Dato>
          <Dato etiqueta="Estado económico">{estadoEconomico}</Dato>
          <Dato etiqueta="Área actual">{areaVisible}</Dato>
          <Dato etiqueta="Fecha efectiva de presentación">
            {expediente.fechaIngreso
              ? <time dateTime={expediente.fechaIngreso}>{fechaExpediente(expediente.fechaIngreso, true)}</time>
              : "No registrada"}
          </Dato>
          <Dato etiqueta="Fecha legal de radicación (LPAG)">
            <time dateTime={expediente.fechaRadicacion}>{fechaExpediente(expediente.fechaRadicacion, true)}</time>
            {difiereFechaLegal && (
              <span className="mt-0.5 block text-xs font-normal text-amber-700">
                Ingreso fuera de horario laboral (cómputo LPAG Art. 138).
              </span>
            )}
          </Dato>
          <Dato etiqueta="Documentos">{expediente.resumenDocumentos?.cantidadDocumentos ?? expediente.cantidadDocumentos ?? 0}</Dato>
          <Dato etiqueta="Número de folios">{expediente.resumenDocumentos?.totalFolios ?? expediente.totalFolios ?? 0}</Dato>
          <Dato etiqueta="Plazo de atención">{plazoVisible}</Dato>
          {expediente.ultimoMovimiento && <>
            <Dato etiqueta="Último evento">
              {ETIQUETAS_EVENTO_EXPEDIENTE[expediente.ultimoMovimiento.evento.trim().toUpperCase()] ??
                expediente.ultimoMovimiento.evento.replaceAll("_", " ")}
            </Dato>
            <Dato etiqueta="Fecha del último movimiento">{fechaExpediente(expediente.ultimoMovimiento.fechaHora, true)}</Dato>
            <Dato etiqueta="Último operador">{operadorVisible}</Dato>
          </>}
        </dl>
      </section>
    );
  }
  const { solicitante, metadatos, clasificacionCCD } = expediente;
  return (
    <section aria-labelledby="metadatos-titulo" className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <h2 id="metadatos-titulo" className="text-lg font-bold text-slate-900">Metadatos del Expediente</h2>
      <p className="mt-1 text-sm text-slate-500">Identificación, responsabilidad y plazos de atención.</p>
      <dl className="mt-6 grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
        <Dato etiqueta="Solicitante">{solicitante.nombreOrazonSocial}</Dato>
        <Dato etiqueta="Documento de identidad">{solicitante.tipoDocumento} {solicitante.numeroDocumento}</Dato>
        <Dato etiqueta="Estado actual"><span className="inline-flex rounded-full bg-blue-50 px-3 py-0.5 font-semibold text-blue-800">{ETIQUETAS_ESTADO_FLUJO[expediente.estadoFlujo]}</span></Dato>
        <Dato etiqueta="Prioridad"><span className={`inline-flex rounded-full px-3 py-0.5 font-semibold ${expediente.prioridad === "NORMAL" ? "bg-slate-100 text-slate-700" : "bg-amber-50 text-amber-900"}`}>{etiquetaExpediente(expediente.prioridad)}</span></Dato>
        <Dato etiqueta="Área actual">{etiquetaExpediente(expediente.areaActual)}</Dato>
        <Dato etiqueta="Responsable actual">{metadatos.responsableAsignadoNombre ?? "Sin responsable asignado"}</Dato>
        <Dato etiqueta="Tipo documental">{etiquetaExpediente(metadatos.tipoDocumentoPrincipal)}</Dato>
        <Dato etiqueta="Número de folios">{expediente.cantidadFolios}</Dato>
        <Dato etiqueta="Clasificación CCD">{clasificacionCCD.codigoSubserie ?? clasificacionCCD.codigoSerie}</Dato>
        <Dato etiqueta="Fecha de ingreso"><time dateTime={expediente.fechaIngreso}>{fechaExpediente(expediente.fechaIngreso, true)}</time></Dato>
        <Dato etiqueta="Fecha límite de atención"><time dateTime={expediente.fechaLimiteAtencion}>{fechaExpediente(expediente.fechaLimiteAtencion, true)}</time></Dato>
        <Dato etiqueta="Plazo restante">
          {expediente.estadoFlujo === "ARCHIVADO" ? "Expediente archivado" : plazoExpediente(expediente.fechaLimiteAtencion)}
          <span className="block text-xs text-slate-500">Referencia en días calendario · hora de Lima</span>
        </Dato>
        <Dato etiqueta="Área de origen">{etiquetaExpediente(expediente.areaOrigen)}</Dato>
        {metadatos.canalIngreso && <Dato etiqueta="Canal de ingreso">{etiquetaExpediente(metadatos.canalIngreso)}</Dato>}
        <Dato etiqueta="Registrado por">{metadatos.creadorNombre}</Dato>
      </dl>
      {metadatos.palabrasClave.length > 0 && (
        <div className="mt-6 border-t border-slate-100 pt-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Palabras clave</p>
          <ul aria-label="Palabras clave" className="mt-2 flex flex-wrap gap-2">
            {metadatos.palabrasClave.map((palabra) => <li key={palabra} className="rounded-md bg-slate-100 px-2.5 py-1 text-xs text-slate-700">{palabra}</li>)}
          </ul>
        </div>
      )}
    </section>
  );
}
