export type EstadoSla = 'VERDE' | 'AMARILLO' | 'ROJO';

export type EstadoCalendarioSla =
  | 'OFICIAL_INSTITUCIONAL'
  | 'PROVISIONAL_BASE_LEGAL_PERU';

export interface MetadatosCalendarioSla {
  diasNoLaborables: readonly string[];
  estadoCalendario: EstadoCalendarioSla;
  notaCalendario: string | null;
}

/** El calendario institucional entrega días no laborables como fechas civiles YYYY-MM-DD. */
export interface CalendarioLaboralPort {
  obtenerDiasNoLaborables(desde: string, hasta: string): Promise<readonly string[]>;
  obtenerMetadatosCalendario?(desde: string, hasta: string): Promise<MetadatosCalendarioSla>;
}

export interface SuspensionPlazoSla {
  /** Fecha civil YYYY-MM-DD en la que se notificó observación/suspensión. */
  desde: string;
  /** Fecha civil YYYY-MM-DD de levantamiento/subsanación, o null si continúa suspendido. */
  hasta: string | null;
}

export interface EntradaSla {
  fechaInicio: string;
  fechaActual: string;
  diasHabilesLimite?: number;
  porcentajeAmarilloDesde?: number;
  diasNoLaborables?: ReadonlySet<string>;
  suspensiones?: readonly SuspensionPlazoSla[];
  estadoCalendario?: EstadoCalendarioSla;
  notaCalendario?: string | null;
}

export interface ResultadoSla {
  fechaInicio: string;
  fechaCalculo: string;
  fechaLimite: string;
  diasHabilesLimite: number;
  diasHabilesTranscurridos: number;
  diasHabilesRestantes: number;
  porcentaje: number;
  estado: EstadoSla;
  diasHabilesSuspendidos?: number;
  suspendidoActualmente?: boolean;
  estadoCalendario?: EstadoCalendarioSla;
  notaCalendario?: string | null;
  feriadosExcluidos?: readonly string[];
}
