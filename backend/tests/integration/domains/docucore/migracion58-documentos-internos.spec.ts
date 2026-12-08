import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MIGRACION_58_PATH = path.resolve(__dirname, '../../../../migraciones/58_sigd_documentos_internos_y_correlativos.sql');
const ROLLBACK_58_PATH = path.resolve(__dirname, '../../../../migraciones/rollbacks/58_sigd_documentos_internos_y_correlativos_rollback.sql');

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
    dotenv.config({ path: targetPath });
  }
}

describe('Migración 58 — Base de Emisión Documental Institucional (Fase 5A.1)', () => {
  const SANDBOX_DB_NAME = 'sigd_sandbox_58_test';
  let adminPool: Pool;
  let testPool: Pool;
  let client1: PoolClient;
  let client2: PoolClient;

  let memTipoId: string;
  let sdaAreaId: string;
  let ciAreaId: string;
  let dirAreaId: string;
  let usuarioAdminId: string;
  let expedienteDemoId: string;

  async function expectQueryToFail(
    client: PoolClient,
    queryPromiseFactory: () => Promise<unknown>,
    regex?: RegExp,
  ) {
    let failed = false;
    let caughtError: Error | null = null;
    try {
      await client.query('BEGIN');
      await queryPromiseFactory();
      await client.query('COMMIT');
    } catch (err: unknown) {
      failed = true;
      caughtError = err as Error;
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignorar si ya se abortó
      }
    }
    expect(failed).toBe(true);
    if (regex && caughtError) {
      expect(caughtError.message).toMatch(regex);
    }
  }

  beforeAll(async () => {
    loadEnvIfMissing();
    const baseDatabaseUrl =
      process.env.DATABASE_URL || 'postgres://postgres:postgres_password@172.20.157.19:5432/sigd_prueba';

    // 1. Conexión de administración hacia postgres para crear/destruir base sandbox
    const adminUrl = baseDatabaseUrl.replace(/\/sigd_prueba(?:\?.*)?$/, '/postgres');
    adminPool = new Pool({ connectionString: adminUrl });

    // Asegurar que no quede base huérfana de pruebas previas
    await adminPool.query(`DROP DATABASE IF EXISTS ${SANDBOX_DB_NAME};`);
    // Clonar sigd_prueba como base de prueba efímera (cero mutación a la base viva)
    await adminPool.query(`CREATE DATABASE ${SANDBOX_DB_NAME} TEMPLATE sigd_prueba;`);

    // 2. Conectar pool hacia la base sandbox aislada
    const testDbUrl = baseDatabaseUrl.replace(/\/sigd_prueba(?:\?.*)?$/, `/${SANDBOX_DB_NAME}`);
    testPool = new Pool({ connectionString: testDbUrl, max: 10 });

    // 3. Aplicar Migración 58 en la base sandbox
    const migrationClient = await testPool.connect();
    try {
      const sql58 = fs.readFileSync(MIGRACION_58_PATH, 'utf8');
      await migrationClient.query(sql58);
    } finally {
      migrationClient.release();
    }

    // 4. Crear dos conexiones reales e independientes para verificar concurrencia
    client1 = await testPool.connect();
    client2 = await testPool.connect();

    // Obtener identificadores de prueba
    const tipoRes = await client1.query<{ tipo_documental_id: string }>(
      "SELECT tipo_documental_id::text FROM sigd_doc.tipo_documento WHERE codigo = 'MEM'",
    );
    memTipoId = tipoRes.rows[0].tipo_documental_id;

    const areaRes = await client1.query<{ codigo: string; area_id: string }>(
      "SELECT codigo, area_id::text FROM sigd_org.area WHERE codigo IN ('SDA', 'CI', 'DIR')",
    );
    for (const r of areaRes.rows) {
      if (r.codigo === 'SDA') sdaAreaId = r.area_id;
      if (r.codigo === 'CI') ciAreaId = r.area_id;
      if (r.codigo === 'DIR') dirAreaId = r.area_id;
    }

    const usrRes = await client1.query<{ id_usuario: string }>(
      'SELECT id_usuario::text FROM sigd_auth.cuenta_usuario LIMIT 1',
    );
    usuarioAdminId = usrRes.rows[0].id_usuario;

    const expRes = await client1.query<{ expediente_id: string }>(
      'SELECT expediente_id::text FROM sigd_tra.expediente LIMIT 1',
    );
    expedienteDemoId = expRes.rows[0].expediente_id;
  });

  afterAll(async () => {
    // Liberar conexiones y destruir la base sandbox efímera
    if (client1) client1.release();
    if (client2) client2.release();
    if (testPool) await testPool.end();

    if (adminPool) {
      try {
        await adminPool.query(`
          SELECT pg_terminate_backend(pid)
            FROM pg_stat_activity
           WHERE datname = '${SANDBOX_DB_NAME}' AND pid <> pg_backend_pid();
        `);
        await adminPool.query(`DROP DATABASE IF EXISTS ${SANDBOX_DB_NAME};`);
      } catch {
        // Ignorar errores de limpieza final
      } finally {
        await adminPool.end();
      }
    }
  });

  it('1. Creación correcta de estructuras de datos e índices', async () => {
    // Verificar tabla sigla_documental_area
    const tSigla = await client1.query<{ exists: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'sigd_doc' AND table_name = 'sigla_documental_area') AS exists",
    );
    expect(tSigla.rows[0].exists).toBe(true);

    // Verificar tabla secuencia_documental_unidad
    const tSec = await client1.query<{ exists: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'sigd_doc' AND table_name = 'secuencia_documental_unidad') AS exists",
    );
    expect(tSec.rows[0].exists).toBe(true);

    // Verificar tabla documento_interno
    const tDoc = await client1.query<{ exists: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'sigd_doc' AND table_name = 'documento_interno') AS exists",
    );
    expect(tDoc.rows[0].exists).toBe(true);

    // Verificar índices en llaves foráneas y unicidad parcial
    const indices = await client1.query<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE schemaname = 'sigd_doc' AND tablename = 'documento_interno'",
    );
    const nombres = indices.rows.map((r) => r.indexname);
    expect(nombres).toContain('idx_doc_interno_tipo_documental');
    expect(nombres).toContain('idx_doc_interno_area_emisora');
    expect(nombres).toContain('idx_doc_interno_area_destinataria');
    expect(nombres).toContain('idx_doc_interno_expediente');
    expect(nombres).toContain('idx_doc_interno_creado_por');
    expect(nombres).toContain('idx_doc_interno_numero_oficial');
    expect(nombres).toContain('idx_doc_interno_serie_correlativo');
    expect(nombres).toContain('idx_doc_interno_idempotencia');
  });

  it('2. Reconocimiento de MEM y gobernanza de siglas piloto (aprobado_oficial = false)', async () => {
    // A. Comprobar MEM en sigd_doc.tipo_documento
    const rMem = await client1.query<{
      tipo_documental_id: string;
      nombre: string;
      vigente: boolean;
      tamano_maximo_mb: number;
      exige_firma: boolean;
    }>("SELECT tipo_documental_id::text, nombre, vigente, tamano_maximo_mb, exige_firma FROM sigd_doc.tipo_documento WHERE codigo = 'MEM'");
    expect(rMem.rows.length).toBe(1);
    expect(rMem.rows[0].vigente).toBe(true);
    expect(rMem.rows[0].tamano_maximo_mb).toBe(25);
    expect(rMem.rows[0].exige_firma).toBe(true);

    // B. Comprobar que las siglas del piloto están estrictamente como NO APROBADAS (aprobado_oficial = false)
    const rSiglas = await client1.query<{
      sigla_documental: string;
      aprobado_oficial: boolean;
    }>("SELECT sigla_documental, aprobado_oficial FROM sigd_doc.sigla_documental_area WHERE sigla_documental IN ('SDA', 'CI', 'DIR')");
    expect(rSiglas.rows.length).toBe(3);
    for (const r of rSiglas.rows) {
      expect(r.aprobado_oficial).toBe(false);
    }
  });

  it('3. Auditoría de seguridad y privilegios de fn_asignar_siguiente_correlativo_documental', async () => {
    // A. Comprobar que es SECURITY DEFINER
    const procInfo = await client1.query<{ prosecdef: boolean; proconfig: string[] }>(`
      SELECT p.prosecdef, p.proconfig
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'sigd_doc' AND p.proname = 'fn_asignar_siguiente_correlativo_documental'
    `);
    expect(procInfo.rows.length).toBe(1);
    expect(procInfo.rows[0].prosecdef).toBe(true);

    // B. Comprobar search_path conforme a estándares oficiales de PostgreSQL:
    // pg_catalog primero, sigd_doc segundo, y pg_temp explícitamente al final
    const config = procInfo.rows[0].proconfig || [];
    const searchConfig = config.find((c) => c.startsWith('search_path='));
    expect(searchConfig).toBe('search_path=pg_catalog, sigd_doc, pg_temp');

    // Comprobar orden explícito: esquemas confiables primero y pg_temp estrictamente al final
    const schemas = searchConfig!.replace('search_path=', '').split(',').map((s) => s.trim());
    expect(schemas[0]).toBe('pg_catalog');
    expect(schemas[1]).toBe('sigd_doc');
    expect(schemas[schemas.length - 1]).toBe('pg_temp');

    // C. Comprobar validación de año fiscal (2026-2100)
    await expectQueryToFail(client1, async () => {
      await client1.query('SELECT sigd_doc.fn_asignar_siguiente_correlativo_documental($1, $2, $3)', [
        memTipoId,
        2024,
        sdaAreaId,
      ]);
    }, /AÑO_FISCAL_INVALIDO/);

    // D. Comprobar validación de tipo documental inexistente
    const fakeTipoId = '00000000-0000-0000-0000-000000000099';
    await expectQueryToFail(client1, async () => {
      await client1.query('SELECT sigd_doc.fn_asignar_siguiente_correlativo_documental($1, $2, $3)', [
        fakeTipoId,
        2026,
        sdaAreaId,
      ]);
    }, /TIPO_DOCUMENTAL_INVALIDO_O_INACTIVO/);

    // E. Comprobar validación de área inexistente
    const fakeAreaId = '00000000-0000-0000-0000-000000000088';
    await expectQueryToFail(client1, async () => {
      await client1.query('SELECT sigd_doc.fn_asignar_siguiente_correlativo_documental($1, $2, $3)', [
        memTipoId,
        2026,
        fakeAreaId,
      ]);
    }, /AREA_EMISORA_INVALIDA_O_INACTIVA/);

    // F. Prueba controlada de inmunidad a secuestro por pg_temp:
    // Si se crea una tabla temporal en pg_temp, la función opera sobre la tabla real
    await client1.query(`
      CREATE TEMPORARY TABLE secuencia_documental_unidad (
        tipo_documental_id UUID,
        anio_fiscal SMALLINT,
        area_id UUID,
        ultimo_correlativo INTEGER
      );
    `);
    try {
      const numRes = await client1.query<{ num: number }>(
        'SELECT sigd_doc.fn_asignar_siguiente_correlativo_documental($1, $2, $3) AS num',
        [memTipoId, 2026, dirAreaId],
      );
      expect(numRes.rows[0].num).toBeGreaterThanOrEqual(1);

      // La tabla temporal en pg_temp debe permanecer completamente vacía (0 filas)
      const tempRows = await client1.query<{ count: string }>(
        'SELECT count(*) FROM pg_temp.secuencia_documental_unidad'
      );
      expect(Number(tempRows.rows[0].count)).toBe(0);
    } finally {
      await client1.query('DROP TABLE IF EXISTS pg_temp.secuencia_documental_unidad;');
    }
  });

  it('4. Control de acceso RBAC a nivel PostgreSQL: Ejecución para sigd_app y rechazo de rol no autorizado', async () => {
    // A. Conexión autorizada usando el rol institucional sigd_app
    await client1.query('SET ROLE sigd_app;');
    try {
      const resApp = await client1.query<{ num: number }>(
        'SELECT sigd_doc.fn_asignar_siguiente_correlativo_documental($1, $2, $3) AS num',
        [memTipoId, 2026, dirAreaId],
      );
      expect(resApp.rows[0].num).toBeGreaterThanOrEqual(1);
    } finally {
      await client1.query('RESET ROLE;');
    }

    // B. Crear rol no autorizado temporal y verificar rechazo por permisos
    await client1.query('CREATE ROLE rol_no_autorizado_58 WITH NOLOGIN;');
    await client1.query('GRANT USAGE ON SCHEMA sigd_doc TO rol_no_autorizado_58;');
    try {
      await client1.query('SET ROLE rol_no_autorizado_58;');
      let falloPermiso = false;
      try {
        await client1.query('SELECT sigd_doc.fn_asignar_siguiente_correlativo_documental($1, $2, $3)', [
          memTipoId,
          2026,
          sdaAreaId,
        ]);
      } catch (err: unknown) {
        falloPermiso = true;
        expect((err as Error).message).toMatch(/permission denied for function fn_asignar_siguiente_correlativo_documental/);
      }
      expect(falloPermiso).toBe(true);
    } finally {
      await client1.query('RESET ROLE;');
      await client1.query('REVOKE ALL PRIVILEGES ON SCHEMA sigd_doc FROM rol_no_autorizado_58;').catch(() => {});
      await client1.query('DROP OWNED BY rol_no_autorizado_58;').catch(() => {});
      await client1.query('DROP ROLE IF EXISTS rol_no_autorizado_58;').catch(() => {});
    }
  });

  it('5. Concurrencia real con al menos dos conexiones independientes a PostgreSQL', async () => {
    // client1 y client2 son dos conexiones físicas independientes del pool
    const promesas = [
      client1.query<{ num: number }>(
        'SELECT sigd_doc.fn_asignar_siguiente_correlativo_documental($1, $2, $3) AS num',
        [memTipoId, 2026, sdaAreaId],
      ),
      client2.query<{ num: number }>(
        'SELECT sigd_doc.fn_asignar_siguiente_correlativo_documental($1, $2, $3) AS num',
        [memTipoId, 2026, sdaAreaId],
      ),
      client1.query<{ num: number }>(
        'SELECT sigd_doc.fn_asignar_siguiente_correlativo_documental($1, $2, $3) AS num',
        [memTipoId, 2026, sdaAreaId],
      ),
      client2.query<{ num: number }>(
        'SELECT sigd_doc.fn_asignar_siguiente_correlativo_documental($1, $2, $3) AS num',
        [memTipoId, 2026, sdaAreaId],
      ),
    ];

    const resultados = await Promise.all(promesas);
    const numeros = resultados.map((r) => r.rows[0].num);

    // Deben ser 4 números únicos sin duplicados
    const setNumeros = new Set(numeros);
    expect(setNumeros.size).toBe(4);
    // Ordenados deben ser exactamente [1, 2, 3, 4]
    expect([...numeros].sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
  });

  it('6. Series independientes por área, año y tipo documental', async () => {
    // Serie CI 2026 (independiente de SDA) arranca en 1
    const ci2026 = await client1.query<{ num: number }>(
      'SELECT sigd_doc.fn_asignar_siguiente_correlativo_documental($1, $2, $3) AS num',
      [memTipoId, 2026, ciAreaId],
    );
    expect(ci2026.rows[0].num).toBe(1);

    // Serie SDA 2027 (nuevo año arranca en 1)
    const sda2027 = await client2.query<{ num: number }>(
      'SELECT sigd_doc.fn_asignar_siguiente_correlativo_documental($1, $2, $3) AS num',
      [memTipoId, 2027, sdaAreaId],
    );
    expect(sda2027.rows[0].num).toBe(1);
  });

  it('7. Borradores sin numeración oficial y bloqueo estricto de números en borrador', async () => {
    // Inserción legítima de borrador sin número
    const resBorrador = await client1.query<{ documento_interno_id: string }>(
      `INSERT INTO sigd_doc.documento_interno (
         tipo_documental_id, area_emisora_id, area_destinataria_id,
         asunto, creado_por, estado
       ) VALUES ($1, $2, $3, $4, $5, 'BORRADOR')
       RETURNING documento_interno_id::text`,
      [memTipoId, sdaAreaId, ciAreaId, 'Borrador sin número', usuarioAdminId],
    );
    expect(resBorrador.rows[0].documento_interno_id).toBeDefined();

    // Intento ilegal de asignar número o emitido_en en estado BORRADOR debe ser bloqueado por check
    await expectQueryToFail(client1, async () => {
      await client1.query(
        `INSERT INTO sigd_doc.documento_interno (
           tipo_documental_id, area_emisora_id, area_destinataria_id,
           asunto, creado_por, estado, numero_documento, numero_correlativo, anio_fiscal, sigla_emisor
         ) VALUES ($1, $2, $3, $4, $5, 'BORRADOR', 'MEMORANDO N.º 000001-2026-IESTP-SUIZA/SDA', 1, 2026, 'SDA')`,
        [memTipoId, sdaAreaId, ciAreaId, 'Intento ilegal en borrador', usuarioAdminId],
      );
    }, /chk_doc_interno_borrador/);
  });

  it('8. Idempotencia estructural en PostgreSQL (clave única condicional)', async () => {
    const claveIdemp = 'IDEMP-BLINDAJE-001';

    // Primera inserción con clave
    await client1.query(
      `INSERT INTO sigd_doc.documento_interno (
         tipo_documental_id, area_emisora_id, area_destinataria_id,
         asunto, creado_por, estado, clave_idempotencia
       ) VALUES ($1, $2, $3, $4, $5, 'BORRADOR', $6)`,
      [memTipoId, sdaAreaId, ciAreaId, 'Doc con idempotencia', usuarioAdminId, claveIdemp],
    );

    // Segundo intento con la misma clave debe fallar por unicidad
    await expectQueryToFail(client2, async () => {
      await client2.query(
        `INSERT INTO sigd_doc.documento_interno (
           tipo_documental_id, area_emisora_id, area_destinataria_id,
           asunto, creado_por, estado, clave_idempotencia
         ) VALUES ($1, $2, $3, $4, $5, 'BORRADOR', $6)`,
        [memTipoId, sdaAreaId, ciAreaId, 'Reintento con misma clave', usuarioAdminId, claveIdemp],
      );
    }, /idx_doc_interno_idempotencia/);
  });

  it('9. Conservación de números anulados y no reutilización', async () => {
    // 1. Asignar correlativo oficial y emitir documento
    const corrRes = await client1.query<{ num: number }>(
      'SELECT sigd_doc.fn_asignar_siguiente_correlativo_documental($1, $2, $3) AS num',
      [memTipoId, 2026, sdaAreaId],
    );
    const correlativo = corrRes.rows[0].num; // 5
    const numDoc = `MEMORANDO N.º ${String(correlativo).padStart(6, '0')}-2026-IESTP-SUIZA/SDA`;

    await client1.query(
      `INSERT INTO sigd_doc.documento_interno (
         tipo_documental_id, area_emisora_id, area_destinataria_id,
         asunto, creado_por, emitido_por, estado, emitido_en,
         anio_fiscal, numero_correlativo, sigla_emisor, numero_documento
       ) VALUES ($1, $2, $3, $4, $5, $5, 'EMITIDO', now(), 2026, $6, 'SDA', $7)`,
      [memTipoId, sdaAreaId, ciAreaId, 'Memorando a anular', usuarioAdminId, correlativo, numDoc],
    );

    // 2. Anular el documento con motivo y autor
    await client1.query(
      `UPDATE sigd_doc.documento_interno
          SET estado = 'ANULADO',
              motivo_anulacion = 'Documento cancelado por reformulación de expediente',
              anulado_por = $1,
              anulado_en = now()
        WHERE numero_documento = $2`,
      [usuarioAdminId, numDoc],
    );

    // 3. Comprobar que el número se conserva permanentemente en el registro anulado
    const rAnul = await client1.query<{ estado: string; numero_documento: string }>(
      'SELECT estado, numero_documento FROM sigd_doc.documento_interno WHERE numero_documento = $1',
      [numDoc],
    );
    expect(rAnul.rows[0].estado).toBe('ANULADO');
    expect(rAnul.rows[0].numero_documento).toBe(numDoc);

    // 4. El siguiente número asignado debe ser correlativo + 1 (ej. 6), jamás reutilizar el 5
    const sigNum = await client1.query<{ num: number }>(
      'SELECT sigd_doc.fn_asignar_siguiente_correlativo_documental($1, $2, $3) AS num',
      [memTipoId, 2026, sdaAreaId],
    );
    expect(sigNum.rows[0].num).toBe(correlativo + 1);
  });

  it('10. Integridad referencial con expediente existente y claves foráneas', async () => {
    // Inserción legítima vinculada a un expediente existente
    const resDoc = await client1.query<{ documento_interno_id: string }>(
      `INSERT INTO sigd_doc.documento_interno (
         tipo_documental_id, area_emisora_id, area_destinataria_id,
         expediente_id, asunto, creado_por, estado
       ) VALUES ($1, $2, $3, $4, $5, $6, 'BORRADOR')
       RETURNING documento_interno_id::text`,
      [memTipoId, sdaAreaId, ciAreaId, expedienteDemoId, 'Memorando vinculado a expediente real', usuarioAdminId],
    );
    expect(resDoc.rows[0].documento_interno_id).toBeDefined();

    // Violación de clave foránea de área emisora inexistente
    const fakeAreaId = '00000000-0000-0000-0000-000000000077';
    await expectQueryToFail(client1, async () => {
      await client1.query(
        `INSERT INTO sigd_doc.documento_interno (
           tipo_documental_id, area_emisora_id, area_destinataria_id,
           asunto, creado_por, estado
         ) VALUES ($1, $2, $3, $4, $5, 'BORRADOR')`,
        [memTipoId, fakeAreaId, ciAreaId, 'Área inválida', usuarioAdminId],
      );
    }, /fk_doc_interno_area_emisora/);
  });

  it('11. Bloqueo de rollback ante presencia de borradores (Fail-Closed estricto)', async () => {
    // Asegurar que existe al menos un borrador
    await client1.query(
      `INSERT INTO sigd_doc.documento_interno (
         tipo_documental_id, area_emisora_id, area_destinataria_id,
         asunto, creado_por, estado
       ) VALUES ($1, $2, $3, $4, $5, 'BORRADOR')`,
      [memTipoId, sdaAreaId, ciAreaId, 'Borrador que debe impedir el rollback', usuarioAdminId],
    );

    // Ejecutar el script de rollback debe ABORTAR con excepción
    const sqlRollback = fs.readFileSync(ROLLBACK_58_PATH, 'utf8');
    let errorLanzado: Error | null = null;
    try {
      await client1.query(sqlRollback);
    } catch (err: unknown) {
      errorLanzado = err as Error;
      await client1.query('ROLLBACK').catch(() => {});
    }
    expect(errorLanzado).not.toBeNull();
    expect(errorLanzado?.message).toMatch(/ROLLBACK_58_BLOQUEADO/);
  });

  it('12. Bloqueo de rollback ante correlativos ya reservados (ultimo_correlativo > 0)', async () => {
    // Borrar documentos pero dejar secuencias con ultimo_correlativo > 0
    await client1.query('DELETE FROM sigd_doc.documento_interno;');

    const sqlRollback = fs.readFileSync(ROLLBACK_58_PATH, 'utf8');
    let falloEsperado: Error | null = null;
    try {
      await client1.query(sqlRollback);
    } catch (err: unknown) {
      falloEsperado = err as Error;
      await client1.query('ROLLBACK').catch(() => {});
    }
    expect(falloEsperado).not.toBeNull();
    expect(falloEsperado?.message).toMatch(/ROLLBACK_58_BLOQUEADO/);
  });

  it('13. Reversión correcta y limpia cuando las estructuras están vacías', async () => {
    // Limpiar documentos y secuencias para simular migración recién corrida sin uso
    await client1.query('DELETE FROM sigd_doc.documento_interno;');
    await client1.query('DELETE FROM sigd_doc.secuencia_documental_unidad;');

    const sqlRollback = fs.readFileSync(ROLLBACK_58_PATH, 'utf8');
    await client1.query(sqlRollback);

    // Verificar que las tablas fueron eliminadas limpiamente
    const tDoc = await client1.query<{ exists: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'sigd_doc' AND table_name = 'documento_interno') AS exists",
    );
    expect(tDoc.rows[0].exists).toBe(false);

    const tSec = await client1.query<{ exists: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'sigd_doc' AND table_name = 'secuencia_documental_unidad') AS exists",
    );
    expect(tSec.rows[0].exists).toBe(false);

    const tSigla = await client1.query<{ exists: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'sigd_doc' AND table_name = 'sigla_documental_area') AS exists",
    );
    expect(tSigla.rows[0].exists).toBe(false);

    // Verificar que el tipo MEM fue retirado de tipo_documento
    const tMem = await client1.query<{ count: string }>(
      "SELECT count(*) FROM sigd_doc.tipo_documento WHERE codigo = 'MEM'",
    );
    expect(Number(tMem.rows[0].count)).toBe(0);
  });

  it('14. Preservación intacta de migraciones 54 a 57 y movimientos WORM en sigd_prueba', async () => {
    // Conectar a la base real sigd_prueba
    const realUrl =
      process.env.DATABASE_URL || 'postgres://postgres:postgres_password@172.20.157.19:5432/sigd_prueba';
    const realPool = new Pool({ connectionString: realUrl });
    try {
      // 17 áreas institucionales
      const areasCount = await realPool.query<{ count: string }>('SELECT count(*) FROM sigd_org.area');
      expect(Number(areasCount.rows[0].count)).toBe(17);

      // 11 programas oficiales
      const progCount = await realPool.query<{ count: string }>('SELECT count(*) FROM sigd_org.programa_estudio');
      expect(Number(progCount.rows[0].count)).toBe(11);

      // 72 procedimientos TUPA
      const tupaCount = await realPool.query<{ count: string }>(
        'SELECT count(*) FROM sigd_doc.tupa_procedimiento',
      );
      expect(Number(tupaCount.rows[0].count)).toBe(72);

      // 313 movimientos WORM en movimiento_tramite_2026
      const wormCount = await realPool.query<{ count: string }>(
        'SELECT count(*) FROM sigd_rut.movimiento_tramite_2026',
      );
      expect(Number(wormCount.rows[0].count)).toBe(313);

      // 414 expedientes históricos compatibles
      const expCount = await realPool.query<{ count: string }>('SELECT count(*) FROM sigd_tra.expediente');
      expect(Number(expCount.rows[0].count)).toBe(414);

      // Tablas de migración 58 aplicadas y verificadas limpias en sigd_prueba
      const regDoc = await realPool.query<{ to_regclass: string | null }>(
        "SELECT to_regclass('sigd_doc.documento_interno') AS to_regclass",
      );
      expect(regDoc.rows[0].to_regclass).toBe('sigd_doc.documento_interno');

      const docsCount = await realPool.query<{ count: string }>(
        'SELECT count(*) FROM sigd_doc.documento_interno',
      );
      expect(Number(docsCount.rows[0].count)).toBe(0);

      const secCount = await realPool.query<{ count: string }>(
        'SELECT count(*) FROM sigd_doc.secuencia_documental_unidad',
      );
      expect(Number(secCount.rows[0].count)).toBe(0);
    } finally {
      await realPool.end();
    }
  });
});
