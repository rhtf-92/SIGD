import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool, type PoolClient } from 'pg';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MIGRACION_54_PATH = path.resolve(__dirname, '../../../../migraciones/54_sigd_normalizacion_controlada_areas.sql');
const MIGRACION_55_PATH = path.resolve(__dirname, '../../../../migraciones/55_sigd_catalogo_programas_estudio.sql');
const ROLLBACK_55_PATH = path.resolve(__dirname, '../../../../migraciones/rollbacks/55_sigd_catalogo_programas_estudio_rollback.sql');

function stripTransaction(sql: string): string {
  return sql
    .replace(/^\s*BEGIN\s*;/im, '-- BEGIN;')
    .replace(/^\s*COMMIT\s*;/im, '-- COMMIT;');
}

function loadEnvIfMissing() {
  if (process.env.DATABASE_URL) return;
  const envPath = path.resolve(process.cwd(), '.env');
  const backendEnvPath = path.resolve(process.cwd(), 'backend/.env');
  const targetPath = fs.existsSync(backendEnvPath) ? backendEnvPath : envPath;
  if (fs.existsSync(targetPath)) {
    const content = fs.readFileSync(targetPath, 'utf8');
    for (const line of content.split(/\r?\n/)) {
      const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (m && !process.env[m[1]]) {
        process.env[m[1]] = m[2].trim();
      }
    }
  }
}

