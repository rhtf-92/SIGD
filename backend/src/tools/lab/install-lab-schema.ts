import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';
import {
  ejecutarMigraciones,
  listarMigracionesAplicadas,
  MANIFIESTO_BASELINE,
} from '../../db/migrate.js';
import { validarAislamientoLaboratorio } from './labIsolationGuard.js';
import { aplicarMigracionesRbac02Lab } from './migrate-rbac02-lab.js';

const __archivo = fileURLToPath(import.meta.url);
const __dir = path.dirname(__archivo);

function resolverRutaMigracion(directorioMigraciones: string, nombre: string): string {
  if (nombre === 'BASELINE_2026_V1.sql') {
    return path.resolve(directorioMigraciones, '../baselines', nombre);
  }
  return path.join(directorioMigraciones, nombre);
}

/**
 * Instala el esquema canónico completo hasta M61 exclusivamente en `sigd_lab`
 * sin modificar ninguna migración histórica ni `sigd_prueba`.
 *
 * Prerequisito histórico verificado:
 * Entre M28 y M29 (en BD vacía), M29 (`29_sigd_tupa_datos_oficiales.sql`) y M49
 * (`49_sigd_tupa_homologacion_tecnica_72.sql`) requieren que `sigd_doc.tupa_registro_version`
 * esté poblada desde `tupa-suiza-2026.staging.json` y vinculada a
 * `sigd_doc.tupa_procedimiento.registro_version_id`. En `sigd_prueba` ese staging fue
 * ejecutado operativamente durante la vida del sistema; en BD vacía el instalador del
 * laboratorio reproduce ese paso exactamente tras M28 y luego valida toda la cadena
 * hasta M61 con el runner canónico `ejecutarMigraciones` (`COMPLETE_BASELINE`).
 */
