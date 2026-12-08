import { useState } from "react";
import { QueryClient, useMutation, useQueryClient } from "@tanstack/react-query";

import { crearServicioExpedienteActions } from "../api/expedienteActions";
import { ErrorAccionExpediente } from "../types/expedienteActions";
import type {
  AccionExpediente,
  NotificacionExpediente,
  SolicitudAcumulacion,
  SolicitudDerivacion,
  SolicitudRecepcion,
  SolicitudAtencion,
  SolicitudArchivado,
  SolicitudObservacion,
  SolicitudSubsanacion,
  SolicitudEnviarAFirma,
  SolicitudResolver,
  UseExpedienteActionsOptions
} from "../types/expedienteActions";
import { adaptarErrorAccion } from "../utils/expedienteActions";

const servicioSinContratos = crearServicioExpedienteActions();
const bloqueos = new WeakMap<QueryClient, Set<string>>();
const idsDerivacion = (entrada: SolicitudDerivacion) => [entrada.expediente.id];
const idsRecepcion = (entrada: SolicitudRecepcion) => [entrada.expediente.id];
const idsAtencion = (entrada: SolicitudAtencion) => [entrada.expediente.id];
const idsEnviarAFirma = (entrada: SolicitudEnviarAFirma) => [entrada.expediente.id];
const idsResolver = (entrada: SolicitudResolver) => [entrada.expediente.id];
const idsArchivado = (entrada: SolicitudArchivado) => [entrada.expediente.id];
const idsObservacion = (entrada: SolicitudObservacion) => [entrada.expediente.id];
const idsSubsanacion = (entrada: SolicitudSubsanacion) => [entrada.expediente.id];
const idsAcumulacion = (entrada: SolicitudAcumulacion) => [entrada.principal.id, ...entrada.conexos.map((item) => item.id)];

function useAccion<Entrada, Salida>(
  operacion: ((entrada: Entrada) => Promise<Salida>) | undefined,
  ids: (entrada: Entrada) => readonly string[],
  mensajeExito: string,
  opciones: UseExpedienteActionsOptions,
  notificar: (aviso: NotificacionExpediente) => void,
): AccionExpediente<Entrada, Salida> {
  const cliente = useQueryClient();
  const mutacion = useMutation<Salida, ErrorAccionExpediente, Entrada>({
    retry: false,
    mutationFn: async (entrada) => {
      if (!operacion) throw new ErrorAccionExpediente("Esta operación aún no está disponible. Falta completar su integración con el servidor.", "integracion");
      try { return await operacion(entrada); } catch (error) { throw adaptarErrorAccion(error); }
    },
    onSuccess: async (_resultado, entrada) => {
      // Un fallo de revalidación no convierte una escritura confirmada en fallo de envío.
      try {
        const claves = opciones.obtenerClavesAfectadas(ids(entrada));
        await Promise.all(
          claves
            .filter((clave) => clave.length > 0)
            .map((queryKey) =>
              cliente.invalidateQueries(
                { queryKey, exact: queryKey[1] !== "bandeja" },
                { throwOnError: true },
              ),
            ),
        );
        notificar({ tipo: "success", mensaje: mensajeExito });
      } catch {
        notificar({ tipo: "aviso", mensaje: `${mensajeExito} No se pudieron actualizar todas las vistas. Actualice los datos sin repetir la operación.` });
      }
    },
    onError: (error) => notificar({ tipo: "error", mensaje: error.message }),
  });

  return {
    disponible: Boolean(operacion), pending: mutacion.isPending, estado: mutacion.status,
    error: mutacion.error, resultado: mutacion.data, restablecer: mutacion.reset,
    ejecutar: async (entrada) => {
      const afectados = ids(entrada);
      let activos = bloqueos.get(cliente);
      if (!activos) { activos = new Set(); bloqueos.set(cliente, activos); }
      if (afectados.some((id) => activos.has(id))) return false;
      afectados.forEach((id) => activos.add(id));
      try { await mutacion.mutateAsync(entrada); return true; }
      catch { return false; }
      finally { afectados.forEach((id) => activos.delete(id)); }
    },
  };
}

export function useExpedienteActions(opciones: UseExpedienteActionsOptions) {
  const [notificacion, setNotificacion] = useState<NotificacionExpediente | null>(null);
  const servicio = opciones.servicio ?? servicioSinContratos;
  function notificar(aviso: NotificacionExpediente) {
    setNotificacion(aviso);
    opciones.notificar?.(aviso);
  }
  const derivacion = useAccion(servicio.derivar, idsDerivacion, "La derivación fue registrada correctamente.", opciones, notificar);
  const recepcion = useAccion(servicio.recepcionar, idsRecepcion, "El expediente fue recepcionado correctamente.", opciones, notificar);
  const atencion = useAccion(servicio.atender, idsAtencion, "La atención resolutiva fue emitida y notificada a la Casilla Electrónica.", opciones, notificar);
  const enviarAFirma = useAccion(servicio.enviarAFirma, idsEnviarAFirma, "El expediente fue enviado a despacho para firma.", opciones, notificar);
  const resolver = useAccion(servicio.resolver, idsResolver, "El expediente fue resuelto con firma y notificado a la Casilla Electrónica.", opciones, notificar);
  const archivado = useAccion(servicio.archivar, idsArchivado, "El expediente fue archivado físicamente de forma formal.", opciones, notificar);
  const observacion = useAccion(servicio.observar, idsObservacion, "La observación fue registrada. El servidor confirmó la suspensión temporal del SLA.", opciones, notificar);
  const subsanacion = useAccion(servicio.subsanar, idsSubsanacion, "La subsanación fue registrada correctamente.", opciones, notificar);
  const acumulacion = useAccion(servicio.acumular, idsAcumulacion, "La acumulación fue registrada correctamente.", opciones, notificar);
  return { derivacion, recepcion, atencion, enviarAFirma, resolver, archivado, observacion, subsanacion, acumulacion, notificacion, limpiarNotificacion: () => setNotificacion(null) };
}
