import type { QueryClient } from "@tanstack/react-query";
import { useAuthStore } from "../stores/authStore";

export const CASILLA_QUERY_KEYS = {
  all: ["casilla"] as const,
  sesion: (usuarioId: string, version: number) => ["casilla", usuarioId, version] as const,
};

/** El cambio se observa aunque la bandeja esté desmontada. */
export function protegerCacheCasilla(cliente: QueryClient) {
  let version = useAuthStore.getState().versionSesion;
  return useAuthStore.subscribe(() => {
    const siguiente = useAuthStore.getState().versionSesion;
    if (version === siguiente) return;
    version = siguiente;
    const filtro = { queryKey: CASILLA_QUERY_KEYS.all };
    void cliente.cancelQueries(filtro);
    cliente.removeQueries(filtro);
    const mutaciones = cliente.getMutationCache();
    for (const mutacion of mutaciones.findAll({ mutationKey: CASILLA_QUERY_KEYS.all })) {
      mutaciones.remove(mutacion);
    }
  });
}
