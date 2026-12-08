const UNIDADES = [
  "",
  "UN",
  "DOS",
  "TRES",
  "CUATRO",
  "CINCO",
  "SEIS",
  "SIETE",
  "OCHO",
  "NUEVE",
  "DIEZ",
  "ONCE",
  "DOCE",
  "TRECE",
  "CATORCE",
  "QUINCE",
  "DIECISÉIS",
  "DIECISIETE",
  "DIECIOCHO",
  "DIECINUEVE",
  "VEINTE",
];

const DECENAS = [
  "",
  "",
  "VEINTI",
  "TREINTA",
  "CUARENTA",
  "CINCUENTA",
  "SESENTA",
  "SETENTA",
  "OCHENTA",
  "NOVENTA",
];

const CENTENAS = [
  "",
  "CIENTO",
  "DOSCIENTOS",
  "TRESCIENTOS",
  "CUATROCIENTOS",
  "QUINIENTOS",
  "SEISCIENTOS",
  "SETECIENTOS",
  "OCHOCIENTOS",
  "NOVECIENTOS",
];

function convertirGrupoMenorMil(n: number): string {
  if (n === 0) return "";
  if (n === 100) return "CIEN";
  const centenas = Math.floor(n / 100);
  const resto = n % 100;
  const partes: string[] = [];
  if (centenas > 0) partes.push(CENTENAS[centenas]);
  if (resto > 0) {
    if (resto <= 20) {
      partes.push(UNIDADES[resto]);
    } else if (resto < 30) {
      partes.push(`VEINTI${UNIDADES[resto - 20]}`);
    } else {
      const dec = Math.floor(resto / 10);
      const uni = resto % 10;
      partes.push(uni > 0 ? `${DECENAS[dec]} Y ${UNIDADES[uni]}` : DECENAS[dec]);
    }
  }
  return partes.join(" ");
}

function convertirEntero(n: number): string {
  if (n === 0) return "CERO";
  if (n >= 1_000_000) return String(n);
  const miles = Math.floor(n / 1000);
  const resto = n % 1000;
  const partes: string[] = [];
  if (miles === 1) {
    partes.push("MIL");
  } else if (miles > 1) {
    partes.push(`${convertirGrupoMenorMil(miles)} MIL`);
  }
  if (resto > 0) {
    partes.push(convertirGrupoMenorMil(resto));
  }
  return partes.join(" ").trim();
}

/**
 * Convierte un monto numérico a su expresión legal en letras (ej. "TREINTA Y CINCO CON 00/100 SOLES").
 */
export function montoEnLetras(monto: number | string, moneda = "PEN"): string {
  const num = Number(monto);
  if (!Number.isFinite(num) || num < 0) return "";
  const redondeado = Math.round(num * 100);
  const entero = Math.floor(redondeado / 100);
  const centavos = String(redondeado % 100).padStart(2, "0");
  const sufijoMoneda = moneda.toUpperCase() === "USD" ? "DÓLARES AMERICANOS" : "SOLES";
  return `${convertirEntero(entero)} CON ${centavos}/100 ${sufijoMoneda}`;
}

export function formatearSoles(monto: number | string): string {
  const num = Number(monto);
  return `S/ ${Number.isFinite(num) ? num.toFixed(2) : "0.00"}`;
}
