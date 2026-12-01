export const CVD_INPUT_MASK_HINT = "CVD-AAAA-XXXXXXXXXXXXXXXX";

const PATRON_REAL = /^CVD-\d{4}-[A-Z0-9]{16}$/;
const PATRON_LEGADO = /^CVD-\d{2,4}-[A-Z]{2,6}-\d{4,6}-[A-Z0-9]{4}$/;
const PATRON_BUSQUEDA = /CVD-\d{2,4}-(?:[A-Z]{2,6}-\d{4,6}-[A-Z0-9]{4}|[A-Z0-9]{16})/;

export function normalizarCvd(valor: string): string {
  return valor.trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
}

export function aplicarMascaraCvd(valor: string): string {
  return normalizarCvd(valor).slice(0, 40);
}

export function validarCvd(valor: string): { valido: boolean; normalizado: string; motivo?: string } {
  const normalizado = normalizarCvd(valor);
  if (PATRON_REAL.test(normalizado) || PATRON_LEGADO.test(normalizado)) {
    return { valido: true, normalizado };
  }
  return {
    valido: false,
    normalizado,
    motivo: "Formato invalido. Use el codigo impreso en el documento (ej. CVD-2026-C896E2332DD925E9).",
  };
}

export function extraerCvdDeTexto(texto: string): string | null {
  const m = texto.toUpperCase().match(PATRON_BUSQUEDA);
  return m ? m[0] : null;
}