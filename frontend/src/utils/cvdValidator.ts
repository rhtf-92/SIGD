/**
 * Validador de Código de Verificación Digital (CVD) — SIGD RENATO.
 * Admite el CVD-YYYY-<16 hex> (incluyendo series sintéticas 2090-2099) y el formato documental heredado.
 * Marco: D.S. N° 070-2013-PCM (representación impresa de documento electrónico).
 */

const CUERPO_CVD =
  'CVD-(?:(?:19|20)\\d{2}-(?:[A-F0-9]{16}|[A-Z]{2,6}-\\d{6}-[A-F0-9]{4})|(?:EST|ING)-[A-Z0-9]{10,20})';
export const CVD_PATTERN = new RegExp(`^${CUERPO_CVD}$`);

export const CVD_INPUT_MASK_HINT =
  "CVD-YYYY-XXXXXXXXXXXXXXXX, CVD-YYYY-RD-XXXXXX-XXXX o CVD-EST-XXXXXXXXXXXXXXXX";

export interface CvdValidation {
  valido: boolean;
  normalizado: string;
  motivo?: string;
}

/** Normaliza el ingreso del usuario (mayúsculas + trim + elimina espacios). */
export function normalizarCvd(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, "");
}

/**
 * Aplica máscara de entrada guiada mientras el usuario escribe.
 * Preserva el identificador hexadecimal de 16 caracteres cuando el código ya trae guiones.
 */
export function aplicarMascaraCvd(raw: string): string {
  const normalizado = normalizarCvd(raw).replace(/[^A-Z0-9-]/g, "");
  if (normalizado.includes("-") || /^C(?:V(?:D)?)?$/.test(normalizado)) {
    return normalizado.slice(0, 40);
  }
  const compacto = normalizado.match(/^(?:CVD)?((?:19|20)\d{2})([A-F0-9]{16})$/);
  if (compacto) return `CVD-${compacto[1]}-${compacto[2]}`;
  const limpio = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const sinPrefijo = limpio.startsWith("CVD") ? limpio.slice(3) : limpio;
  const anio = sinPrefijo.slice(0, 4).replace(/[^0-9]/g, "");
  let resto = sinPrefijo.slice(4).replace(/[^A-Z0-9]/g, "");
  const tipo = resto.replace(/[^A-Z]/g, "").slice(0, 6);
  resto = resto.slice(tipo.length);
  const correlativo = resto.replace(/[^0-9]/g, "").slice(0, 6);
  resto = resto.slice(correlativo.length);
  const sufijo = resto.replace(/[^A-F0-9]/g, "").slice(0, 4);

  let out = "CVD";
  if (anio) out += `-${anio}`;
  else if (sinPrefijo.length > 0) out += "-";
  if (tipo) out += `-${tipo}`;
  else if (sinPrefijo.length > 4) out += "-";
  if (correlativo) out += `-${correlativo}`;
  if (sufijo) out += `-${sufijo}`;
  return out.slice(0, 24);
}

/** Extrae el primer CVD embebido en un texto (útil para QR escaneado o PDF). */
export function extraerCvdDeTexto(texto: string): string | null {
  const match = texto
    .toUpperCase()
    .match(new RegExp(`(?:^|[^A-Z0-9-])(${CUERPO_CVD})(?![A-Z0-9-])`));
  return match ? match[1] : null;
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
      motivo: `Formato inválido. Use la máscara ${CVD_INPUT_MASK_HINT} (ej. CVD-2026-A1B2C3D4E5F60718).`,
    };
  }
  const segmentoAnio = normalizado.split("-")[1];
  if (/^\d{4}$/.test(segmentoAnio)) {
    const anio = Number(segmentoAnio);
    const anioActual = new Date().getFullYear();
    const esAnioInstitucional = anio >= 2013 && anio <= anioActual + 1;
    const esAnioDemostracion = anio >= 2090 && anio <= 2099;
    if (!esAnioInstitucional && !esAnioDemostracion) {
      return {
        valido: false,
        normalizado,
        motivo: `Año ${anio} fuera de rango institucional (2013–actualidad o serie de demostración 2090–2099).`,
      };
    }
  }
  return { valido: true, normalizado };
}
