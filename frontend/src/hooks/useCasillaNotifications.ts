import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CASILLA_QUERY_KEYS } from "../config/casillaCache";
import { env } from "../config/env";
import { useAuthStore } from "../stores/authStore";

const EVENTOS_CASILLA = new Set(["casilla_notificacion", "NOTIFICACION_DEPOSITADA"]);

async function leerEventos(stream: ReadableStream<Uint8Array>, onNotificacion: () => void) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let pendiente = "";
  let evento = "";
  let tieneDatos = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      pendiente += decoder.decode(value, { stream: true });
      let fin: number;
      while ((fin = pendiente.indexOf("\n")) !== -1) {
        const linea = pendiente.slice(0, fin).replace(/\r$/, "");
        pendiente = pendiente.slice(fin + 1);
        if (!linea) {
          if (tieneDatos && EVENTOS_CASILLA.has(evento)) onNotificacion();
          evento = "";
          tieneDatos = false;
        } else if (linea.startsWith("event:")) {
          evento = linea.slice(6).trimStart();
        } else if (linea.startsWith("data:")) {
          tieneDatos = true;
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/** La página autenticada es la única dueña de la conexión SSE de Casilla. */
export function useCasillaNotifications(usuarioId: string) {
  const queryClient = useQueryClient();
  const version = useAuthStore((state) => state.versionSesion);
  const token = useAuthStore((state) => state.accessToken);
  const [conexion, setConexion] = useState<{ token: string; version: number; conectada: boolean }>();
  const [avisos, setAvisos] = useState({ version, total: 0 });

  useEffect(() => {
    if (!token || typeof fetch !== "function" || typeof ReadableStream === "undefined") return;
    const credencial = token;

    const url = new URL(`${env.apiBaseUrl}${env.apiPrefix}/realtime/stream`, window.location.origin);
    url.searchParams.set("canales", "casilla");
    const controller = new AbortController();
    let temporizador: number | undefined;
    let intentos = 0;

    const vigente = () => {
      const actual = useAuthStore.getState();
      return !controller.signal.aborted && actual.isAuthenticated && actual.usuario?.id === usuarioId
        && actual.versionSesion === version && actual.accessToken === token;
    };
    const sincronizar = () => queryClient.invalidateQueries({
      queryKey: CASILLA_QUERY_KEYS.sesion(usuarioId, version),
    });

    async function conectar() {
      if (!vigente()) return;
      let inicioConexion: number | undefined;
      try {
        const respuesta = await fetch(url, {
          headers: { Authorization: `Bearer ${credencial}`, Accept: "text/event-stream" },
          cache: "no-store",
          signal: controller.signal,
        });
        if (!vigente()) {
          await respuesta.body?.cancel();
          return;
        }
        if (respuesta.status === 401 || respuesta.status === 403) {
          // REST gestiona la renovación. Este token ya rechazado no vuelve a abrir el stream.
          if (respuesta.status === 401) void sincronizar();
          await respuesta.body?.cancel();
          return;
        }
        if (!respuesta.ok || !respuesta.body
          || !respuesta.headers.get("content-type")?.startsWith("text/event-stream")) {
          await respuesta.body?.cancel();
          throw new Error("No se pudo abrir el stream de Casilla.");
        }

        inicioConexion = Date.now();
        setConexion({ token: credencial, version, conectada: true });
        // La bandeja es la fuente de verdad si hubo depósitos durante una desconexión.
        void sincronizar();
        await leerEventos(respuesta.body, () => {
          if (!vigente()) return;
          setAvisos((anterior) => ({ version, total: (anterior.version === version ? anterior.total : 0) + 1 }));
          void sincronizar();
        });
      } catch {
        // Una interrupción de transporte se recupera con el backoff de abajo.
      } finally {
        if (vigente()) setConexion({ token: credencial, version, conectada: false });
      }

      if (!vigente()) return;
      if (inicioConexion !== undefined && Date.now() - inicioConexion >= 15_000) intentos = 0;
      const demora = Math.min(30_000, 1000 * 2 ** Math.min(intentos, 5));
      intentos += 1;
      temporizador = window.setTimeout(() => void conectar(), demora);
    }

    queueMicrotask(() => void conectar());
    return () => {
      controller.abort();
      window.clearTimeout(temporizador);
    };
  }, [queryClient, token, usuarioId, version]);

  return {
    sseConectado: Boolean(conexion?.token === token && conexion?.version === version && conexion?.conectada),
    notificacionesRecibidas: avisos.version === version ? avisos.total : 0,
  };
}
