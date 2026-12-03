import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { Pool, PoolClient } from 'pg';
import { esperarConJitter, retardoReintento } from '../utils/backoff.util.js';

export interface RegistroMigracion {
  id: number;
  nombre_script: string;
  checksum_sha256: string;
  ejecutado_en: Date;
}

interface CompatibilidadChecksumMigracion {
  checksumRegistrado: string;
  checksumFuente: string;
  migracionCorrectiva?: string;
  checksumCorrectivo?: string;
}

const CHECKSUMS_MIGRACIONES_COMPATIBLES: Readonly<
  Record<string, CompatibilidadChecksumMigracion>
> = {
  '02_sigd_auth.sql': {
    checksumRegistrado: '8e04a8582283f135f50903c1778613d63802ac1d678ebbb41e94d266b34a2dba',
    checksumFuente: '19fe7d5e69fc5d0a71ec0c12973f97fe776a274fc19d4b71b1faf14eef9c18a8',
  },
  '03_sigd_org.sql': {
    checksumRegistrado: 'affa2f349edcfe27d40c82344df551feff614d91d61632fe028910806540ccef',
    checksumFuente: 'ba9d9742b4b472267a9d4c47586c0d3666610d0edf94844e2ec42c8e98418cb4',
    migracionCorrectiva: '07a_sigd_reconciliar_cluster.sql',
    checksumCorrectivo: 'd24569d3d440ed00c4d8f66da34b2faec188b5161fb74f56a43faf15b09cc174',
  },
  '04_sigd_doc.sql': {
    checksumRegistrado: '1501bb7699bb0ab42a35ea6d68fbb0d216222e352a441ad30489b8ceab502c6d',
    checksumFuente: 'e09c83363492829f197fcc3b198c782991155d7e09ae450ee7a5b02e8014180a',
  },
  '05_sigd_tra.sql': {
    checksumRegistrado: '7605846267dfda2b1b013051f57ff026d9132988bd4eb299c325ff175e186168',
    checksumFuente: '11998ccb6be2f3244955d3d98ae2945620d55ed540e9b0c9c8150f4da0082e92',
    migracionCorrectiva: '07a_sigd_reconciliar_cluster.sql',
    checksumCorrectivo: 'd24569d3d440ed00c4d8f66da34b2faec188b5161fb74f56a43faf15b09cc174',
  },
  '06_sigd_rut.sql': {
    checksumRegistrado: '19d2e81b4c32426099a1fb0b5f8435a6413a76c5997ac7a6cf0917a4457541e9',
    checksumFuente: 'df85aca4540925ba6a01d65d0bd891d032d9badde16ca05e9c84fdceaaa207e9',
    migracionCorrectiva: '07a_sigd_reconciliar_cluster.sql',
    checksumCorrectivo: 'd24569d3d440ed00c4d8f66da34b2faec188b5161fb74f56a43faf15b09cc174',
  },
  '07_sigd_reportes.sql': {
    checksumRegistrado: '7e4ec190638599937a321f4c07ef0e466930eb3fd64165ea43431b5f686e06a3',
    checksumFuente: '70a66f6b16c65a1e6406458b1c6db3a9aab154caa3a7c4c146445a60fcd27009',
    migracionCorrectiva: '07a_sigd_reconciliar_cluster.sql',
    checksumCorrectivo: 'd24569d3d440ed00c4d8f66da34b2faec188b5161fb74f56a43faf15b09cc174',
  },
  '12_sigd_radicacion_registro_ciudadano.sql': {
    checksumRegistrado: '3907262f6e80a5122ecbd07285056360c93782360bc535e57fd33aefeb5987ae',
    checksumFuente: 'b640b41e96e834fae752a1de79252559696e7eb4966db0c3e6a0236b28fdd513',
    migracionCorrectiva: '13_sigd_radicacion_registro_ciudadano.sql',
    checksumCorrectivo: 'b640b41e96e834fae752a1de79252559696e7eb4966db0c3e6a0236b28fdd513',
  },
  '14_sigd_reportes_mgd_compatible.sql': {
    checksumRegistrado: '12fa5697814cc2a498a727401bf023913d88d857da31f6097f3afd6fd6831f77',
    checksumFuente: '178b2c8b537daa71905ae490fd30e1b09e746d0ab134f0b284a3cada7903f719',
    migracionCorrectiva: '15_sigd_reportes_mgd_reaplicar.sql',
    checksumCorrectivo: 'dcaa2b2fa9263982143f5c66e54aadd073b6bc4cc4276ad429909bb98d7687c9',
  },
};

