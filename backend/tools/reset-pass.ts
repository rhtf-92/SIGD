import 'dotenv/config';
import pg from 'pg';
import { Argon2Service } from '../src/domains/identicore/argon2.service.ts';
const lista = [['docente','Docente2026!'],['mesapartes','MesaPartes2026!'],['estudiante','Estudiante2026!']];
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
for (const [u, p] of lista) {
  const h = await Argon2Service.hash(p);
  const r = await pool.query('UPDATE sigd_auth.cuenta_usuario SET password_hash=$1, activo=TRUE, debe_cambiar_password=FALSE WHERE usuario=$2', [h, u]);
  console.log(u, 'actualizado:', r.rowCount);
}
await pool.end();
