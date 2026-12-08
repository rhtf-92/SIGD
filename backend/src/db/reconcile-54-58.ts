/**
 * Reconciliación y adopción auditada de Migraciones 54–58 para SIGD (IESTP «Suiza»).
 *
 * PROPÓSITO:
 * Las migraciones 54, 55, 56, 57 y 58 fueron aplicadas físicamente y verificadas
 * en sigd_prueba durante las fases de normalización institucional y formalización
 * documental. Este módulo adopta formalmente dichas migraciones en el ledger
 * (public.sigd_migraciones) SIN reejecutar sus scripts SQL, preservando los datos
 * institucionales y registrando evidencia auditable independiente.
 *
 * Uso CLI:
 *   npx tsx src/db/reconcile-54-58.ts --check
 *   npx tsx src/db/reconcile-54-58.ts --apply
 */

import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Pool, type PoolClient } from 'pg';

export const NOMBRES_MIGRACIONES_54_58 = [
  '54_sigd_normalizacion_controlada_areas.sql',
  '55_sigd_catalogo_programas_estudio.sql',
  '56_sigd_enrutamiento_institucional_tupa.sql',
  '57_sigd_vinculacion_programa_expediente.sql',
  '58_sigd_documentos_internos_y_correlativos.sql',
] as const;

export type NombreMigracion54a58 = typeof NOMBRES_MIGRACIONES_54_58[number];

const RUTA_DIRECTORIO_MIGRACIONES = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../migraciones',
);

async function exigirContrato(cliente: PoolClient, descripcion: string, sql: string): Promise<void> {
  const respuesta = await cliente.query<{ valido: boolean }>(sql);
  if (respuesta.rows[0]?.valido !== true) {
    throw new Error(`Contrato físico incompatible en reconciliación: ${descripcion}`);
  }
}

/**
 * Verificación profunda de contratos físicos para las migraciones 54 a 58.
 */
export async function verificarContratosFisicos54a58(cliente: PoolClient): Promise<void> {
  // 1. MIGRACIÓN 54: Normalización de áreas (17 áreas oficiales, path y funciones)
  await exigirContrato(
    cliente,
    'M54 - 17 áreas institucionales normalizadas y vigentes',
    `SELECT (count(*) = 17) AS valido FROM sigd_org.area WHERE vigente = true AND path IS NOT NULL`,
  );

  await exigirContrato(
    cliente,
    'M54 - Jerarquía y funciones de organigrama',
    `SELECT to_regprocedure('sigd_org.fn_area_set_path()') IS NOT NULL
        AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'tr_area_set_path' AND tgenabled = 'O')
        AND to_regclass('sigd_org.idx_area_path') IS NOT NULL
        AND to_regclass('sigd_org.idx_area_padre') IS NOT NULL
        AND to_regclass('sigd_org.idx_area_vigente') IS NOT NULL AS valido`,
  );

  // 2. MIGRACIÓN 55: Catálogo de programas de estudio (11 programas oficiales)
  await exigirContrato(
    cliente,
    'M55 - Tabla y catálogo oficial de 11 programas de estudio',
    `SELECT to_regclass('sigd_org.programa_estudio') IS NOT NULL
        AND (SELECT count(*) = 11 FROM sigd_org.programa_estudio)
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pk_org_programa_estudio')
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_org_programa_codigo')
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_org_programa_nombre')
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_org_programa_area_coord') AS valido`,
  );

  // 3. MIGRACIÓN 56: Enrutamiento institucional TUPA (72 procedimientos)
  await exigirContrato(
    cliente,
    'M56 - Catálogo y enrutamiento institucional de 72 procedimientos TUPA',
    `SELECT (SELECT count(*) = 72 FROM sigd_doc.tupa_procedimiento)
        AND EXISTS (
          SELECT 1 FROM information_schema.columns 
          WHERE table_schema = 'sigd_doc' AND table_name = 'tupa_procedimiento' AND column_name = 'unidad_responsable_id'
        )
        AND EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'fk_tupa_proc_unidad_responsable'
        ) AS valido`,
  );

  // 4. MIGRACIÓN 57: Vinculación programa a expediente
  await exigirContrato(
    cliente,
    'M57 - Columna programa_estudios_id en expediente y clave foránea',
    `SELECT EXISTS (
          SELECT 1 FROM information_schema.columns 
          WHERE table_schema = 'sigd_tra' AND table_name = 'expediente' AND column_name = 'programa_estudios_id'
        )
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'expediente_programa_estudios_id_fkey')
        AND to_regclass('sigd_tra.idx_tra_expediente_programa_estudios_id') IS NOT NULL AS valido`,
  );

  // 5. MIGRACIÓN 58: Emisión documental interna (documento_interno, secuencias, función blindada)
  await exigirContrato(
    cliente,
    'M58 - Estructuras de documento_interno y secuencias documentales',
    `SELECT to_regclass('sigd_doc.documento_interno') IS NOT NULL
        AND to_regclass('sigd_doc.secuencia_documental_unidad') IS NOT NULL
        AND to_regclass('sigd_doc.sigla_documental_area') IS NOT NULL
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_doc_interno_tipo')
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_doc_interno_area_emisora')
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_doc_interno_area_destinataria')
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_doc_interno_creado_por')
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_doc_interno_emitido_por')
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_doc_interno_anulado_por')
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_doc_interno_adjunto') AS valido`,
  );

  await exigirContrato(
    cliente,
    'M58 - Función correlativos con search_path blindado',
    `SELECT to_regprocedure('sigd_doc.fn_asignar_siguiente_correlativo_documental(uuid, smallint, uuid)') IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM pg_proc 
          WHERE proname = 'fn_asignar_siguiente_correlativo_documental' 
            AND proconfig @> ARRAY['search_path=pg_catalog, sigd_doc, pg_temp']
        ) AS valido`,
  );
}