export async function instalarEsquemaCanonicoLab(pool: Pool): Promise<{
  scriptsAplicados: string[];
  totalLedger: number;
  migracion39Incluida: boolean;
}> {
  validarAislamientoLaboratorio(process.env);

  const backendRoot = path.resolve(__dir, '../../..');
  const dirMigraciones = process.env.MIGRATIONS_DIR
    ? path.resolve(backendRoot, process.env.MIGRATIONS_DIR)
    : path.resolve(backendRoot, 'migraciones');

  const cliente = await pool.connect();
  const aplicados: string[] = [];

  try {
    await cliente.query('BEGIN');
    await cliente.query(`
      CREATE TABLE IF NOT EXISTS public.sigd_migraciones (
        id SERIAL PRIMARY KEY,
        nombre_script VARCHAR(255) NOT NULL UNIQUE,
        checksum_sha256 CHAR(64) NOT NULL,
        ejecutado_en TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    const indiceM28 = MANIFIESTO_BASELINE.indexOf('28_sigd_tupa_versionado_organizacional.sql');
    if (indiceM28 < 0) {
      throw new Error('[INSTALL_LAB] No se encontró 28_sigd_tupa_versionado_organizacional.sql en MANIFIESTO_BASELINE.');
    }

    // Fase 1: 01 .. 28
    for (let i = 0; i <= indiceM28; i += 1) {
      const nombre = MANIFIESTO_BASELINE[i];
      const contenido = fs.readFileSync(resolverRutaMigracion(dirMigraciones, nombre), 'utf8');
      const checksum = crypto.createHash('sha256').update(contenido).digest('hex');

      console.log(`[LAB-MIGRATE] Aplicando (${i + 1}/${MANIFIESTO_BASELINE.length}): ${nombre}`);
      await cliente.query(contenido);
      await cliente.query(
        'INSERT INTO public.sigd_migraciones (nombre_script, checksum_sha256) VALUES ($1, $2)',
        [nombre, checksum],
      );
      aplicados.push(nombre);
    }

    await cliente.query('COMMIT');
  } catch (err) {
    await cliente.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    cliente.release();
  }

  // Paso intermedio determinista: cargar procedencia staging TUPA-2026 y enlazar registro_version_id
  const { cargarStagingDesdeTexto } = await import('../tupa/validate-staging.mjs');
  const { importarStaging } = await import('../tupa/import-staging.mjs');
  const rutaStaging = path.resolve(backendRoot, 'src/tools/tupa/staging/tupa-suiza-2026.staging.json');
  const staging = cargarStagingDesdeTexto(fs.readFileSync(rutaStaging, 'utf8'));

  const clienteStaging = await pool.connect();
  try {
    const resStaging = await importarStaging(clienteStaging, staging, {
      aplicar: true,
      permitirAprobadosPrototipo: true,
    });
    console.log(
      `[LAB-MIGRATE] Staging TUPA-2026 cargado entre M28 y M29 (${resStaging.insertadas} registros).`,
    );

    const enlace = await clienteStaging.query(
      `UPDATE sigd_doc.tupa_procedimiento p
          SET registro_version_id = rv.registro_version_id
         FROM sigd_doc.tupa_registro_version rv
        WHERE p.id_version = (SELECT id_version FROM sigd_doc.tupa_version WHERE codigo = 'TUPA-2026')
          AND rv.referencia_fila = p.codigo_ref
          AND p.registro_version_id IS NULL`,
    );
    console.log(`[LAB-MIGRATE] Vínculos TUPA staging enlazados en tupa_procedimiento: ${enlace.rowCount ?? 0}`);
  } finally {
    clienteStaging.release();
  }

  // Fase 2: 29 .. 61 (incluyendo 39_sigd_tupa_pendientes_no_determinados.sql)
  const indiceM28B = MANIFIESTO_BASELINE.indexOf('28_sigd_tupa_versionado_organizacional.sql');
  const clienteFase2 = await pool.connect();
  try {
    await clienteFase2.query('BEGIN');
    for (let i = indiceM28B + 1; i < MANIFIESTO_BASELINE.length; i += 1) {
      const nombre = MANIFIESTO_BASELINE[i];
      if (nombre === '46_sigd_tupa_destinos_funcionales.sql') {
        // Prerequisito canónico previo a M46/M54: garantizar áreas base DIR y SDA con sus UUIDs canónicos
        await clienteFase2.query(`
          INSERT INTO sigd_org.area (area_id, codigo, nombre, tipo_unidad, area_padre_id, vigente)
          VALUES
            ('a0000000-0000-0000-0000-000000000002', 'DIR', 'Dirección General', 'DIRECCION', NULL, true),
            ('a0000000-0000-0000-0000-000000000001', 'SDA', 'Subdirección Académica', 'DIRECCION', 'a0000000-0000-0000-0000-000000000002', true)
          ON CONFLICT (codigo) DO NOTHING;
        `);
        console.log('[LAB-MIGRATE] Áreas base canónicas DIR y SDA aseguradas antes de M46/M54.');
      }
      const contenido = fs.readFileSync(resolverRutaMigracion(dirMigraciones, nombre), 'utf8');
      const checksum = crypto.createHash('sha256').update(contenido).digest('hex');

      console.log(`[LAB-MIGRATE] Aplicando (${i + 1}/${MANIFIESTO_BASELINE.length}): ${nombre}`);
      await clienteFase2.query(contenido);
      await clienteFase2.query(
        'INSERT INTO public.sigd_migraciones (nombre_script, checksum_sha256) VALUES ($1, $2)',
        [nombre, checksum],
      );
      aplicados.push(nombre);
    }
    await clienteFase2.query('COMMIT');
  } catch (err) {
    await clienteFase2.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    clienteFase2.release();
  }

  // Validación final estricta usando el runner canónico BASELINE_2026_V1 y todos los contratos físicos M61
  process.env.SIGD_MIGRATION_PROFILE = 'BASELINE_2026_V1';
  const pendientes = await ejecutarMigraciones(pool);
  if (pendientes.length !== 0) {
    throw new Error(`[INSTALL_LAB] El runner canónico reportó migraciones inesperadamente pendientes: ${pendientes.join(', ')}`);
  }

  // Migraciones aditivas de laboratorio (M62–M72) exclusivamente en sigd_lab
  const resRbac02 = await aplicarMigracionesRbac02Lab(pool);
  aplicados.push(...resRbac02.aplicadas);

  const registro = await listarMigracionesAplicadas(pool);
  const migracion39Incluida = registro.some((r) => r.nombre_script === '39_sigd_tupa_pendientes_no_determinados.sql');

  console.log(
    `[LAB-MIGRATE] Esquema M01–M72 validado en sigd_lab (${registro.length} scripts, M39 presente=${migracion39Incluida}).`,
  );

  return {
    scriptsAplicados: aplicados,
    totalLedger: registro.length,
    migracion39Incluida,
  };
}