describe('Migración 55 — Catálogo Oficial de Programas de Estudio (OrganiCore)', () => {
  let basePool: Pool;
  let client: PoolClient;

  beforeAll(async () => {
    loadEnvIfMissing();
    const databaseUrl =
      process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/sigd_prueba';
    basePool = new Pool({ connectionString: databaseUrl });
    client = await basePool.connect();

    // Transacción aislada estricta para no modificar la base de datos operativa
    await client.query('BEGIN');

    // Preparamos el entorno aplicando la Migración 54 (coordinaciones) dentro de la TX
    const sql54 = fs.readFileSync(MIGRACION_54_PATH, 'utf8');
    await client.query(stripTransaction(sql54));
  });

  afterAll(async () => {
    try {
      if (client) {
        // Garantía absoluta: ROLLBACK final en la base de datos
        await client.query('ROLLBACK').catch(() => undefined);
        client.release();
      }
    } finally {
      await basePool?.end().catch(() => undefined);
    }
  });

  it('1. Estado Previo: La tabla sigd_org.programa_estudio no existe antes de la migración', async () => {
    const { rows } = await client.query(`
      SELECT to_regclass('sigd_org.programa_estudio') AS tabla_existe
    `);
    expect(rows[0].tabla_existe).toBeNull();
  });

  it('2. Aplicación de Migración 55: Ejecuta el script SQL sin errores de sintaxis', async () => {
    expect(fs.existsSync(MIGRACION_55_PATH)).toBe(true);
    const sqlMigracion = fs.readFileSync(MIGRACION_55_PATH, 'utf8');

    await expect(client.query(stripTransaction(sqlMigracion))).resolves.not.toThrow();

    const { rows } = await client.query(`
      SELECT to_regclass('sigd_org.programa_estudio') AS tabla_existe
    `);
    expect(rows[0].tabla_existe).not.toBeNull();
  });

  it('3. Existencia de exactamente 11 programas oficiales vigentes', async () => {
    const { rows } = await client.query(`
      SELECT programa_id, codigo, nombre_oficial, nombre_corto, nivel_formacion,
             duracion_periodos, codigo_modular, estado
      FROM sigd_org.programa_estudio
      ORDER BY codigo ASC
    `);

    expect(rows.length).toBe(11);

    const codigosEsperados = [
      'ADE', 'AOT', 'ASAD', 'CCIV', 'CONT', 'DSI',
      'EIND', 'ENF', 'MAUT', 'MFOR', 'PAGR'
    ].sort();

    const codigosObtenidos = rows.map((r) => r.codigo).sort();
    expect(codigosObtenidos).toEqual(codigosEsperados);

    for (const prog of rows) {
      expect(prog.estado).toBe('VIGENTE');
      expect(prog.nivel_formacion).toBe('PROFESIONAL_TECNICO');
      expect(prog.duracion_periodos).toBe(6);
      expect(prog.codigo_modular).toBeNull(); // No inventar códigos modulares
    }
  });

  it('4. Nombres oficiales vigentes corresponden fielmente a la oferta del IESTP Suiza', async () => {
    const { rows } = await client.query<{ codigo: string; nombre_oficial: string }>(`
      SELECT codigo, nombre_oficial FROM sigd_org.programa_estudio ORDER BY codigo
    `);

    const mapa = new Map(rows.map((r) => [r.codigo, r.nombre_oficial]));

    expect(mapa.get('ADE')).toBe('Administración de Empresas');
    expect(mapa.get('AOT')).toBe('Administración de Operaciones Turísticas');
    expect(mapa.get('ASAD')).toBe('Asistencia Administrativa');
    expect(mapa.get('CONT')).toBe('Contabilidad');
    expect(mapa.get('CCIV')).toBe('Construcción Civil');
    expect(mapa.get('DSI')).toBe('Desarrollo de Sistemas de Información');
    expect(mapa.get('EIND')).toBe('Electricidad Industrial');
    expect(mapa.get('ENF')).toBe('Enfermería Técnica');
    expect(mapa.get('MFOR')).toBe('Manejo Forestal');
    expect(mapa.get('MAUT')).toBe('Mecatrónica Automotriz');
    expect(mapa.get('PAGR')).toBe('Producción Agropecuaria');
  });

  it('5. Compatibilidad de denominaciones históricas para búsqueda de expedientes y certificados antiguos', async () => {
    // 5.1 "Computación e Informática" debe resolver a DSI
    const resDsi = await client.query(`
      SELECT codigo, nombre_oficial FROM sigd_org.programa_estudio
      WHERE denominaciones_historicas @> '["Computación e Informática"]'::jsonb
    `);
    expect(resDsi.rows.length).toBe(1);
    expect(resDsi.rows[0].codigo).toBe('DSI');
    expect(resDsi.rows[0].nombre_oficial).toBe('Desarrollo de Sistemas de Información');

    // 5.2 "Mecánica Automotriz" debe resolver a MAUT
    const resMaut = await client.query(`
      SELECT codigo, nombre_oficial FROM sigd_org.programa_estudio
      WHERE denominaciones_historicas @> '["Mecánica Automotriz"]'::jsonb
    `);
    expect(resMaut.rows.length).toBe(1);
    expect(resMaut.rows[0].codigo).toBe('MAUT');
    expect(resMaut.rows[0].nombre_oficial).toBe('Mecatrónica Automotriz');

    // 5.3 "Secretariado Ejecutivo" debe resolver a ASAD
    const resAsad = await client.query(`
      SELECT codigo, nombre_oficial FROM sigd_org.programa_estudio
      WHERE denominaciones_historicas @> '["Secretariado Ejecutivo"]'::jsonb
    `);
    expect(resAsad.rows.length).toBe(1);
    expect(resAsad.rows[0].codigo).toBe('ASAD');

    // 5.4 "Guía Oficial de Turismo" debe resolver a AOT
    const resAot = await client.query(`
      SELECT codigo, nombre_oficial FROM sigd_org.programa_estudio
      WHERE denominaciones_historicas @> '["Guía Oficial de Turismo"]'::jsonb
    `);
    expect(resAot.rows.length).toBe(1);
    expect(resAot.rows[0].codigo).toBe('AOT');

    // 5.5 "Administración de Recursos Forestales" debe resolver a MFOR
    const resMfor = await client.query(`
      SELECT codigo, nombre_oficial FROM sigd_org.programa_estudio
      WHERE denominaciones_historicas @> '["Administración de Recursos Forestales"]'::jsonb
    `);
    expect(resMfor.rows.length).toBe(1);
    expect(resMfor.rows[0].codigo).toBe('MFOR');

    // 5.6 Los 6 programas restantes sin cambio curricular oficial deben conservar array vacío
    const { rows: sinAlias } = await client.query<{ codigo: string; denominaciones_historicas: any }>(`
      SELECT codigo, denominaciones_historicas
      FROM sigd_org.programa_estudio
      WHERE codigo IN ('ADE', 'CONT', 'CCIV', 'EIND', 'ENF', 'PAGR')
      ORDER BY codigo ASC
    `);
    expect(sinAlias.length).toBe(6);
    for (const r of sinAlias) {
      expect(r.denominaciones_historicas).toEqual([]);
    }
  });

  it('6. Integridad Referencial: Cada programa está correctamente enlazado a su coordinación en sigd_org.area', async () => {
    const { rows } = await client.query(`
      SELECT pe.codigo AS programa_codigo, pe.nombre_oficial,
             a.codigo AS area_codigo, a.nombre AS area_nombre, a.nivel
      FROM sigd_org.programa_estudio pe
      JOIN sigd_org.area a ON a.area_id = pe.area_coordinacion_id
      ORDER BY pe.codigo
    `);

    // Todos los 11 programas deben tener su coordinación enlazada
    expect(rows.length).toBe(11);

    for (const r of rows) {
      expect(r.area_codigo).toBe(`COORD_${r.programa_codigo}`);
      expect(r.nivel).toBe(3); // Nivel 3 bajo SDA
    }
  });

  it('7. Idempotencia: La re-ejecución del script SQL no duplica programas ni genera inconsistencias', async () => {
    const sqlMigracion = fs.readFileSync(MIGRACION_55_PATH, 'utf8');

    // Re-ejecución
    await expect(client.query(stripTransaction(sqlMigracion))).resolves.not.toThrow();

    const { rows } = await client.query(`
      SELECT count(*) AS total FROM sigd_org.programa_estudio
    `);
    expect(Number(rows[0].total)).toBe(11);
  });

  it('8. Reversión Segura (Rollback): Ejecuta 55_..._rollback.sql y elimina la tabla sin efectos residuales', async () => {
    expect(fs.existsSync(ROLLBACK_55_PATH)).toBe(true);
    const sqlRollback = fs.readFileSync(ROLLBACK_55_PATH, 'utf8');

    await expect(client.query(stripTransaction(sqlRollback))).resolves.not.toThrow();

    const { rows } = await client.query(`
      SELECT to_regclass('sigd_org.programa_estudio') AS tabla_existe
    `);
    expect(rows[0].tabla_existe).toBeNull();
  });

  it('9. Defensa contra pérdida de datos: El rollback se bloquea si existen tablas o FK dependientes', async () => {
    const sqlMigracion = fs.readFileSync(MIGRACION_55_PATH, 'utf8');
    const sqlRollback = fs.readFileSync(ROLLBACK_55_PATH, 'utf8');

    // 9.1 Reaplicar la migración 55 dentro de la transacción
    await client.query(stripTransaction(sqlMigracion));

    // 9.2 Simular una tabla dependiente con clave foránea activa hacia sigd_org.programa_estudio
    await client.query(`
      CREATE TABLE sigd_org.tmp_dependencia_test (
        id SERIAL PRIMARY KEY,
        programa_id UUID NOT NULL REFERENCES sigd_org.programa_estudio(programa_id)
      );
    `);

    // 9.3 El rollback DEBE abortar con excepción ROLLBACK_55_BLOQUEADO (sin usar CASCADE)
    await client.query('SAVEPOINT sp_bloqueo_test');
    try {
      await client.query(stripTransaction(sqlRollback));
      expect.unreachable('El rollback debió fallar por dependencias foráneas activas');
    } catch (err: any) {
      expect(err.message).toMatch(/ROLLBACK_55_BLOQUEADO/);
    } finally {
      // Restaurar el savepoint para limpiar el estado abortado de PostgreSQL dentro de la TX
      await client.query('ROLLBACK TO SAVEPOINT sp_bloqueo_test');
    }

    // 9.4 Verificar que la tabla sigd_org.programa_estudio sigue intacta
    const { rows: rowsDespuesBloqueo } = await client.query(`
      SELECT count(*) AS total FROM sigd_org.programa_estudio
    `);
    expect(Number(rowsDespuesBloqueo[0].total)).toBe(11);

    // 9.5 Eliminar la tabla dependiente
    await client.query(`DROP TABLE sigd_org.tmp_dependencia_test`);

    // 9.6 Ahora el rollback debe proceder limpiamente con RESTRICT
    await expect(client.query(stripTransaction(sqlRollback))).resolves.not.toThrow();

    const { rows: rowsFinal } = await client.query(`
      SELECT to_regclass('sigd_org.programa_estudio') AS tabla_existe
    `);
    expect(rowsFinal[0].tabla_existe).toBeNull();
  });
});
