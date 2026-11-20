/**
 * Cálculo de días hábiles (Lun–Vie menos feriados) — F_ADRIANO / ENT-M04-01.
 * Usado por EtapasStepper para el cronómetro de permanencia por etapa,
 * por el semáforo SLA de la carátula y para la detección de cuellos de botella.
 *
 * El cómputo se hace en fecha civil de America/Lima (zona horaria oficial),
 * no en la zona horaria del navegador, conforme al Art. 143 del TUO de la
 * Ley N° 27444.
 */

/** Feriados nacionales fijos + feriados regionales de Ucayali. */
const FERIADOS_FIJOS_MMDD = new Set([
  "01-01", // Año Nuevo
  "05-01", // Día del Trabajo
  "06-07", // Batalla de Arica y Día de la Bandera
  "06-24", // San Juan Bautista (feriado regional Ucayali)
  "06-29", // San Pedro y San Pablo
  "07-23", // Día de la Fuerza Aérea del Perú
  "07-28", // Fiestas Patrias
  "07-29", // Fiestas Patrias
  "08-06", // Batalla de Junín
  "08-30", // Santa Rosa de Lima
  "10-08", // Combate de Angamos
  "10-13", // Aniversario de Coronel Portillo / Pucallpa (Ucayali)
  "11-01", // Todos los Santos
  "12-08", // Inmaculada Concepción
  "12-09", // Batalla de Ayacucho
  "12-25", // Navidad
]);

interface FechaLima {
  anio: number;
  mes: number;
  dia: number;
}

const formateadorLima = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Lima",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function fechaLima(fecha: Date): FechaLima {
  const partes = formateadorLima.formatToParts(fecha);
  const valor = (tipo: Intl.DateTimeFormatPartTypes): number =>
    Number(partes.find((parte) => parte.type === tipo)?.value ?? 0);
  return {
    anio: valor("year"),
    mes: valor("month"),
    dia: valor("day"),
  };
}

function dosDigitos(valor: number): string {
  return String(valor).padStart(2, "0");
}

function diaSemana(fecha: FechaLima): number {
  return new Date(Date.UTC(fecha.anio, fecha.mes - 1, fecha.dia)).getUTCDay();
}

function esDiaHabilLima(fecha: FechaLima, feriadosExtra: string[]): boolean {
  const dia = diaSemana(fecha);
  if (dia === 0 || dia === 6) return false; // Dom / Sáb
  const mmDd = `${dosDigitos(fecha.mes)}-${dosDigitos(fecha.dia)}`;
  if (FERIADOS_FIJOS_MMDD.has(mmDd)) return false;
  if (feriadosExtra.includes(`${fecha.anio}-${mmDd}`)) return false;
  return true;
}

export function esDiaHabil(fecha: Date, feriadosExtra: string[] = []): boolean {
  if (Number.isNaN(fecha.getTime())) return false;
  return esDiaHabilLima(fechaLima(fecha), feriadosExtra);
}

/** Días hábiles transcurridos entre inicio y fin (fin exclusivo si es hoy). */
export function diasHabilesEntre(
  inicioIso: string | undefined,
  finIso?: string,
  feriadosExtra: string[] = [],
): number {
  if (!inicioIso) return 0;
  const inicio = new Date(inicioIso);
  if (Number.isNaN(inicio.getTime())) return 0;
  const fin = finIso ? new Date(finIso) : new Date();
  if (Number.isNaN(fin.getTime()) || fin < inicio) return 0;

  const inicioLima = fechaLima(inicio);
  const finLima = fechaLima(fin);
  let cursor = Date.UTC(inicioLima.anio, inicioLima.mes - 1, inicioLima.dia);
  const limite = Date.UTC(finLima.anio, finLima.mes - 1, finLima.dia);
  let contador = 0;

  while (cursor < limite) {
    const fecha = new Date(cursor);
    if (
      esDiaHabilLima(
        {
          anio: fecha.getUTCFullYear(),
          mes: fecha.getUTCMonth() + 1,
          dia: fecha.getUTCDate(),
        },
        feriadosExtra,
      )
    ) {
      contador += 1;
    }
    cursor += 86_400_000;
  }
  return contador;
}

/** Clasifica la permanencia contra el SLA de la etapa (semáforo). */
export function clasificarPermanencia(
  diasHabiles: number,
  slaDias: number,
): "EN_PLAZO" | "POR_VENCER" | "VENCIDA" {
  if (slaDias <= 0) return "EN_PLAZO";
  const ratio = diasHabiles / slaDias;
  if (ratio < 0.6) return "EN_PLAZO";
  if (ratio <= 1) return "POR_VENCER";
  return "VENCIDA";
}
