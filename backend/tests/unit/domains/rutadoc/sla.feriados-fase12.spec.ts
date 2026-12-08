import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import {
  CalendarioLaboralPostgresRutaDoc,
  CalendarioLaboralRutaDoc,
} from '../../../../src/domains/rutadoc/sla.calendario.js';
import {
  calcularSla,
  RepositorioSlaRutaDoc,
  ServicioSlaRutaDoc,
} from '../../../../src/domains/rutadoc/sla.service.js';
import { calcularHorarioCorte } from '../../../../src/domains/tramicore/horarioCorte.util.js';
import { obtenerFeriadosLegalesPeruAnio } from '../../../../src/domains/rutadoc/feriadosPeru.util.js';

describe('Fase 1.2 — Plazos TUPA, feriados nacionales Perú, horario de corte y suspensiones', () => {
  it('calcula p4-fila-06 (15 días hábiles desde 2026-12-04) venciendo 2026-12-30 y excluyendo 08/12, 09/12 y Navidad 25/12', async () => {
    const calendario = new CalendarioLaboralRutaDoc();
    const meta = await calendario.obtenerMetadatosCalendario('2026-12-04', '2027-01-15');

    expect(meta.estadoCalendario).toBe('PROVISIONAL_BASE_LEGAL_PERU');
    expect(meta.diasNoLaborables).toContain('2026-12-08');
    expect(meta.diasNoLaborables).toContain('2026-12-09');
    expect(meta.diasNoLaborables).toContain('2026-12-25');

    const resultado = calcularSla({
      fechaInicio: '2026-12-04',
      fechaActual: '2026-12-04',
      diasHabilesLimite: 15,
      diasNoLaborables: new Set(meta.diasNoLaborables),
      estadoCalendario: meta.estadoCalendario,
      notaCalendario: meta.notaCalendario,
    });

    expect(resultado.fechaLimite).toBe('2026-12-30');
    expect(resultado.fechaLimite).not.toBe('2026-12-25');
    expect(resultado.feriadosExcluidos).toEqual(['2026-12-08', '2026-12-09', '2026-12-25']);
    expect(resultado.diasHabilesTranscurridos).toBe(0);
    expect(resultado.estado).toBe('VERDE');
  });

  it('proyecta presentación fuera de horario (03/12/2026 18:30 Lima) al 04/12/2026 08:00 Lima sin desplazamiento UTC', () => {
    const envioNocheLima = new Date('2026-12-03T18:30:00-05:00');
    const feriados = obtenerFeriadosLegalesPeruAnio(2026, true).map((f) => f.fecha);
    const horario = calcularHorarioCorte(envioNocheLima, feriados);

    expect(horario.despuesDelCorte).toBe(true);
    expect(horario.requiereProyeccion).toBe(true);
    expect(horario.fechaLegal).toBe('2026-12-04');
    expect(horario.radicacionLegal.toISOString()).toBe('2026-12-04T13:00:00.000Z');

    // Presentado durante Navidad 25/12/2026 -> proyecta al lunes 28/12/2026
    const envioNavidad = new Date('2026-12-25T10:00:00-05:00');
    const horarioNavidad = calcularHorarioCorte(envioNavidad, feriados);
    expect(horarioNavidad.diaNoHabil).toBe(true);
    expect(horarioNavidad.fechaLegal).toBe('2026-12-28');
  });

  it('fusiona sigd_org.calendario_laboral con base legal nacional y detecta estado oficial vs provisional', async () => {
    const poolProvisional = {
      query: vi.fn().mockResolvedValue({
        rows: [
          { fecha: '2026-06-24', es_laborable: false, es_feriado: true, tipo_feriado: 'REGIONAL_UCAYALI' },
          { fecha: '2026-10-13', es_laborable: false, es_feriado: true, tipo_feriado: 'REGIONAL_UCAYALI' },
        ],
      }),
    } as unknown as Pool;

    const calProv = new CalendarioLaboralPostgresRutaDoc(poolProvisional);
    const metaProv = await calProv.obtenerMetadatosCalendario('2026-12-01', '2026-12-31');
    expect(metaProv.estadoCalendario).toBe('PROVISIONAL_BASE_LEGAL_PERU');
    expect(metaProv.diasNoLaborables).toEqual(['2026-12-08', '2026-12-09', '2026-12-25']);

    // Si institución habilita laborable excepcional el 2026-12-09 y registra NACIONAL oficial
    const poolOficial = {
      query: vi.fn().mockResolvedValue({
        rows: [
          { fecha: '2026-12-08', es_laborable: false, es_feriado: true, tipo_feriado: 'NACIONAL' },
          { fecha: '2026-12-09', es_laborable: true, es_feriado: false, tipo_feriado: 'NACIONAL' },
        ],
      }),
    } as unknown as Pool;

    const calOficial = new CalendarioLaboralPostgresRutaDoc(poolOficial);
    const metaOficial = await calOficial.obtenerMetadatosCalendario('2026-12-01', '2026-12-31');
    expect(metaOficial.estadoCalendario).toBe('OFICIAL_INSTITUCIONAL');
    expect(metaOficial.diasNoLaborables).toContain('2026-12-08');
    expect(metaOficial.diasNoLaborables).not.toContain('2026-12-09');
  });

  it('descuenta días hábiles suspendidos por OBSERVACION -> CORRECCION y dispara alertas VERDE/AMARILLO/ROJO', async () => {
    const calendario = new CalendarioLaboralRutaDoc();
    const feriados = new Set(await calendario.obtenerDiasNoLaborables('2026-12-04', '2027-01-15'));

    // Suspensión del 10/12 (jue) al 14/12 (lun) = 3 días hábiles (10, 11, 14) -> extiende límite de 30/12 a 05/01 (01/01 es Año Nuevo!)
    const conSuspension = calcularSla({
      fechaInicio: '2026-12-04',
      fechaActual: '2026-12-18',
      diasHabilesLimite: 15,
      diasNoLaborables: feriados,
      suspensiones: [{ desde: '2026-12-10', hasta: '2026-12-14' }],
    });

    expect(conSuspension.diasHabilesSuspendidos).toBe(3);
    expect(conSuspension.suspendidoActualmente).toBe(false);
    // Días hábiles contados hasta 18/12: 07(1), 15(2), 16(3), 17(4), 18(5) = 5
    expect(conSuspension.diasHabilesTranscurridos).toBe(5);
    // 15 días sin 08,09,10,11,14,25,01/01 -> vence 2027-01-05
    expect(conSuspension.fechaLimite).toBe('2027-01-05');

    // Alerta AMARILLO >= 80% (12 de 15 días) y ROJO > 15 días
    const amarillo = calcularSla({
      fechaInicio: '2026-12-04',
      fechaActual: '2026-12-24',
      diasHabilesLimite: 15,
      diasNoLaborables: feriados,
    });
    expect(amarillo.diasHabilesTranscurridos).toBe(12);
    expect(amarillo.porcentaje).toBe(80);
    expect(amarillo.estado).toBe('AMARILLO');

    const rojo = calcularSla({
      fechaInicio: '2026-12-04',
      fechaActual: '2026-12-31',
      diasHabilesLimite: 15,
      diasNoLaborables: feriados,
    });
    expect(rojo.diasHabilesTranscurridos).toBe(16);
    expect(rojo.estado).toBe('ROJO');
  });

  it('ServicioSlaRutaDoc integra RepositorioSlaRutaDoc y CalendarioLaboralPostgresRutaDoc sin corrimiento UTC', async () => {
    const pool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_tra.expediente')) {
          return { rows: [{ fecha_inicio: '2026-12-04', plazo_dias: 15, estado_actual: 'EN_REVISION' }] };
        }
        if (sql.includes('FROM sigd_rut.movimiento_tramite')) {
          return { rows: [] };
        }
        if (sql.includes('FROM sigd_org.calendario_laboral')) {
          return { rows: [] };
        }
        return { rows: [] };
      }),
    } as unknown as Pool;

    const servicio = new ServicioSlaRutaDoc(
      new RepositorioSlaRutaDoc(pool),
      new CalendarioLaboralPostgresRutaDoc(pool),
      () => '2026-12-04',
    );
    const res = await servicio.obtener('fb4f6f72-b80f-4fc1-b970-ce3a51024975');
    expect(res.fechaInicio).toBe('2026-12-04');
    expect(res.fechaLimite).toBe('2026-12-30');
    expect(res.estadoCalendario).toBe('PROVISIONAL_BASE_LEGAL_PERU');
  });
});
