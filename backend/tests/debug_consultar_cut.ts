import { Pool } from 'pg';
import { ConsultaPublicaService } from '../src/domains/tramicore/consultaPublica.service.js';

const pool = new Pool({ connectionString: 'postgres://postgres:postgres_password@127.0.0.1:5433/sigd_jacobo_demo' });

async function main() {
  const service = new ConsultaPublicaService(pool);
  try {
    const res = await service.consultarPorCut({ cut: 'EXP-2026-000211' }, { esFuncionario: true, esTitular: false });
    console.log('EXITO:', res);
  } catch (err) {
    console.error('ERROR EN consultarPorCut:', err);
  } finally {
    await pool.end();
  }
}

main();
