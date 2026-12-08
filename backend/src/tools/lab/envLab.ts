import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validarAislamientoLaboratorio, type ConfiguracionAislamientoLab } from './labIsolationGuard.js';

const __archivo = fileURLToPath(import.meta.url);
const __dir = path.dirname(__archivo);

export function resolverRutaEnvLab(): string {
  const backendRoot = path.resolve(__dir, '../../..');
  const explicito = (process.env.SIGD_ENV_FILE ?? '').trim();
  if (explicito) {
    return path.isAbsolute(explicito) ? explicito : path.resolve(backendRoot, explicito);
  }
  return path.resolve(backendRoot, '.env.lab');
}

/**
 * Carga exclusivamente el archivo de entorno del laboratorio (nunca backend/.env)
 * y ejecuta la validación estricta de aislamiento antes de abrir conexiones.
 */
export function cargarYValidarEntornoLab(opciones?: { exigirPuertosLab?: boolean }): ConfiguracionAislamientoLab {
  const rutaEnv = resolverRutaEnvLab();
  if (!fs.existsSync(rutaEnv)) {
    throw new Error(
      `[LAB_ENV] No existe el archivo de entorno de laboratorio '${rutaEnv}'. Copie '.env.lab.example' a '.env.lab'.`,
    );
  }

  const parsed = dotenv.parse(fs.readFileSync(rutaEnv, 'utf8'));
  for (const [k, v] of Object.entries(parsed)) {
    process.env[k] = v;
  }

  // Asegurar que MEMORANDO_STORAGE_DIR y MIGRATIONS_DIR relativas se resuelvan respecto a backend/
  const backendRoot = path.resolve(__dir, '../../..');
  if (process.env.MEMORANDO_STORAGE_DIR && !path.isAbsolute(process.env.MEMORANDO_STORAGE_DIR)) {
    process.env.MEMORANDO_STORAGE_DIR = path.resolve(backendRoot, process.env.MEMORANDO_STORAGE_DIR);
  }
  if (process.env.MIGRATIONS_DIR && !path.isAbsolute(process.env.MIGRATIONS_DIR)) {
    process.env.MIGRATIONS_DIR = path.resolve(backendRoot, process.env.MIGRATIONS_DIR);
  }

  return validarAislamientoLaboratorio(process.env, opciones);
}