export function checksumMigracionCompatible(
  nombreScript: string,
  checksumRegistrado: string,
  checksumActual: string,
): boolean {
  const compatibilidad = CHECKSUMS_MIGRACIONES_COMPATIBLES[nombreScript];
  if (!compatibilidad) return false;
  return (
    compatibilidad.checksumRegistrado === checksumRegistrado &&
    compatibilidad.checksumFuente === checksumActual
  );
}

/**
 * Identificador del Advisory Lock de sesión para el pipeline DDL.
 *
 * CONTRATO TÉCNICO APLICADO
 * -------------------------
 * `PLAN_DE_TRABAJO_BACKEND_100_CONFORMIDAD.md` §7.4.6 T-BE-CL-01 (tarea asignada
 * a Ricardo · `B_AREVALO`) fija `pg_try_advisory_lock(987654321)`: ese es el valor
 * canónico y el que se aplica por defecto.
 *
 * La §3.3 del mismo plan muestra `928374182` como constante ilustrativa de la
 * arquitectura del runner. Se conserva esa cifra en el log de despliegue para la
 * trazabilidad del dictamen, pero NO debe usarse como lock ID: si dos réplicas
 * toman identificadores distintos el mutex deja de ser efectivo y reaparece la
 * carrera DDL. Queda parametrizable por `MIGRATE_ADVISORY_LOCK_ID` para alinear
 * el despliegue con el valor institucional sin editar código.
 */
export const SIGD_MIGRATION_ADVISORY_LOCK_ID = 987654321;

function resolverLockId(): number {
  const crudo = process.env.MIGRATE_ADVISORY_LOCK_ID;
  if (!crudo) return SIGD_MIGRATION_ADVISORY_LOCK_ID;
  const valor = Number(crudo);
  if (!Number.isInteger(valor)) {
    throw new Error(`MIGRATE_ADVISORY_LOCK_ID inválido: "${crudo}" no es un entero.`);
  }
  return valor;
}

function directorioMigraciones(): string {
  if (process.env.MIGRATIONS_DIR) {
    return path.resolve(process.env.MIGRATIONS_DIR);
  }
  const moduloActual = path.dirname(fileURLToPath(import.meta.url));
  const rutaDev = path.resolve(moduloActual, '../../migraciones');
  if (fs.existsSync(rutaDev)) {
    return rutaDev;
  }
  const rutaDist = path.resolve(moduloActual, '../../../migraciones');
  if (fs.existsSync(rutaDist)) {
    return rutaDist;
  }
  return rutaDev;
}

function normalizarSaltosDeLinea(contenido: string): string {
  return contenido.replace(/\r\n/g, '\n');
}

async function esperarCandado(cliente: PoolClient, lockId: number, timeoutMs: number): Promise<void> {
  const limite = Date.now() + timeoutMs;
  let intentos = 0;

  for (;;) {
    const resultado = await cliente.query<{ adquirido: boolean }>('SELECT pg_try_advisory_lock($1) AS adquirido', [lockId]);
    if (resultado.rows[0]?.adquirido) {
      console.log(`[MIGRATE] Advisory Lock ${lockId} adquirido.`);
      return;
    }
    if (Date.now() > limite) {
      throw new Error(
        `No se pudo adquirir el Advisory Lock ${lockId} en ${timeoutMs} ms. Otra réplica mantiene el pipeline DDL en ejecución.`,
      );
    }
    intentos += 1;
    const espera = retardoReintento({ baseMs: 250, techoMs: 3000, intento: intentos });
    console.log(`[MIGRATE] Advisory Lock ${lockId} ocupado; esperando ${espera} ms (intento ${intentos}).`);
    await esperarConJitter(espera);
  }
}