/**
 * Ejecuta la reconciliación y adopción auditada de las migraciones 54–58.
 */
export async function reconciliarMigraciones54a58(
  pool: Pool,
  opciones: { aplicar: boolean },
): Promise<{
  yaReconciliadas: boolean;
  registrosAdoptados: { nombre: string; checksum: string }[];
}> {
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    await cliente.query('SELECT pg_advisory_xact_lock(987654321)');

    // 1. Validar que la tabla public.sigd_migraciones exista y sea legible
    const ledger = await cliente.query<{ nombre_script: string; checksum_sha256: string }>(
      'SELECT nombre_script, checksum_sha256 FROM public.sigd_migraciones ORDER BY id ASC',
    );

    const nombresLedger = new Set(ledger.rows.map((r) => r.nombre_script));
    const yaRegistradas = NOMBRES_MIGRACIONES_54_58.filter((n) => nombresLedger.has(n));

    // Si algunas están pero no todas, es una inconsistencia que requiere revisión
    if (yaRegistradas.length > 0 && yaRegistradas.length < NOMBRES_MIGRACIONES_54_58.length) {
      throw new Error(
        `Ledger parcialmente registrado para el rango 54–58: encontradas ${yaRegistradas.length} de ${NOMBRES_MIGRACIONES_54_58.length}. Requiere revisión manual.`,
      );
    }

    // 2. Si ninguna está registrada, el ledger debe tener como última migración la 53
    if (yaRegistradas.length === 0) {
      const ultima = ledger.rows.at(-1)?.nombre_script;
      if (ultima !== '53_sigd_ticket_reemision_y_habilitacion_privilegios.sql') {
        throw new Error(
          `Precondición fallida: la última migración registrada debe ser la 53 ('53_sigd_ticket_reemision_y_habilitacion_privilegios.sql'), pero se encontró '${ultima ?? '(ninguna)'}'.`,
        );
      }
    }

    // 3. Verificar que los archivos físicos existan en disco y calcular checksums
    const datosScripts: { nombre: NombreMigracion54a58; checksum: string; contenido: string }[] = [];
    for (const nombre of NOMBRES_MIGRACIONES_54_58) {
      const ruta = path.join(RUTA_DIRECTORIO_MIGRACIONES, nombre);
      if (!fs.existsSync(ruta)) {
        throw new Error(`Archivo de migración no encontrado en disco: ${ruta}`);
      }
      const contenido = fs.readFileSync(ruta, 'utf8');
      const checksum = crypto.createHash('sha256').update(contenido).digest('hex');
      datosScripts.push({ nombre, checksum, contenido });
    }

    // 4. Si ya estaban todas registradas, comprobar checksums
    if (yaRegistradas.length === NOMBRES_MIGRACIONES_54_58.length) {
      for (const script of datosScripts) {
        const fila = ledger.rows.find((r) => r.nombre_script === script.nombre);
        if (!fila || fila.checksum_sha256 !== script.checksum) {
          throw new Error(
            `Discrepancia de checksum en migración ya registrada: ${script.nombre} (registrado: ${fila?.checksum_sha256}, actual: ${script.checksum})`,
          );
        }
      }
    }

    // 5. Verificar exhaustivamente los contratos físicos en PostgreSQL
    await verificarContratosFisicos54a58(cliente);

    // 6. Gestionar tabla de auditoría para trazabilidad de adopciones
    await cliente.query(`
      CREATE TABLE IF NOT EXISTS public.sigd_migraciones_reconciliacion (
        nombre_script VARCHAR(255) PRIMARY KEY REFERENCES public.sigd_migraciones(nombre_script),
        checksum_sha256 CHAR(64) NOT NULL,
        clasificacion VARCHAR(40) NOT NULL CHECK (clasificacion IN ('ADOPCION_CONTROLADA', 'COMPATIBLE_WITH_DRIFT')),
        metodo TEXT NOT NULL,
        fecha_aplicacion_estimada TIMESTAMPTZ,
        reconciliado_en TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    const metadatosAdopcion: Record<NombreMigracion54a58, { fechaEstimada: string; metodo: string }> = {
      '54_sigd_normalizacion_controlada_areas.sql': {
        fechaEstimada: '2026-11-19T23:30:00Z',
        metodo: 'Adopción auditada post-verificación de 17 áreas normalizadas con tildes y eñes preservadas (Fase 5B.5)',
      },
      '55_sigd_catalogo_programas_estudio.sql': {
        fechaEstimada: '2026-11-19T23:35:00Z',
        metodo: 'Adopción auditada post-verificación de 11 programas de estudio oficiales (Fase 5B.5)',
      },
      '56_sigd_enrutamiento_institucional_tupa.sql': {
        fechaEstimada: '2026-11-19T23:40:00Z',
        metodo: 'Adopción auditada post-verificación de 72 conceptos TUPA y áreas de destino (Fase 5B.5)',
      },
      '57_sigd_vinculacion_programa_expediente.sql': {
        fechaEstimada: '2026-11-19T23:45:00Z',
        metodo: 'Adopción auditada post-verificación de columna programa_estudios_id en expediente (Fase 5B.5)',
      },
      '58_sigd_documentos_internos_y_correlativos.sql': {
        fechaEstimada: '2026-11-20T12:30:00Z',
        metodo: 'Adopción auditada post-verificación de documento_interno y función correlativo SECURITY DEFINER (Fase 5B.5)',
      },
    };

    const adoptados: { nombre: string; checksum: string }[] = [];

    if (opciones.aplicar) {
      for (const script of datosScripts) {
        const filaExistente = ledger.rows.find((r) => r.nombre_script === script.nombre);
        if (!filaExistente) {
          await cliente.query(
            `INSERT INTO public.sigd_migraciones (nombre_script, checksum_sha256, ejecutado_en)
             VALUES ($1, $2, now())`,
            [script.nombre, script.checksum],
          );
        }

        const existeAuditoria = await cliente.query(
          'SELECT 1 FROM public.sigd_migraciones_reconciliacion WHERE nombre_script = $1',
          [script.nombre],
        );
        if (existeAuditoria.rowCount === 0) {
          const meta = metadatosAdopcion[script.nombre];
          await cliente.query(
            `INSERT INTO public.sigd_migraciones_reconciliacion 
             (nombre_script, checksum_sha256, clasificacion, metodo, fecha_aplicacion_estimada, reconciliado_en)
             VALUES ($1, $2, 'ADOPCION_CONTROLADA', $3, $4, now())`,
            [script.nombre, script.checksum, meta.metodo, meta.fechaEstimada],
          );
          adoptados.push({ nombre: script.nombre, checksum: script.checksum });
        }
      }
    }

    await cliente.query('COMMIT');

    return {
      yaReconciliadas: yaRegistradas.length === NOMBRES_MIGRACIONES_54_58.length,
      registrosAdoptados: adoptados,
    };
  } catch (error) {
    await cliente.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    cliente.release();
  }
}

// Invocación CLI si se ejecuta directamente
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const modo = process.argv[2];
  if (modo !== '--check' && modo !== '--apply') {
    console.error('Uso: npx tsx src/db/reconcile-54-58.ts --check | --apply');
    process.exit(1);
  }

  const databaseUrl =
    process.env.DATABASE_URL ||
    'postgres://postgres:postgres_password@172.20.157.19:5432/sigd_prueba';

  const pool = new Pool({ connectionString: databaseUrl });

  reconciliarMigraciones54a58(pool, { aplicar: modo === '--apply' })
    .then((res) => {
      if (res.yaReconciliadas) {
        console.log('[RECONCILE 54–58] Las migraciones 54–58 ya se encuentran registradas y verificadas.');
      } else if (modo === '--apply') {
        console.log(`[RECONCILE 54–58] Reconciliación exitosa: ${res.registrosAdoptados.length} migraciones adoptadas en el ledger.`);
      } else {
        console.log('[RECONCILE 54–58] Verificación exitosa (--check): Contratos físicos 54–58 compatibles y listos para adopción.');
      }
      process.exit(0);
    })
    .catch((err: unknown) => {
      console.error('[RECONCILE 54–58 ERROR]', err instanceof Error ? err.message : err);
      process.exit(1);
    })
    .finally(() => pool.end());
}
