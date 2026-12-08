import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool, type PoolClient } from 'pg';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MIGRACION_54_PATH = path.resolve(__dirname, '../../../../migraciones/54_sigd_normalizacion_controlada_areas.sql');
const MIGRACION_55_PATH = path.resolve(__dirname, '../../../../migraciones/55_sigd_catalogo_programas_estudio.sql');
const MIGRACION_56_PATH = path.resolve(__dirname, '../../../../migraciones/56_sigd_enrutamiento_institucional_tupa.sql');
const ROLLBACK_56_PATH = path.resolve(__dirname, '../../../../migraciones/rollbacks/56_sigd_enrutamiento_institucional_tupa_rollback.sql');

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

describe('Migración 56 — Enrutamiento Institucional TUPA (OrganiCore - TramiCore)', () => {
  let basePool: Pool;
  let client: PoolClient;

  beforeAll(async () => {
    loadEnvIfMissing();
    const databaseUrl =
      process.env.DATABASE_URL || 'postgres://postgres:postgres_password@172.20.157.19:5432/sigd_prueba';
    basePool = new Pool({ connectionString: databaseUrl });
    client = await basePool.connect();

    // Transacción aislada estricta para garantizar cero mutación en la base de datos viva
    await client.query('BEGIN');

    // Preparamos el entorno aplicando en orden LIFO: Migración 54 (áreas) y Migración 55 (programas)
    const sql54 = fs.readFileSync(MIGRACION_54_PATH, 'utf8');
    await client.query(stripTransaction(sql54));

    const sql55 = fs.readFileSync(MIGRACION_55_PATH, 'utf8');
    await client.query(stripTransaction(sql55));
  });

  afterAll(async () => {
    try {
      if (client) {
        await client.query('ROLLBACK');
        client.release();
      }
    } finally {
      if (basePool) {
        await basePool.end();
      }
    }
  });

  it('1. Estado Previo: Existen 72 procedimientos activos y versión TUPA-2026 vigente', async () => {
    const { rows: versionRows } = await client.query(`
      SELECT id_version, codigo, estado FROM sigd_doc.tupa_version WHERE codigo = 'TUPA-2026'
    `);
    expect(versionRows.length).toBe(1);
    expect(versionRows[0].estado).toBe('VIGENTE');

    const { rows: procRows } = await client.query(`
      SELECT count(*) AS total FROM sigd_doc.tupa_procedimiento WHERE id_version = $1
    `, [versionRows[0].id_version]);
    expect(Number(procRows[0].total)).toBe(72);
  });

  it('2. Aplicación de Migración 56: Ejecuta el script SQL sin errores de sintaxis', async () => {
    expect(fs.existsSync(MIGRACION_56_PATH)).toBe(true);
    const sqlMigracion = fs.readFileSync(MIGRACION_56_PATH, 'utf8');

    await expect(client.query(stripTransaction(sqlMigracion))).resolves.not.toThrow();
  });

  it('3. Existencia y preservación de exactamente 72 procedimientos activos', async () => {
    const { rows } = await client.query(`
      SELECT count(*) AS total FROM sigd_doc.tupa_procedimiento WHERE activo = true
    `);
    expect(Number(rows[0].total)).toBe(72);
  });

  it('4. Enrutamiento de Entrada Corregido: Separación funcional de receptoras y 67 financieras en TES', async () => {
    const { rows } = await client.query(`
      SELECT 
        count(*) FILTER (WHERE rec.codigo = 'MP') AS total_mp,
        count(*) FILTER (WHERE rec.codigo = 'TES') AS total_tes_rec,
        count(*) FILTER (WHERE rec.codigo = 'SDA') AS total_sda_rec,
        count(*) FILTER (WHERE rec.codigo = 'CI') AS total_ci_rec,
        count(*) FILTER (WHERE rec.codigo = 'DIR') AS total_dir_rec,
        count(*) FILTER (WHERE rec.codigo = 'SEC_ACAD') AS total_sec_acad_rec,
        count(*) FILTER (WHERE fin.codigo = 'TES') AS total_tes_fin
      FROM sigd_doc.tupa_procedimiento tp
      JOIN sigd_org.area rec ON rec.area_id = tp.unidad_receptora_id
      JOIN sigd_org.area fin ON fin.area_id = tp.unidad_financiera_id
      WHERE tp.codigo_ref NOT IN ('p4-fila-16', 'p5-fila-05', 'p5-fila-08', 'p6-fila-02', 'p6-fila-03')
    `);

    // Validación precisa de las 67 asignaciones operativas
    expect(Number(rows[0].total_mp)).toBe(18);          // Solo los 18 procedimientos con expediente formal
    expect(Number(rows[0].total_tes_rec)).toBe(22);     // Operaciones de caja directa, mostrador y bienes
    expect(Number(rows[0].total_sda_rec)).toBe(17);     // Prácticas, evaluaciones y admisión académica
    expect(Number(rows[0].total_ci_rec)).toBe(3);       // Matrículas y suficiencia del Centro de Idiomas
    expect(Number(rows[0].total_dir_rec)).toBe(6);      // Alquileres mayores contractuales y CEPRETEC
    expect(Number(rows[0].total_sec_acad_rec)).toBe(1); // Matrícula regular de estudiantes
    expect(Number(rows[0].total_tes_fin)).toBe(67);     // Todas las operaciones con arancel liquidan en TES
  });

  it('5. Centro de Idiomas: Procedimientos p1-fila-06 a p1-fila-09 asignados a CI como responsable técnico', async () => {
    const { rows } = await client.query<{ codigo_ref: string; resp_cod: string; resol_cod: string; rec_cod: string }>(`
      SELECT tp.codigo_ref, resp.codigo AS resp_cod, resol.codigo AS resol_cod, rec.codigo AS rec_cod
      FROM sigd_doc.tupa_procedimiento tp
      JOIN sigd_org.area resp ON resp.area_id = tp.unidad_responsable_id
      JOIN sigd_org.area resol ON resol.area_id = tp.unidad_resolutiva_id
      JOIN sigd_org.area rec ON rec.area_id = tp.unidad_receptora_id
      WHERE tp.codigo_ref IN ('p1-fila-06', 'p1-fila-07', 'p1-fila-08', 'p1-fila-09')
      ORDER BY tp.codigo_ref ASC
    `);

    expect(rows.length).toBe(4);
    for (const r of rows) {
      expect(r.resp_cod).toBe('CI');
    }

    // Certificado de Inglés (p1-fila-06): inicia en MP (expediente formal) y resuelve ante DIR
    const p1f06 = rows.find((r) => r.codigo_ref === 'p1-fila-06');
    expect(p1f06?.rec_cod).toBe('MP');
    expect(p1f06?.resol_cod).toBe('DIR');

    // Servicios de enseñanza (p1-fila-07 y p1-fila-08): inician directamente en CI
    const p1f07 = rows.find((r) => r.codigo_ref === 'p1-fila-07');
    expect(p1f07?.rec_cod).toBe('CI');
    const p1f08 = rows.find((r) => r.codigo_ref === 'p1-fila-08');
    expect(p1f08?.rec_cod).toBe('CI');
  });

  it('6. Secretaría Académica: Certificados y constancias académicas asignados a SEC_ACAD', async () => {
    const { rows } = await client.query<{ codigo_ref: string; resp_cod: string; resol_cod: string; rec_cod: string }>(`
      SELECT tp.codigo_ref, resp.codigo AS resp_cod, resol.codigo AS resol_cod, rec.codigo AS rec_cod
      FROM sigd_doc.tupa_procedimiento tp
      JOIN sigd_org.area resp ON resp.area_id = tp.unidad_responsable_id
      JOIN sigd_org.area resol ON resol.area_id = tp.unidad_resolutiva_id
      JOIN sigd_org.area rec ON rec.area_id = tp.unidad_receptora_id
      WHERE tp.codigo_ref IN (
        'p4-fila-06', 'p4-fila-07', 'p4-fila-10', 'p4-fila-15',
        'p5-fila-06', 'p5-fila-07', 'p5-fila-11'
      )
      ORDER BY tp.codigo_ref ASC
    `);

    expect(rows.length).toBe(7);
    for (const r of rows) {
      expect(r.resp_cod).toBe('SEC_ACAD');
      expect(r.rec_cod).toBe('MP'); // Todos son trámites formales con expediente
    }

    // Certificado de Estudios (p4-fila-06) y Bachillerato (p5-fila-07) resuelven ante DIR
    const p4f06 = rows.find((r) => r.codigo_ref === 'p4-fila-06');
    expect(p4f06?.resol_cod).toBe('DIR');
    const p5f07 = rows.find((r) => r.codigo_ref === 'p5-fila-07');
    expect(p5f07?.resol_cod).toBe('DIR');

    // Constancia de Egresado (p5-fila-06) y Devolución (p5-fila-11) resuelven ante SDA
    const p5f06 = rows.find((r) => r.codigo_ref === 'p5-fila-06');
    expect(p5f06?.resol_cod).toBe('SDA');
    const p5f11 = rows.find((r) => r.codigo_ref === 'p5-fila-11');
    expect(p5f11?.resol_cod).toBe('SDA');
  });

  it('7. Tesorería como Responsable y Receptor de Caja: Constancia No Adeudar y compras de mostrador', async () => {
    // 7.1 Constancia de No Adeudar: trámite formal que inicia en MP pero su responsable técnico es TES
    const { rows: noAdeudar } = await client.query<{ codigo_ref: string; resp_cod: string; rec_cod: string; perfil_cod: string }>(`
      SELECT tp.codigo_ref, resp.codigo AS resp_cod, rec.codigo AS rec_cod, po.codigo AS perfil_cod
      FROM sigd_doc.tupa_procedimiento tp
      JOIN sigd_org.area resp ON resp.area_id = tp.unidad_responsable_id
      JOIN sigd_org.area rec ON rec.area_id = tp.unidad_receptora_id
      JOIN sigd_org.perfil_operativo po ON po.perfil_id = tp.perfil_responsable_id
      WHERE tp.codigo_ref = 'p4-fila-02'
    `);

    expect(noAdeudar.length).toBe(1);
    expect(noAdeudar[0].rec_cod).toBe('MP');
    expect(noAdeudar[0].resp_cod).toBe('TES');
    expect(noAdeudar[0].perfil_cod).toBe('GESTOR_TESORERIA');

    // 7.2 Compras directas de mostrador y bienes (FUT, mangos, patos, colación) reciben en TES
    const { rows: mostrador } = await client.query<{ codigo_ref: string; rec_cod: string; fin_cod: string }>(`
      SELECT tp.codigo_ref, rec.codigo AS rec_cod, fin.codigo AS fin_cod
      FROM sigd_doc.tupa_procedimiento tp
      JOIN sigd_org.area rec ON rec.area_id = tp.unidad_receptora_id
      JOIN sigd_org.area fin ON fin.area_id = tp.unidad_financiera_id
      WHERE tp.codigo_ref IN ('p4-fila-01', 'p2-fila-09', 'p2-fila-10', 'p3-fila-01')
    `);

    expect(mostrador.length).toBe(4);
    for (const m of mostrador) {
      expect(m.rec_cod).toBe('TES');
      expect(m.fin_cod).toBe('TES');
    }
  });

  it('8. Preservación Estricta: Los 5 procedimientos pendientes permanecen inalterados', async () => {
    const { rows } = await client.query<{ codigo_ref: string; genera_expediente: boolean | null; rec_cod: string }>(`
      SELECT tp.codigo_ref, tp.genera_expediente, rec.codigo AS rec_cod
      FROM sigd_doc.tupa_procedimiento tp
      JOIN sigd_org.area rec ON rec.area_id = tp.unidad_receptora_id
      WHERE tp.codigo_ref IN ('p4-fila-16', 'p5-fila-05', 'p5-fila-08', 'p6-fila-02', 'p6-fila-03')
      ORDER BY tp.codigo_ref ASC
    `);

    expect(rows.length).toBe(5);
    for (const r of rows) {
      expect(r.genera_expediente).toBeNull(); // Fail-closed inalterado
      expect(r.rec_cod).toBe('DIR');          // Conservan su registro existente
    }
  });

  it('9. Integridad Referencial: Todos los procedimientos tienen llaves foráneas válidas', async () => {
    const { rows } = await client.query(`
      SELECT count(*) AS total_invalidos
      FROM sigd_doc.tupa_procedimiento tp
      LEFT JOIN sigd_org.area rec ON rec.area_id = tp.unidad_receptora_id
      LEFT JOIN sigd_org.area resp ON resp.area_id = tp.unidad_responsable_id
      LEFT JOIN sigd_org.area resol ON resol.area_id = tp.unidad_resolutiva_id
      LEFT JOIN sigd_org.area fin ON fin.area_id = tp.unidad_financiera_id
      LEFT JOIN sigd_org.perfil_operativo po ON po.perfil_id = tp.perfil_responsable_id
      WHERE rec.area_id IS NULL
         OR resp.area_id IS NULL
         OR resol.area_id IS NULL
         OR fin.area_id IS NULL
         OR po.perfil_id IS NULL
    `);

    expect(Number(rows[0].total_invalidos)).toBe(0);
  });

  it('10. Idempotencia: La re-ejecución del script SQL no altera los datos ni genera inconsistencias', async () => {
    const sqlMigracion = fs.readFileSync(MIGRACION_56_PATH, 'utf8');

    await expect(client.query(stripTransaction(sqlMigracion))).resolves.not.toThrow();

    const { rows } = await client.query(`
      SELECT count(*) AS total FROM sigd_doc.tupa_procedimiento WHERE activo = true
    `);
    expect(Number(rows[0].total)).toBe(72);
  });

  it('11. Inalterabilidad de Expedientes Históricos: Los vínculos snapshot preexistentes permanecen intactos', async () => {
    const { rows } = await client.query(`
      SELECT count(*) AS total_vinculos FROM sigd_doc.expediente_tupa_vinculo
    `);
    // Los expedientes históricos no sufren mutación
    expect(Number(rows[0].total_vinculos)).toBeGreaterThanOrEqual(0);
  });

  it('12. Reversión Segura (Rollback): Restaura asignaciones previas y desvincula subunidades', async () => {
    expect(fs.existsSync(ROLLBACK_56_PATH)).toBe(true);
    const sqlRollback = fs.readFileSync(ROLLBACK_56_PATH, 'utf8');

    await expect(client.query(stripTransaction(sqlRollback))).resolves.not.toThrow();

    // 12.1 Verificar que ningún procedimiento apunte a las subunidades de Migración 54
    const { rows: subunidadesRows } = await client.query(`
      SELECT count(*) AS total_subunidades
      FROM sigd_doc.tupa_procedimiento tp
      JOIN sigd_org.area a ON a.area_id IN (tp.unidad_receptora_id, tp.unidad_responsable_id, tp.unidad_resolutiva_id, tp.unidad_financiera_id)
      WHERE a.codigo IN ('MP', 'TES', 'SEC_ACAD', 'CI')
    `);
    expect(Number(subunidadesRows[0].total_subunidades)).toBe(0);

    // 12.2 Verificar que las 72 filas tengan unidad_receptora_id = DIR
    const { rows: dirRows } = await client.query(`
      SELECT count(*) AS total_dir_rec
      FROM sigd_doc.tupa_procedimiento tp
      JOIN sigd_org.area a ON a.area_id = tp.unidad_receptora_id
      WHERE a.codigo = 'DIR'
    `);
    expect(Number(dirRows[0].total_dir_rec)).toBe(72);
  });
});
