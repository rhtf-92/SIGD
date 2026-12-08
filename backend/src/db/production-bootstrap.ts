import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Pool, PoolClient } from 'pg';

export const PERFIL_PRODUCCION = 'PRODUCTION_2026_V1';

export const MANIFIESTO_PRODUCCION_ADITIVO = [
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
  '81_sigd_lab_homologacion_criterio_tupa_y_dni.sql',
  '82_sigd_lab_habilitacion_5_procedimientos_y_completo_72.sql',
  '83_sigd_lab_areas_productos_forestal_agropecuaria.sql',
  '84_sigd_produccion_catalogo_limpio.sql',
] as const;

const __archivoActual = fileURLToPath(import.meta.url);
const __dirActual = path.dirname(__archivoActual);

function calcularSha256(contenido: string): string {
  return crypto.createHash('sha256').update(contenido).digest('hex');
}

function checksumsCoincidenLocal(contenido: string, checksumRegistrado: string): boolean {
  if (calcularSha256(contenido) === checksumRegistrado) return true;
  const lf = calcularSha256(contenido.replace(/\r\n/g, '\n'));
  if (lf === checksumRegistrado) return true;
  const crlf = calcularSha256(contenido.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n'));
  return crlf === checksumRegistrado;
}

/**
 * Elimina únicamente la guarda heredada de base `sigd_lab` y transacciones de nivel
 * superior (BEGIN/COMMIT) para ejecutar las migraciones M62..M84 de manera atómica
 * y portable en cualquier base de datos de producción sin alterar los archivos
 * originales en disco ni romper sus checksums SHA-256.
 */
export function normalizarSqlPortableProduccion(sql: string): string {
  let normalizado = sql.replace(
    /DO\s*\$\$\s*BEGIN\s+IF\s+current_database\(\)\s*<>\s*'sigd_lab'\s+THEN\s+RAISE\s+EXCEPTION[\s\S]*?END\s+IF;\s*END\s*\$\$;\s*/gi,
    '',
  );
  normalizado = normalizado.replace(/^\s*BEGIN\s*;\s*$/gim, '');
  normalizado = normalizado.replace(/^\s*COMMIT\s*;\s*$/gim, '');
  return normalizado.trim();
}

export function resolverBackendRoot(directorioMigraciones?: string): string {
  const candidatos = [
    directorioMigraciones ? path.resolve(directorioMigraciones, '..') : '',
    path.resolve(__dirActual, '../..'),
    path.resolve(__dirActual, '../../..'),
    process.cwd(),
    path.resolve(process.cwd(), 'backend'),
  ].filter(Boolean);

  for (const dir of candidatos) {
    if (
      fs.existsSync(path.join(dir, 'src/tools/tupa/staging/tupa-suiza-2026.staging.json')) &&
      fs.existsSync(path.join(dir, 'src/tools/tupa/import-staging.mjs'))
    ) {
      return dir;
    }
  }

  throw new Error(
    '[MIGRATE_PROD] No se encontró src/tools/tupa/staging/tupa-suiza-2026.staging.json ni import-staging.mjs en el árbol del backend.',
  );
}

function resolverRutaBaseline(directorioMigraciones: string, nombre: string): string {
  if (nombre === 'BASELINE_2026_V1.sql') {
    return path.resolve(directorioMigraciones, '../baselines', nombre);
  }
  return path.join(directorioMigraciones, nombre);
}

async function validarContratoFisicoProduccion(cliente: PoolClient): Promise<void> {
  const res = await cliente.query<{
    total_tupa: string;
    total_areas: string;
    total_programas: string;
    provisional_lab_docs: string;
  }>(`
    SELECT
      (SELECT count(*) FROM sigd_doc.tupa_procedimiento)::text AS total_tupa,
      (SELECT count(*) FROM sigd_org.area WHERE vigente = true)::text AS total_areas,
      (SELECT count(*) FROM sigd_org.programa_estudio)::text AS total_programas,
      (SELECT count(*) FROM sigd_doc.tipo_documento WHERE nombre ILIKE '%[Provisional Lab]%')::text AS provisional_lab_docs
  `);

  const fila = res.rows[0];
  if (!fila || Number(fila.total_tupa) !== 72) {
    throw new Error(`[MIGRATE_PROD] Contrato inválido: se esperaban 72 procedimientos TUPA, hay ${fila?.total_tupa ?? 0}.`);
  }
  if (Number(fila.total_areas) < 17) {
    throw new Error(`[MIGRATE_PROD] Contrato inválido: se esperaban >=17 áreas vigentes, hay ${fila.total_areas}.`);
  }
  if (Number(fila.total_programas) !== 11) {
    throw new Error(`[MIGRATE_PROD] Contrato inválido: se esperaban 11 programas de estudio, hay ${fila.total_programas}.`);
  }
  if (Number(fila.provisional_lab_docs) !== 0) {
    throw new Error('[MIGRATE_PROD] Contrato inválido: persisten etiquetas [Provisional Lab] en sigd_doc.tipo_documento.');
  }
}

export async function ejecutarBootstrapProduccion(
  pool: Pool,
  deps: {
    manifiestoBaseline: readonly string[];
    directorioMigraciones: string;
    lockId: number;
    esperarCandado: (cliente: PoolClient, lockId: number, timeoutMs: number) => Promise<void>;
    timeoutLockMs?: number;
  },
): Promise<string[]> {
  const { manifiestoBaseline, directorioMigraciones, lockId, esperarCandado } = deps;
  const timeoutLockMs = deps.timeoutLockMs ?? 60_000;
  const backendRoot = resolverBackendRoot(directorioMigraciones);
  const cliente = await pool.connect();
  const aplicadas: string[] = [];

  try {
    await esperarCandado(cliente, lockId, timeoutLockMs);

    await cliente.query(`
      CREATE TABLE IF NOT EXISTS public.sigd_migraciones (
        id SERIAL PRIMARY KEY,
        nombre_script VARCHAR(255) NOT NULL UNIQUE,
        checksum_sha256 CHAR(64) NOT NULL,
        ejecutado_en TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    const regInicial = await cliente.query<{ count: string }>('SELECT count(*)::text AS count FROM public.sigd_migraciones');
    const esBaseVacia = Number(regInicial.rows[0]?.count ?? '0') === 0;

    if (esBaseVacia) {
      const indiceM28 = manifiestoBaseline.indexOf('28_sigd_tupa_versionado_organizacional.sql');
      if (indiceM28 < 0) {
        throw new Error('[MIGRATE_PROD] No se encontró 28_sigd_tupa_versionado_organizacional.sql en MANIFIESTO_BASELINE.');
      }

      // Fase 1: M01 .. M28
      await cliente.query('BEGIN');
      try {
        for (let i = 0; i <= indiceM28; i += 1) {
          const nombre = manifiestoBaseline[i];
          const contenido = fs.readFileSync(resolverRutaBaseline(directorioMigraciones, nombre), 'utf8');
          const checksum = calcularSha256(contenido);
          console.log(`[MIGRATE_PROD] Aplicando baseline (${i + 1}/${manifiestoBaseline.length}): ${nombre}`);
          await cliente.query(contenido);
          await cliente.query(
            'INSERT INTO public.sigd_migraciones (nombre_script, checksum_sha256) VALUES ($1, $2)',
            [nombre, checksum],
          );
          aplicadas.push(nombre);
        }
        await cliente.query('COMMIT');
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => undefined);
        throw error;
      }

      // Paso intermedio determinista TUPA-2026 staging (requerido entre M28 y M29 en BD nueva)
      const modValidateUrl = pathToFileURL(path.join(backendRoot, 'src/tools/tupa/validate-staging.mjs')).href;
      const modImportUrl = pathToFileURL(path.join(backendRoot, 'src/tools/tupa/import-staging.mjs')).href;
      const { cargarStagingDesdeTexto } = await import(modValidateUrl);
      const { importarStaging } = await import(modImportUrl);

      const rutaStaging = path.join(backendRoot, 'src/tools/tupa/staging/tupa-suiza-2026.staging.json');
      const staging = cargarStagingDesdeTexto(fs.readFileSync(rutaStaging, 'utf8'));
      const resStaging = await importarStaging(cliente, staging, {
        aplicar: true,
        permitirAprobadosPrototipo: true,
      });
      console.log(`[MIGRATE_PROD] Staging TUPA-2026 importado (${resStaging.insertadas} filas).`);

      await cliente.query(`
        UPDATE sigd_doc.tupa_procedimiento p
           SET registro_version_id = rv.registro_version_id
          FROM sigd_doc.tupa_registro_version rv
         WHERE p.id_version = (SELECT id_version FROM sigd_doc.tupa_version WHERE codigo = 'TUPA-2026')
           AND rv.referencia_fila = p.codigo_ref
           AND p.registro_version_id IS NULL
      `);

      // Fase 2: M29 .. M61 (asegurando áreas raíz DIR/SDA antes de M46)
      await cliente.query('BEGIN');
      try {
        for (let i = indiceM28 + 1; i < manifiestoBaseline.length; i += 1) {
          const nombre = manifiestoBaseline[i];
          if (nombre === '46_sigd_tupa_destinos_funcionales.sql') {
            await cliente.query(`
              INSERT INTO sigd_org.area (area_id, codigo, nombre, tipo_unidad, area_padre_id, vigente)
              VALUES
                ('a0000000-0000-0000-0000-000000000002', 'DIR', 'Dirección General', 'DIRECCION', NULL, true),
                ('a0000000-0000-0000-0000-000000000001', 'SDA', 'Subdirección Académica', 'DIRECCION', 'a0000000-0000-0000-0000-000000000002', true)
              ON CONFLICT (codigo) DO NOTHING;
            `);
          }
          const contenido = fs.readFileSync(resolverRutaBaseline(directorioMigraciones, nombre), 'utf8');
          const checksum = calcularSha256(contenido);
          console.log(`[MIGRATE_PROD] Aplicando baseline (${i + 1}/${manifiestoBaseline.length}): ${nombre}`);
          await cliente.query(contenido);
          await cliente.query(
            'INSERT INTO public.sigd_migraciones (nombre_script, checksum_sha256) VALUES ($1, $2)',
            [nombre, checksum],
          );
          aplicadas.push(nombre);
        }
        await cliente.query('COMMIT');
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => undefined);
        throw error;
      }
    }

    // Fase 3: Migraciones aditivas M62 .. M84 (idempotentes y portables)
    for (const nombre of MANIFIESTO_PRODUCCION_ADITIVO) {
      const ruta = path.join(directorioMigraciones, nombre);
      if (!fs.existsSync(ruta)) {
        throw new Error(`[MIGRATE_PROD] No se encontró el script aditivo requerido: ${ruta}`);
      }
      const contenidoOriginal = fs.readFileSync(ruta, 'utf8');
      const checksum = calcularSha256(contenidoOriginal);

      const ex = await cliente.query<{ checksum_sha256: string }>(
        'SELECT checksum_sha256 FROM public.sigd_migraciones WHERE nombre_script = $1',
        [nombre],
      );
      if (ex.rowCount && ex.rowCount > 0) {
        if (!checksumsCoincidenLocal(contenidoOriginal, ex.rows[0].checksum_sha256)) {
          throw new Error(
            `[MIGRATE_PROD] Error de integridad en '${nombre}': el checksum registrado (${ex.rows[0].checksum_sha256}) difiere del actual (${checksum}).`,
          );
        }
        continue;
      }

      const sqlPortable = normalizarSqlPortableProduccion(contenidoOriginal);
      await cliente.query('BEGIN');
      try {
        console.log(`[MIGRATE_PROD] Aplicando migración productiva portable: ${nombre}`);
        await cliente.query(sqlPortable);
        await cliente.query(
          'INSERT INTO public.sigd_migraciones (nombre_script, checksum_sha256) VALUES ($1, $2)',
          [nombre, checksum],
        );
        await cliente.query('COMMIT');
        aplicadas.push(nombre);
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => undefined);
        throw error;
      }
    }

    await validarContratoFisicoProduccion(cliente);
    console.log(`[MIGRATE_PROD] Pipeline completo M01–M84 verificado (nuevas aplicadas: ${aplicadas.length}).`);
    return aplicadas;
  } finally {
    await cliente
      .query('SELECT pg_advisory_unlock($1)', [lockId])
      .catch((error) => console.error(`[MIGRATE_PROD] No se pudo liberar Advisory Lock ${lockId}:`, error));
    cliente.release();
  }
}
