import 'dotenv/config';
import { crearPool } from '../src/database.js';
import { obtenerAutorizacionCuenta } from '../src/core/auth/auth.guard.js';
import { listarContextosDisponibles } from '../src/core/auth/contexto.service.js';

async function main() {
  const pool = crearPool(process.env.DATABASE_URL!);
  const usuario = (await pool.query("SELECT id_usuario FROM sigd_auth.cuenta_usuario WHERE usuario = 'ventanilla.demo'")).rows[0];
  console.log('Usuario:', usuario);
  try {
    const auth = await obtenerAutorizacionCuenta(pool, usuario.id_usuario);
    console.log('Autorización:', auth);
  } catch (e) {
    console.error('Error en obtenerAutorizacionCuenta:', e);
  }

  try {
    const ctx = await listarContextosDisponibles(pool, usuario.id_usuario);
    console.log('Contextos:', ctx);
  } catch (e) {
    console.error('Error en listarContextosDisponibles:', e);
  }

  await pool.end();
}

main().catch(console.error);
