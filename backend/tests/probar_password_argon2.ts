import path from 'node:path';
import dotenv from 'dotenv';
import pkg from 'pg';
import argon2 from 'argon2';

dotenv.config();
dotenv.config({ path: path.resolve(process.cwd(), 'backend/.env') });
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const { Pool } = pkg;

function obtenerDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('Defina DATABASE_URL en backend/.env o en el entorno antes de ejecutar este script.');
  }
  return url;
}

function cargarCuentasDesdeEntorno(): Array<{ correo: string; pass: string }> {
  const jsonEnv = process.env.SIGD_VERIFY_ACCOUNTS_JSON;
  if (jsonEnv) {
    const parsed = JSON.parse(jsonEnv);
    if (!Array.isArray(parsed)) {
      throw new Error('SIGD_VERIFY_ACCOUNTS_JSON debe ser un arreglo JSON de { correo, pass }.');
    }
    return parsed.filter((x) => typeof x?.correo === 'string' && typeof x?.pass === 'string');
  }
  if (process.env.VERIFY_CORREO && process.env.VERIFY_PASSWORD) {
    return [{ correo: process.env.VERIFY_CORREO, pass: process.env.VERIFY_PASSWORD }];
  }
  throw new Error(
    'Defina SIGD_VERIFY_ACCOUNTS_JSON o VERIFY_CORREO + VERIFY_PASSWORD en variables de entorno; no se almacenan contraseñas en código.'
  );
}

async function main() {
  const users = cargarCuentasDesdeEntorno();
  const pool = new Pool({ connectionString: obtenerDatabaseUrl() });

  try {
    for (const u of users) {
      const res = await pool.query(
        'SELECT usuario, correo, password_hash FROM sigd_auth.cuenta_usuario WHERE correo = $1',
        [u.correo]
      );
      if (res.rows[0]) {
        const match = await argon2.verify(res.rows[0].password_hash, u.pass);
        console.log(`[${res.rows[0].usuario} / ${u.correo}] -> Password válida: ${match}`);
      } else {
        console.log(`[${u.correo}] -> Usuario no encontrado en BD`);
      }
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
