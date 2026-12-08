import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool, type PoolClient } from 'pg';
import { OrganigramaService } from '../../../../src/domains/organicore/organigrama.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DIR_UUID = 'a0000000-0000-0000-0000-000000000002';
const SDA_UUID = 'a0000000-0000-0000-0000-000000000001';

const MIGRACION_54_PATH = path.resolve(__dirname, '../../../../migraciones/54_sigd_normalizacion_controlada_areas.sql');
const ROLLBACK_54_PATH = path.resolve(__dirname, '../../../../migraciones/rollbacks/54_sigd_normalizacion_controlada_areas_rollback.sql');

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

describe('Migración 54 — Normalización Controlada de Áreas Institucionales (OrganiCore)', () => {
  let basePool: Pool;
  let client: PoolClient;
  let organigramaService: OrganigramaService;

  beforeAll(async () => {
    loadEnvIfMissing();
    const databaseUrl =
      process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/sigd_prueba';
    basePool = new Pool({ connectionString: databaseUrl });
    client = await basePool.connect();

    // Iniciamos una transacción aislada para que ninguna modificación toque la base operativa
    await client.query('BEGIN');

    // Adaptador para el servicio que opera con pool / client
    const clientPoolMock = {
      query: (sql: string, params?: unknown[]) => client.query(sql, params),
    } as unknown as Pool;

    organigramaService = new OrganigramaService(clientPoolMock);
  });

  afterAll(async () => {
    try {
      if (client) {
        // Garantía absoluta: ROLLBACK final sin persistencia en la base operativa
        await client.query('ROLLBACK').catch(() => undefined);
        client.release();
      }
    } finally {
      await basePool?.end().catch(() => undefined);
    }
  });

  it('1. Estado Previo: Existen exactamente las unidades DIR y SDA con nivel 1', async () => {
    const { rows } = await client.query(`
      SELECT area_id, codigo, nombre, area_padre_id, path::text, nivel, vigente
      FROM sigd_org.area
      ORDER BY codigo
    `);

    expect(rows.length).toBe(2);

    const dir = rows.find((r) => r.codigo === 'DIR');
    const sda = rows.find((r) => r.codigo === 'SDA');

    expect(dir).toBeDefined();
    expect(dir.area_id).toBe(DIR_UUID);
    expect(dir.area_padre_id).toBeNull();
    expect(dir.nivel).toBe(1);
    expect(dir.path).toBe('a.DIR');

    expect(sda).toBeDefined();
    expect(sda.area_id).toBe(SDA_UUID);
    expect(sda.area_padre_id).toBeNull();
    expect(sda.nivel).toBe(1);
    expect(sda.path).toBe('a.SDA');
  });

  it('2. Aplicación de Migración 54: Ejecuta el script SQL sin errores de sintaxis ni bloqueos', async () => {
    expect(fs.existsSync(MIGRACION_54_PATH)).toBe(true);
    const sqlMigracion = fs.readFileSync(MIGRACION_54_PATH, 'utf8');

    // Ejecutamos el script de migración dentro de la transacción aislada
    await expect(client.query(stripTransaction(sqlMigracion))).resolves.not.toThrow();
  });

  it('3. Jerarquía Resultante: Cuenta exactamente 17 unidades orgánicas con estructura padre-hijo coherente', async () => {
    const { rows } = await client.query(`
      SELECT area_id, codigo, nombre, area_padre_id, path::text, nivel, tipo_unidad, vigente
      FROM sigd_org.area
      ORDER BY nivel ASC, codigo ASC
    `);

    expect(rows.length).toBe(17);

    // Nivel 1: Dirección General (Raíz única)
    const nivel1 = rows.filter((r) => r.nivel === 1);
    expect(nivel1.length).toBe(1);
    expect(nivel1[0].codigo).toBe('DIR');
    expect(nivel1[0].area_padre_id).toBeNull();
    expect(nivel1[0].path).toBe('a.DIR');

    // Nivel 2: Hijos directos de DIR (SDA, MP, TES)
    const nivel2 = rows.filter((r) => r.nivel === 2);
    expect(nivel2.length).toBe(3);
    const codigosNivel2 = nivel2.map((r) => r.codigo).sort();
    expect(codigosNivel2).toEqual(['MP', 'SDA', 'TES']);
    for (const u of nivel2) {
      expect(u.area_padre_id).toBe(DIR_UUID);
      expect(u.path).toBe(`a.DIR.a.${u.codigo}`);
    }

    // Nivel 3: Unidades adscritas a SDA (SEC_ACAD, CI y 11 Coordinaciones)
    const nivel3 = rows.filter((r) => r.nivel === 3);
    expect(nivel3.length).toBe(13);

    const codigosEsperadosNivel3 = [
      'CI',
      'COORD_ADE',
      'COORD_AOT',
      'COORD_ASAD',
      'COORD_CCIV',
      'COORD_CONT',
      'COORD_DSI',
      'COORD_EIND',
      'COORD_ENF',
      'COORD_MAUT',
      'COORD_MFOR',
      'COORD_PAGR',
      'SEC_ACAD',
    ].sort();

    const codigosObtenidosNivel3 = nivel3.map((r) => r.codigo).sort();
    expect(codigosObtenidosNivel3).toEqual(codigosEsperadosNivel3);

    for (const u of nivel3) {
      expect(u.area_padre_id).toBe(SDA_UUID);
      expect(u.path).toBe(`a.DIR.a.SDA.a.${u.codigo}`);
      expect(u.vigente).toBe(true);
    }
  });

  it('4. Consultas ltree: Validar operadores jerárquicos y ausencia de ciclos o rutas huérfanas', async () => {
    // 4.1 Todos los descendientes de DIR (árbol completo)
    const resDescendientesDir = await client.query(`
      SELECT codigo FROM sigd_org.area
      WHERE path <@ 'a.DIR'::ltree
      ORDER BY codigo
    `);
    expect(resDescendientesDir.rows.length).toBe(17);

    // 4.2 Todos los descendientes de SDA (SDA + sus 13 hijos)
    const resDescendientesSda = await client.query(`
      SELECT codigo FROM sigd_org.area
      WHERE path <@ 'a.DIR.a.SDA'::ltree
      ORDER BY codigo
    `);
    expect(resDescendientesSda.rows.length).toBe(14);
    const codigosSda = resDescendientesSda.rows.map((r: { codigo: string }) => r.codigo);
    expect(codigosSda).toContain('SDA');
    expect(codigosSda).toContain('CI');
    expect(codigosSda).toContain('SEC_ACAD');
    expect(codigosSda).toContain('COORD_DSI');

    // 4.3 Independencia: MP y TES no son descendientes de SDA
    expect(codigosSda).not.toContain('MP');
    expect(codigosSda).not.toContain('TES');

    // 4.4 Ausencia de ciclos (subárboles autorreferenciados)
    const resCiclos = await client.query(`
      SELECT area_id, codigo FROM sigd_org.area
      WHERE area_id = area_padre_id
    `);
    expect(resCiclos.rows.length).toBe(0);
  });

  it('5. Compatibilidad con OrganigramaService: Construye el árbol recursivo con 1 raíz y subramas', async () => {
    const organigrama = await organigramaService.obtenerOrganigrama();

    // Debe haber exactamente 1 raíz: Dirección General
    expect(organigrama.length).toBe(1);
    const raiz = organigrama[0];
    expect(raiz.sigla).toBe('DIR');
    expect(raiz.id).toBe(DIR_UUID);

    // Hijos directos de DIR: SDA, MP, TES
    expect(raiz.children.length).toBe(3);
    const siglasHijosDir = raiz.children.map((c) => c.sigla).sort();
    expect(siglasHijosDir).toEqual(['MP', 'SDA', 'TES']);

    // Hijos de SDA: 13 unidades (SEC_ACAD, CI, 11 coordinaciones)
    const nodoSda = raiz.children.find((c) => c.sigla === 'SDA')!;
    expect(nodoSda).toBeDefined();
    expect(nodoSda.children.length).toBe(13);

    const siglasHijosSda = nodoSda.children.map((c) => c.sigla).sort();
    expect(siglasHijosSda).toContain('CI');
    expect(siglasHijosSda).toContain('SEC_ACAD');
    expect(siglasHijosSda).toContain('COORD_DSI');
    expect(siglasHijosSda).toContain('COORD_ENF');
    expect(siglasHijosSda).toContain('COORD_CONT');

    // MP y TES son hojas (no tienen hijos en esta fase)
    const nodoMp = raiz.children.find((c) => c.sigla === 'MP')!;
    const nodoTes = raiz.children.find((c) => c.sigla === 'TES')!;
    expect(nodoMp.children.length).toBe(0);
    expect(nodoTes.children.length).toBe(0);
  });

  it('6. Integridad de Claves Foráneas: UUIDs históricos y tablas dependientes conservan sus relaciones', async () => {
    // Comprobar que los procedimientos TUPA siguen referenciando a DIR y SDA válidamente
    const tupaCheck = await client.query(`
      SELECT count(*) as total_proc,
             count(CASE WHEN unidad_receptora_id = $1::uuid THEN 1 END) as proc_dir,
             count(CASE WHEN unidad_responsable_id = $2::uuid THEN 1 END) as proc_sda
      FROM sigd_doc.tupa_procedimiento
    `, [DIR_UUID, SDA_UUID]);

    expect(Number(tupaCheck.rows[0].total_proc)).toBe(72);
    expect(Number(tupaCheck.rows[0].proc_dir)).toBe(72);
    expect(Number(tupaCheck.rows[0].proc_sda)).toBe(44);

    // Comprobar que las habilitaciones institucionales existentes siguen resolviendo
    const habCheck = await client.query(`
      SELECT count(*) as total_hab,
             count(a.area_id) as hab_con_area_valida
      FROM sigd_org.habilitacion_institucional h
      JOIN sigd_org.area a ON a.area_id = h.area_id
      WHERE h.area_id IS NOT NULL
    `);
    expect(Number(habCheck.rows[0].total_hab)).toBeGreaterThan(0);
    expect(Number(habCheck.rows[0].hab_con_area_valida)).toBe(Number(habCheck.rows[0].total_hab));
  });

  it('7. Reversión Segura (Rollback): Ejecuta 54_..._rollback.sql y restaura el estado previo', async () => {
    expect(fs.existsSync(ROLLBACK_54_PATH)).toBe(true);
    const sqlRollback = fs.readFileSync(ROLLBACK_54_PATH, 'utf8');

    // Ejecutamos el script de rollback dentro de la transacción
    await expect(client.query(stripTransaction(sqlRollback))).resolves.not.toThrow();

    // Verificamos que se hayan eliminado las 15 unidades añadidas
    const { rows } = await client.query(`
      SELECT area_id, codigo, nombre, area_padre_id, path::text, nivel, vigente
      FROM sigd_org.area
      ORDER BY codigo
    `);

    expect(rows.length).toBe(2);

    const dir = rows.find((r) => r.codigo === 'DIR');
    const sda = rows.find((r) => r.codigo === 'SDA');

    expect(dir).toBeDefined();
    expect(dir.area_id).toBe(DIR_UUID);
    expect(dir.area_padre_id).toBeNull();
    expect(dir.nivel).toBe(1);
    expect(dir.path).toBe('a.DIR');

    expect(sda).toBeDefined();
    expect(sda.area_id).toBe(SDA_UUID);
    expect(sda.area_padre_id).toBeNull();
    expect(sda.nivel).toBe(1);
    expect(sda.path).toBe('a.SDA');
  });
});
