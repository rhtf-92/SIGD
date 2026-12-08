import type { Sla } from "./rutadoc.dto";
import { FechaRutaDoc } from "./RutaDocEstado";

export default function RutaDocSla({ datos }: { datos: Sla }) {
  const esOficial = datos.estadoCalendario === "OFICIAL_INSTITUCIONAL";
  return <>
    {!esOficial && (
      <p role="note" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
        {datos.notaCalendario ||
          "Calendario SLA referencial con feriados nacionales del Perú; el calendario institucional completo está pendiente de aprobación."}
      </p>
    )}
    <dl aria-label="SLA del backend" className="rounded border p-3">
      <dt>Estado SLA</dt><dd>{datos.estado}{datos.suspendidoActualmente ? " (Suspendido por observación)" : ""}</dd>
      <dt>Inicio legal</dt><dd><FechaRutaDoc valor={datos.fechaInicio} /></dd>
      <dt>Calculado</dt><dd><FechaRutaDoc valor={datos.fechaCalculo} /></dd>
      <dt>{esOficial ? "Fecha límite" : "Fecha límite referencial"}</dt><dd><FechaRutaDoc valor={datos.fechaLimite} /></dd>
      <dt>Plazo hábil</dt><dd>{datos.diasHabilesLimite} días hábiles</dd>
      <dt>Días transcurridos</dt><dd>{datos.diasHabilesTranscurridos}</dd>
      <dt>Días restantes</dt><dd>{datos.diasHabilesRestantes}</dd>
      {typeof datos.diasHabilesSuspendidos === "number" && datos.diasHabilesSuspendidos > 0 && (
        <><dt>Días suspendidos</dt><dd>{datos.diasHabilesSuspendidos}</dd></>
      )}
      {datos.feriadosExcluidos && datos.feriadosExcluidos.length > 0 && (
        <><dt>Feriados excluidos</dt><dd>{datos.feriadosExcluidos.join(", ")}</dd></>
      )}
      <dt>Porcentaje</dt><dd>{datos.porcentaje}%</dd>
    </dl>
  </>;
}
