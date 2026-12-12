import path from 'path';
import dotenv from 'dotenv';
dotenv.config();
dotenv.config({ path: path.resolve(process.cwd(), 'backend/.env') });
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

import pkg from 'pg';
const { Pool } = pkg;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgres://postgres:postgres_password@127.0.0.1:5433/sigd_jacobo_demo',
});

async function main() {
  const users = await pool.query(`
    SELECT id_usuario, correo, usuario, password_hash, activo
    FROM sigd_auth.cuenta_usuario
    WHERE correo LIKE '%demo%' OR correo = 'omar1746583@gmail.com'
  `);
  console.table(users.rows.map(u => ({
    correo: u.correo,
    usuario: u.usuario,
    activo: u.activo,
    hash_type: u.password_hash ? (u.password_hash.startsWith('$2') ? 'bcrypt' : (u.password_hash.startsWith('$argon2') ? 'argon2' : 'other')) : 'NULL',
    hash_val: u.password_hash ? u.password_hash.substring(0, 20) + '...' : 'NULL'
  })));

  await pool.end();
}

main().catch(console.error);
