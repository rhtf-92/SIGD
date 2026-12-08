/**
 * Feriados nacionales obligatorios por ley en la República del Perú y feriados
 * regionales de Ucayali vigentes por norma expresa.
 *
 * Base legal nacional:
 * - D. Leg. N.° 713 (Art. 6): 01/01, Jueves y Viernes Santo, 01/05, 29/06, 28/07, 29/07, 30/08, 08/10, 01/11, 08/12, 25/12.
 * - Ley N.° 31381: 09/12 (Batalla de Ayacucho).
 * - Ley N.° 31530: 06/08 (Batalla de Junín).
 * - Ley N.° 31788: 07/06 (Batalla de Arica y Día de la Bandera).
 * - Ley N.° 31822: 23/07 (Día de la Fuerza Aérea del Perú).
 *
 * Base legal regional Ucayali:
 * - Ley N.° 29001: 24/06 (San Juan Bautista) y 13/10 (Aniversario de Ucayali).
 *
 * NOTA: NO incluye días no laborables compensables decretados discrecionalmente
 * por el Ejecutivo ni feriados institucionales propios; esos deben aprobarse y
 * registrarse formalmente en `sigd_org.calendario_laboral`.
 */

export interface FeriadoLegalInfo {
  fecha: string;
  descripcion: string;
  ambito: 'NACIONAL' | 'REGIONAL_UCAYALI';
  baseLegal: string;
}

function isoUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Algoritmo gregoriano anónimo de Butcher/Meeus para Domingo de Pascua. */
export function calcularDomingoPascuaUtc(anio: number): Date {
  const a = anio % 19;
  const b = Math.floor(anio / 100);
  const c = anio % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(anio, mes - 1, dia));
}

export function obtenerFeriadosLegalesPeruAnio(
  anio: number,
  incluirRegionalUcayali = true,
): FeriadoLegalInfo[] {
  const yyyy = String(anio);
  const pascuaMs = calcularDomingoPascuaUtc(anio).getTime();
  const diaMs = 86_400_000;
  const juevesSanto = isoUtc(pascuaMs - 3 * diaMs);
  const viernesSanto = isoUtc(pascuaMs - 2 * diaMs);

  const lista: FeriadoLegalInfo[] = [
    { fecha: `${yyyy}-01-01`, descripcion: 'Año Nuevo', ambito: 'NACIONAL', baseLegal: 'D. Leg. N.° 713' },
    { fecha: juevesSanto, descripcion: 'Jueves Santo', ambito: 'NACIONAL', baseLegal: 'D. Leg. N.° 713' },
    { fecha: viernesSanto, descripcion: 'Viernes Santo', ambito: 'NACIONAL', baseLegal: 'D. Leg. N.° 713' },
    { fecha: `${yyyy}-05-01`, descripcion: 'Día del Trabajo', ambito: 'NACIONAL', baseLegal: 'D. Leg. N.° 713' },
    { fecha: `${yyyy}-06-07`, descripcion: 'Batalla de Arica y Día de la Bandera', ambito: 'NACIONAL', baseLegal: 'Ley N.° 31788' },
    { fecha: `${yyyy}-06-29`, descripcion: 'Día de San Pedro y San Pablo', ambito: 'NACIONAL', baseLegal: 'D. Leg. N.° 713' },
    { fecha: `${yyyy}-07-23`, descripcion: 'Día de la Fuerza Aérea del Perú', ambito: 'NACIONAL', baseLegal: 'Ley N.° 31822' },
    { fecha: `${yyyy}-07-28`, descripcion: 'Fiestas Patrias', ambito: 'NACIONAL', baseLegal: 'D. Leg. N.° 713' },
    { fecha: `${yyyy}-07-29`, descripcion: 'Fiestas Patrias', ambito: 'NACIONAL', baseLegal: 'D. Leg. N.° 713' },
    { fecha: `${yyyy}-08-06`, descripcion: 'Batalla de Junín', ambito: 'NACIONAL', baseLegal: 'Ley N.° 31530' },
    { fecha: `${yyyy}-08-30`, descripcion: 'Santa Rosa de Lima', ambito: 'NACIONAL', baseLegal: 'D. Leg. N.° 713' },
    { fecha: `${yyyy}-10-08`, descripcion: 'Combate de Angamos', ambito: 'NACIONAL', baseLegal: 'D. Leg. N.° 713' },
    { fecha: `${yyyy}-11-01`, descripcion: 'Día de Todos los Santos', ambito: 'NACIONAL', baseLegal: 'D. Leg. N.° 713' },
    { fecha: `${yyyy}-12-08`, descripcion: 'Inmaculada Concepción', ambito: 'NACIONAL', baseLegal: 'D. Leg. N.° 713' },
    { fecha: `${yyyy}-12-09`, descripcion: 'Batalla de Ayacucho', ambito: 'NACIONAL', baseLegal: 'Ley N.° 31381' },
    { fecha: `${yyyy}-12-25`, descripcion: 'Navidad del Señor', ambito: 'NACIONAL', baseLegal: 'D. Leg. N.° 713' },
  ];

  if (incluirRegionalUcayali) {
    lista.push(
      { fecha: `${yyyy}-06-24`, descripcion: 'Fiesta Patronal de San Juan Bautista', ambito: 'REGIONAL_UCAYALI', baseLegal: 'Ley N.° 29001' },
      { fecha: `${yyyy}-10-13`, descripcion: 'Aniversario de Creación de Ucayali', ambito: 'REGIONAL_UCAYALI', baseLegal: 'Ley N.° 29001' },
    );
  }

  return lista.sort((a, b) => a.fecha.localeCompare(b.fecha));
}

export function listarFeriadosLegalesPeruRango(
  desde: string,
  hasta: string,
  incluirRegionalUcayali = true,
): string[] {
  const anioInicio = Number(desde.slice(0, 4));
  const anioFin = Number(hasta.slice(0, 4));
  const out = new Set<string>();
  for (let anio = anioInicio; anio <= anioFin; anio++) {
    for (const f of obtenerFeriadosLegalesPeruAnio(anio, incluirRegionalUcayali)) {
      if (f.fecha >= desde && f.fecha <= hasta) {
        out.add(f.fecha);
      }
    }
  }
  return [...out].sort();
}