export async function ejecutarMigraciones(pool: Pool, opciones: { timeoutLockMs?: number } = {}): Promise<string[]> {
  const lockId = resolverLockId();
  const timeoutLockMs = opciones.timeoutLockMs ?? 60_000;
  const cliente = await pool.connect();
  const aplicadas: string[] = [];

  try {
    await esperarCandado(cliente, lockId, timeoutLockMs);
    await cliente.query('BEGIN');

    await cliente.query(`
      CREATE TABLE IF NOT EXISTS public.sigd_migraciones (
        id SERIAL PRIMARY KEY,
        nombre_script VARCHAR(255) NOT NULL UNIQUE,
        checksum_sha256 CHAR(64) NOT NULL,
        ejecutado_en TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    const directorio = directorioMigraciones();
    if (!fs.existsSync(directorio)) {
      throw new Error(`No existe el directorio de migraciones: ${directorio}`);
    }

    const archivos = fs
      .readdirSync(directorio)
      .filter((archivo) => archivo.endsWith('.sql'))
      .sort();

    for (const archivo of archivos) {
      const contenido = normalizarSaltosDeLinea(
        fs.readFileSync(path.join(directorio, archivo), 'utf-8'),
      );
      const checksum = crypto.createHash('sha256').update(contenido).digest('hex');

      const existentes = await cliente.query<RegistroMigracion>(
        'SELECT checksum_sha256 FROM public.sigd_migraciones WHERE nombre_script = $1',
        [archivo],
      );

      if (existentes.rowCount && existentes.rowCount > 0) {
        if (existentes.rows[0].checksum_sha256 !== checksum) {
          const compatibilidad = CHECKSUMS_MIGRACIONES_COMPATIBLES[archivo];
          const esCompatible = checksumMigracionCompatible(
            archivo,
            existentes.rows[0].checksum_sha256,
            checksum,
          );
          const reemplazo = compatibilidad?.migracionCorrectiva;
          const rutaCorrectiva = reemplazo
            ? path.join(directorio, reemplazo)
            : '';
          const checksumCorrectivo =
            reemplazo && archivos.includes(reemplazo)
              ? crypto
                  .createHash('sha256')
                  .update(
                    normalizarSaltosDeLinea(
                      fs.readFileSync(rutaCorrectiva, 'utf-8'),
                    ),
                  )
                  .digest('hex')
              : null;

          if (
            esCompatible &&
            (!reemplazo || checksumCorrectivo === compatibilidad.checksumCorrectivo)
          ) {
            console.warn(`[MIGRATE] Se reconoce el checksum histórico de ${archivo}; no se modifica el registro.`);
            if (reemplazo) {
              console.warn(`[MIGRATE] Se aplicará la migración correctiva ${reemplazo}.`);
            }
            continue;
          }

          throw new Error(
            `Error de Integridad DDL: ${archivo} fue alterado tras su ejecución. ` +
              `Checksum registrado: ${existentes.rows[0].checksum_sha256}, actual: ${checksum}`,
          );
        }
        continue;
      }

      console.log(`[MIGRATE] Aplicando migración: ${archivo}`);
      await cliente.query(contenido);
      await cliente.query('INSERT INTO public.sigd_migraciones (nombre_script, checksum_sha256) VALUES ($1, $2)', [
        archivo,
        checksum,
      ]);
      aplicadas.push(archivo);
    }

    await cliente.query('COMMIT');
    console.log(`[MIGRATE] Pipeline DDL completado. Migraciones aplicadas en esta ejecución: ${aplicadas.length}`);
    return aplicadas;
  } catch (error) {
    await cliente.query('ROLLBACK').catch(() => undefined);
    console.error('[MIGRATE] Falla crítica durante la ejecución de migraciones DDL:', error);
    throw error;
  } finally {
    await cliente
      .query('SELECT pg_advisory_unlock($1)', [lockId])
      .then(() => console.log(`[MIGRATE] Advisory Lock ${lockId} liberado.`))
      .catch((error) => console.error(`[MIGRATE] No se pudo liberar el Advisory Lock ${lockId}:`, error));
    cliente.release();
  }
}

export async function listarMigracionesAplicadas(pool: Pool): Promise<RegistroMigracion[]> {
  const resultado = await pool.query<RegistroMigracion>(
    'SELECT id, nombre_script, checksum_sha256, ejecutado_en FROM public.sigd_migraciones ORDER BY nombre_script',
  );
  return resultado.rows;
}
