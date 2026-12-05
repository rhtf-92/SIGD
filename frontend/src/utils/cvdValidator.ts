/**
 * Validador de Código de Verificación Digital (CVD).
 * Soporta formato canónico CVD-YYYY-TIPO-XXXXXX-XXXX y formato general CVD-[A-Z0-9-]{6,36}.
 * Marco: D.S. N° 070-2013-PCM (representación impresa de documento electrónico).
 */

export const CVD_PATTERN =
  /^CVD-(19|20)\d{2}-[A-Z]{2,6}-\d{6}-[A-F0-9]{4}$/;

export const CVD_GENERAL_PATTERN = /^CVD-[A-Z0-9-]{6,36}$/;

export const CVD_INPUT_MASK_HINT = "CVD-YYYY-RD-XXXXXX-XXXX";

export interface CvdValidation {
  valido: boolean;
  normalizado: string;
  motivo?: string;
}

/** Normaliza el ingreso del usuario (mayúsculas + trim + sin espacios). */
export function normalizarCvd(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, "");
}

/**
 * Normaliza la entrada guiada mientras el usuario escribe o pega un código CVD,
 * sin truncar ni deformar códigos válidos de formato canónico o institucional.
 */
export function aplicarMascaraCvd(raw: string): string {
  const limpio = raw
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/[^A-Z0-9-]/g, "");
  if (!limpio) return "";
  const sinDobleGuion = limpio.replace(/-{2,}/g, "-");
  return sinDobleGuion.slice(0, 40);
}

/** Extrae el primer CVD embebido en un texto o PDF (QR o estampa lateral). */
export function extraerCvdDeTexto(texto: string): string | null {
  const upper = texto.toUpperCase();
  const canonico = upper.match(
    /CVD-(?:19|20)\d{2}-[A-Z]{2,8}-\d{4,6}-[A-F0-9]{4}/,
  );
  if (canonico) return canonico[0];

  const general = upper.match(/CVD-(?:19|20)\d{2}-[A-Z0-9-]{6,24}/);
  if (general) return general[0];

  const basico = upper.match(/CVD-[A-Z0-9-]{6,36}/);
  return basico ? basico[0] : null;
}

export function validarCvd(raw: string): CvdValidation {
  const normalizado = normalizarCvd(raw);
  if (!normalizado) {
    return { valido: false, normalizado, motivo: "Ingrese un código CVD para verificar." };
  }

  const coincide =
    CVD_PATTERN.test(normalizado) || CVD_GENERAL_PATTERN.test(normalizado);

  if (!coincide) {
    return {
      valido: false,
      normalizado,
      motivo: `Formato inválido. Use ${CVD_INPUT_MASK_HINT} (ej. CVD-2026-RD-000001-A1B2).`,
    };
  }

  const partes = normalizado.split("-");
  const segundoBloque = partes[1] ?? "";
  if (/^\d{4}$/.test(segundoBloque)) {
    const anio = Number(segundoBloque);
    if (anio < 2013 || anio > new Date().getFullYear() + 1) {
      return {
        valido: false,
        normalizado,
        motivo: `Año ${anio} fuera de rango institucional (2013–actualidad). Posible código apócrifo.`,
      };
    }
  }

  return { valido: true, normalizado };
}
