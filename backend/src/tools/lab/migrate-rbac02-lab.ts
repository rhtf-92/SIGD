import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';
import { crearPool } from '../../database.js';
import { cargarYValidarEntornoLab } from './envLab.js';
import { validarAislamientoLaboratorio } from './labIsolationGuard.js';

const __archivo = fileURLToPath(import.meta.url);
const __dir = path.dirname(__archivo);

export const MANIFIESTO_RBAC02_LAB = [
  '62_sigd_rbac02_catalogo_permisos.sql',
  '63_sigd_rbac02_perfiles_operativos.sql',
  '64_sigd_lab_plantillas_ricardo_versionadas.sql',
  '65_sigd_lab_workflows_enrutamiento_v2.sql',
  '66_sigd_lab_subsanacion_ciudadana.sql',
  '67_sigd_lab_solicitudes_comerciales.sql',
  '68_sigd_lab_requerimientos_internos.sql',
  '69_sigd_lab_requerimientos_circuito_avanzado.sql',
  '70_sigd_lab_certificado_estudios.sql',
  '71_sigd_lab_oficios_institucionales.sql',
  '72_sigd_lab_constancias_institucionales.sql',
  '73_sigd_lab_resoluciones_institucionales.sql',
  '74_sigd_lab_informe_tecnico_sustento.sql',
  '75_sigd_lab_observaciones_devoluciones_internas.sql',
  '76_sigd_lab_regla_archivo_sustento.sql',
  '77_sigd_flujo_certificado_y_complementos.sql',
  '78_sigd_lab_mangos_directo_pagr.sql',
  '79_sigd_lab_cargo_y_jerarquia_doc.sql',
  '80_sigd_lab_ventas_tupa_completo.sql',
] as const;

/**
 * Aplica exclusivamente sobre `sigd_lab` las migraciones aditivas de laboratorio (M62–M80)
 * (prohibido ejecutar en `sigd_prueba` o bases operativas).
 */
export async function aplicarMigracionesRbac02Lab(poolParam?: Pool): Promise<{
  aplicadas: string[];
  yaExistian: string[];
}> {
  if (!poolParam) {
    cargarYValidarEntornoLab();
  } else {
    validarAislamientoLaboratorio(process.env);
  }

  const pool = poolParam ?? crearPool(process.env.DATABASE_URL!);
  const backendRoot = path.resolve(__dir, '../../..');
  const dirMigraciones = process.env.MIGRATIONS_DIR
    ? path.resolve(backendRoot, process.env.MIGRATIONS_DIR)
    : path.resolve(backendRoot, 'migraciones');

  const aplicadas: string[] = [];
  const yaExistian: string[] = [];

  const cliente = await pool.connect();
  try {
    // Doble verificación en vivo contra la base conectada (nunca sigd_prueba)
    const dbCheck = await cliente.query<{ db: string }>('SELECT current_database() AS db');
    if (dbCheck.rows[0]?.db !== 'sigd_lab') {
      throw new Error(
        `[RBAC02_MIGRATE] Abortado: la base conectada es '${dbCheck.rows[0]?.db}', solo se permite 'sigd_lab'.`,
      );
    }

    await cliente.query('BEGIN');
    for (const nombre of MANIFIESTO_RBAC02_LAB) {
      const ruta = path.join(dirMigraciones, nombre);
      const contenido = fs.readFileSync(ruta, 'utf8');
      const checksum = crypto.createHash('sha256').update(contenido).digest('hex');

      const ex = await cliente.query<{ checksum_sha256: string }>(
        'SELECT checksum_sha256 FROM public.sigd_migraciones WHERE nombre_script = $1',
        [nombre],
      );
      if (ex.rowCount && ex.rowCount > 0) {
        yaExistian.push(nombre);
        continue;
      }

      console.log(`[LAB-RBAC02] Aplicando migración aditiva exclusiva sigd_lab: ${nombre}`);
      await cliente.query(contenido);
      await cliente.query(
        'INSERT INTO public.sigd_migraciones (nombre_script, checksum_sha256) VALUES ($1, $2)',
        [nombre, checksum],
      );
      aplicadas.push(nombre);
    }
    await cliente.query('COMMIT');
    return { aplicadas, yaExistian };
  } catch (err) {
    await cliente.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    cliente.release();
    if (!poolParam) {
      await pool.end();
    }
  }
}

const esDirecto =
  process.argv[1]?.endsWith('migrate-rbac02-lab.ts') ||
  process.argv[1]?.endsWith('migrate-rbac02-lab.js');

if (esDirecto) {
  aplicarMigracionesRbac02Lab()
    .then((res) => {
      console.log(
        `[LAB-RBAC02] Completado en sigd_lab -> aplicadas=${res.aplicadas.length}, previas=${res.yaExistian.length}`,
      );
    })
    .catch((err) => {
      console.error('[LAB-RBAC02] Error:', err);
      process.exit(1);
    });
}
