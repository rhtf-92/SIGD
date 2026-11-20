import { useQuery } from "@tanstack/react-query";

import { apiGetConAuthSilenciosa } from "../api/client";
import type { FondoDocumental } from "../types/ccdArchivistica";

interface RespuestaCcd {
  elementos: readonly FondoDocumental[];
}

/**
 * Árbol CCD institucional leído desde `sigd_doc.serie_documental_ccd`.
 * No hay catálogo local de respaldo: si la BD está vacía, el selector
 * simplemente no ofrece series.
 */
export function useCcdCatalogo() {
  return useQuery({
    queryKey: ["ccd", "catalogo"],
    queryFn: async (): Promise<readonly FondoDocumental[]> => {
      const { data } = await apiGetConAuthSilenciosa<RespuestaCcd>(
        "/api/v1/expedientes/bandeja-operativa/clasificador-ccd",
      );
      return Array.isArray(data?.elementos) ? data.elementos : [];
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
}
