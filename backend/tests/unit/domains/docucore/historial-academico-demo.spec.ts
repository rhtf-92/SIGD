import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  asegurarHistorialAcademicoDemoSiCorresponde,
  construirHistorialAcademicoDemo,
  esEntornoDemoHistorialHabilitado,
} from '../../../../src/domains/docucore/historialAcademicoDemo.service.js';

describe('Generador DEMO en SIGD-RENATO (protección de producción + 11 carreras)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('1. Bloquea estrictamente entornos oficiales/producción y habilita solo sandbox DEMO declarado', async () => {
    const dbRenato = { query: vi.fn(async () => ({ rows: [{ db: 'sigd_renato' }] })) } as unknown as PoolClient;
    const dbOficial = { query: vi.fn(async () => ({ rows: [{ db: 'sigd_iestp_oficial' }] })) } as unknown as PoolClient;

    // Producción oficial sin banderas DEMO -> BLOQUEADO
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SIGD_ENTORNO_OFICIAL', 'true');
    vi.stubEnv('SEED_DEMO_ON_BOOT', 'true');
    expect(await esEntornoDemoHistorialHabilitado(dbRenato)).toBe(false);

    // Producción con base oficial aunque tenga flags -> BLOQUEADO
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SIGD_ENTORNO_OFICIAL', 'false');
    vi.stubEnv('SEED_DEMO_ON_BOOT', 'true');
    expect(await esEntornoDemoHistorialHabilitado(dbOficial)).toBe(false);

    // Sandbox Render autorizado (sigd_renato + SIGD_ENTORNO_OFICIAL=false + SEED_DEMO_ON_BOOT=true) -> HABILITADO
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SIGD_ENTORNO_OFICIAL', 'false');
    vi.stubEnv('SEED_DEMO_ON_BOOT', 'true');
    expect(await esEntornoDemoHistorialHabilitado(dbRenato)).toBe(true);
  });

  it('2. Genera 6 semestres coherentes con 36 unidades didácticas adaptadas para las 11 carreras', () => {
    const codigos = ['AOT', 'ASAD', 'CCIV', 'CONT', 'DSI', 'EIND', 'ENF', 'GAD', 'MAUT', 'MFOR', 'PAGR'];
    for (let i = 0; i < codigos.length; i += 1) {
      const hist = construirHistorialAcademicoDemo({
        personaId: randomUUID(),
        dni: String(72000001 + i),
        apellidosNombres: `Solicitante Demo ${codigos[i]}`,
        programaId: randomUUID(),
        programaCodigo: codigos[i],
        programaNombre: `Programa ${codigos[i]}`,
      });
      expect(hist.semestresAprobados).toHaveLength(6);
      expect(hist.creditosTotales).toBe(130);
      expect(hist.horasAcademicasTotales).toBe(2880);
      expect(hist.esSinteticoDemo).toBe(true);
      expect(hist.estadoAcademico).toBe('CULMINADO_APROBADO');
    }
  });

  it('3. Conserva antecedentes reales y evita duplicados DEMO en la misma carrera', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SIGD_ENTORNO_OFICIAL', 'false');
    vi.stubEnv('SEED_DEMO_ON_BOOT', 'true');
    const progId = randomUUID();
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('current_database()')) return { rows: [{ db: 'sigd_renato' }] };
      if (sql.includes('FROM sigd_doc.registro_estudios_superiores')) {
        return { rows: [{ es_sintetico_demo: false, estado_academico: 'INCOMPLETO', programa_id: progId, programa_estudios: 'Enfermería Técnica' }] };
      }
      throw new Error('No debió insertar sobre historial real');
    });
    const gen = await asegurarHistorialAcademicoDemoSiCorresponde({ query } as unknown as PoolClient, {
      solicitanteId: randomUUID(),
      solicitanteNombre: 'Titular Real',
      solicitanteDocumento: '74112233',
      documentosSolicitante: ['74112233'],
      matriculasSolicitante: [],
      programaSolicitado: { programaId: progId, codigo: 'ENF', nombre: 'Enfermería Técnica' },
      vinculosAcademicos: [],
    });
    expect(gen).toBe(false);
  });
});
