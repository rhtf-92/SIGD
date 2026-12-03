/**
 * Validador de Código de Verificación Digital (CVD) — F_ADRIANO / ENT-M04-05.
 * Formatos: CVD-YYYY-RD-XXXXXX-XXXX y CVD-YYYY-XXXXXXXXXXXXXXXX
 * Ejemplo de demostración: CVD-2026-RD-000412-892F
 * Marco: D.S. N° 070-2013-PCM (representación impresa de documento electrónico).
 */

export const CVD_PATTERN =
  /^(?:CVD-(?:19|20)\d{2}-[A-Z]{2,6}-\d{6}-[A-Z0-9]{4}|CVD-(?:19|20)\d{2}-[A-F0-9]{16})$/;

export const CVD_INPUT_MASK_HINT = "CVD-YYYY-RD-XXXXXX-XXXX o CVD-YYYY-XXXXXXXXXXXXXXXX";

export interface CvdValidation {
  valido: boolean;
  normalizado: string;
  motivo?: string;
}

/** Normaliza el ingreso del usuario (mayúsculas + trim + colapsa espacios/guiones dobles). */
export function normalizarCvd(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, "");
}

/**
 * Aplica máscara de entrada guiada mientras el usuario escribe.
 * Conserva el formato compacto hexadecimal; en el formato canónico separa
 * prefijo, año, tipo de acto, correlativo y sufijo.
 */
export function aplicarMascaraCvd(raw: string): string {
  const compacto = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const sinPrefijo = compacto.startsWith("CVD") ? compacto.slice(3) : compacto;
  if (/^\d{4}[A-F0-9]{0,16}$/.test(sinPrefijo) && sinPrefijo.length > 4) {
    const anio = sinPrefijo.slice(0, 4);
    const hash = sinPrefijo.slice(4, 20);
    return `CVD-${anio}${hash ? `-${hash}` : ""}`;
  }

  const limpio = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const sinPrefijoCanonico = limpio.startsWith("CVD") ? limpio.slice(3) : limpio;
  const coincidencia = sinPrefijoCanonico.match(/^(\d{0,4})([A-Z]{0,6})(\d{0,6})([A-Z0-9]{0,4})/);
  if (!coincidencia) return "CVD";

  const [, anio = "", tipo = "", correlativo = "", sufijo = ""] = coincidencia;
  return ["CVD", anio, tipo, correlativo, sufijo]
    .filter(Boolean)
    .join("-")
    .slice(0, 24);
}

/** Extrae el primer CVD embebido en un texto (útil para QR escaneado o PDF). */
export function extraerCvdDeTexto(texto: string): string | null {
  const match = texto
    .toUpperCase()
    .match(/CVD-(?:(?:19|20)\d{2}-[A-Z]{2,6}-\d{6}-[A-Z0-9]{4}|(?:19|20)\d{2}-[A-F0-9]{16})/);
  return match ? match[0] : null;
}

export function validarCvd(raw: string): CvdValidation {
  const normalizado = normalizarCvd(raw);
  if (!normalizado) {
    return { valido: false, normalizado, motivo: "Ingrese un código CVD para verificar." };
  }
  if (!CVD_PATTERN.test(normalizado)) {
    return {
      valido: false,
      normalizado,
      motivo: `Formato inválido. Use ${CVD_INPUT_MASK_HINT} (ej. CVD-2026-RD-000412-892F).`,
    };
  }
  const anio = Number(normalizado.split("-")[1]);
  if (anio < 2013 || anio > new Date().getFullYear() + 1) {
    return {
      valido: false,
      normalizado,
      motivo: `Año ${anio} fuera de rango institucional (2013–actualidad). Posible código apócrifo.`,
    };
  }
  return { valido: true, normalizado };
}
