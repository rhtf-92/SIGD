/**
 * Cálculo de semáforo SLA cuando la fuente de verdad es la FECHA LÍMITE
 * persistida en la BD, no una fecha de ingreso + 30 días.
 *
 * `slaCalculator.ts` se conserva intacto (lo usan otros módulos); este helper
 * es complementario y respeta los mismos umbrales institucionales y feriados.
 */
import {
  calculateSlaStatus,
  countBusinessDays,
  formatLocalDateKey,
  type SlaCalculationResult,
  type SlaStatus,
} from "./slaCalculator";

const MENSAJES: Record<SlaStatus, (dias: number, plazo: number) => string> = {
  VENCIDO: (dias, plazo) =>
    `Vencido hace ${Math.abs(dias)} día(s) hábil(es) (plazo legal de ${plazo} días hábiles excedido)`,
  CRITICO: (dias) =>
    `Vencimiento inminente: queda(n) ${dias} día(s) hábil(es) para la fecha límite de atención`,
  ALERTA: (dias) =>
    `Atención preventiva: queda(n) ${dias} día(s) hábil(es) para la fecha límite de atención`,
  NORMAL: (dias) =>
    `En plazo ordinario: queda(n) ${dias} día(s) hábil(es) para la fecha límite de atención`,
};

/**
 * Estado SLA derivado de `fechaLimiteAtencion`.
 * Un valor inválido degrada de forma segura al cálculo histórico por fecha de ingreso.
 */
export function calcularSlaPorFechaLimite(
  fechaLimiteAtencion: string | Date | null | undefined,
  fechaReferencia: Date = new Date(),
  plazoMaximoDiasHabiles = 30,
): SlaCalculationResult {
  const limite = fechaLimiteAtencion ? new Date(fechaLimiteAtencion) : new Date(Number.NaN);
  if (Number.isNaN(limite.getTime())) {
    return calculateSlaStatus(fechaReferencia, fechaReferencia, plazoMaximoDiasHabiles);
  }

  const diasRestantes = countBusinessDays(fechaReferencia, limite);
  const estaVencido = diasRestantes < 0;
  const diasConsumidos = Math.max(0, plazoMaximoDiasHabiles - diasRestantes);

  let estado: SlaStatus;
  if (estaVencido) {
    estado = "VENCIDO";
  } else if (diasRestantes <= 4) {
    estado = "CRITICO";
  } else if (diasRestantes <= 14) {
    estado = "ALERTA";
  } else {
    estado = "NORMAL";
  }

  return {
    diasHabilesConsumidos: diasConsumidos,
    diasHabilesRestantes: diasRestantes,
    plazoMaximoDiasHabiles,
    porcentajeConsumido: Math.min(
      100,
      Math.round((diasConsumidos / plazoMaximoDiasHabiles) * 100),
    ),
    estado,
    estaVencido,
    fechaVencimientoCalculada: formatLocalDateKey(limite),
    mensajeExplicativo: MENSAJES[estado](diasRestantes, plazoMaximoDiasHabiles),
  };
}

/** Días hábiles restantes hasta la fecha límite (negativo si ya venció). */
export function diasHabilesRestantes(
  fechaLimiteAtencion: string | Date | null | undefined,
  fechaReferencia: Date = new Date(),
): number {
  return calcularSlaPorFechaLimite(fechaLimiteAtencion, fechaReferencia).diasHabilesRestantes;
}
