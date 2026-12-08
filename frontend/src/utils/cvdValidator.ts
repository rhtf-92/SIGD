/**
 * Validador de Código de Verificación Digital (CVD) — F_ADRIANO / ENT-M04-05.
 * Formato canónico: CVD-YYYY-RD-XXXXXX-XXXX
 * Ejemplo válido: CVD-2026-RD-000412-892F
 * Marco: D.S. N° 070-2013-PCM (representación impresa de documento electrónico).
 */

export const CVD_PATTERN =
  /^CVD-(19|20)\d{2}-(?:[A-Z]{2,6}-\d{6}-[A-F0-9]{4}|[A-F0-9]{8,24}|[A-Z0-9]{2,12}(?:-[A-Z0-9]{2,16})+)$/;

export const CVD_INPUT_MASK_HINT = "CVD-YYYY-RD-XXXXXX-XXXX o CVD-YYYY-XXXXXXXXXXXXXXXX";

export interface CvdValidation {
  valido: boolean;
  normalizado: string;
  motivo?: string;
}

/** Normaliza el ingreso del usuario (mayúsculas + trim + colapsa espacios). */
export function normalizarCvd(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, "");
}

/**
 * Normaliza/aplica máscara de entrada guiada sin mutilar CVDs reales pegados o escritos
 * (ej. CVD-2026-2A15ED0907224802, CVD-2026-E6EB33D4D4BC92EC, CVD-2026-MOD-806593 o CVD-2026-RD-000412-892F)
 * ni recibos institucionales (R-IESTP-..., REC-..., PAG-...).
 */
export function aplicarMascaraCvd(raw: string): string {
  const normalizado = raw
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^-+/, "");

  if (!normalizado) {
    return "";
  }

  if (
    /^(?:R-IESTP|REC|PAG|EXP|CARGO)(?:-|$)/.test(normalizado) ||
    normalizado.includes("-")
  ) {
    return normalizado.slice(0, 42);
  }

  const limpio = normalizado.replace(/[^A-Z0-9]/g, "");
  if (limpio.length <= 3 && "CVD".startsWith(limpio)) {
    return limpio;
  }

  const sinPrefijo = limpio.startsWith("CVD") ? limpio.slice(3) : limpio;
  if (!sinPrefijo) {
    return "CVD";
  }

  if (sinPrefijo.length < 4 || !/^\d{4}/.test(sinPrefijo)) {
    return (limpio.startsWith("CVD") ? `CVD-${sinPrefijo}` : limpio).slice(0, 42);
  }

  const anio = sinPrefijo.slice(0, 4);
  const resto = sinPrefijo.slice(4);
  if (!resto) {
    return `CVD-${anio}`;
  }

  // Solo segmentar automáticamente como tipo-correlativo-sufijo cuando el prefijo del tipo
  // incluye letras fuera de hex [G-Z] (p. ej. RD, RES, MEM, CERT, MOD), evitando deformar CVDs hexadecimales.
  const matchTipo = resto.match(/^([A-Z]{2,6})(\d.*)$/);
  if (matchTipo && /[G-Z]/.test(matchTipo[1])) {
    const tipo = matchTipo[1];
    const cola = matchTipo[2];
    const corr = cola.replace(/[^0-9]/g, "").slice(0, 6);
    const despuesCorr = cola.slice(corr.length);
    const sufijo = despuesCorr.replace(/[^A-F0-9]/g, "").slice(0, 4);
    let out = `CVD-${anio}-${tipo}`;
    if (corr) out += `-${corr}`;
    if (sufijo) out += `-${sufijo}`;
    return out.slice(0, 42);
  }

  return `CVD-${anio}-${resto}`.slice(0, 42);
}

/** Extrae el primer CVD embebido en un texto (útil para QR escaneado o PDF). */
export function extraerCvdDeTexto(texto: string): string | null {
  const match = texto
    .toUpperCase()
    .match(/CVD-(?:19|20)\d{2}-(?:[A-Z]{2,6}-\d{6}-[A-F0-9]{4}|[A-Z0-9]{2,16}(?:-[A-Z0-9]{2,16})*)/);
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
      motivo: `Formato inválido. Use la máscara ${CVD_INPUT_MASK_HINT} (ej. CVD-2026-RD-000412-892F).`,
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
