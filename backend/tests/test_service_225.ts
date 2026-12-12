import { Pool } from 'pg';
import { ConsultaPublicaService } from '../src/domains/tramicore/consultaPublica.service.js';

const pool = new Pool({
  connectionString: 'postgres://postgres:postgres_password@127.0.0.1:5433/sigd_jacobo_demo',
});

async function main() {
  const service = new ConsultaPublicaService(pool);
  console.log('Llamando a consultarPorCut para EXP-2026-000225...');
  try {
    const res = await service.consultarPorCut({ cut: 'EXP-2026-000225' }, { esFuncionario: false, esTitular: true });
    console.log('EXITO! Resultado:');
    console.log(JSON.stringify(res, null, 2));
  } catch (err) {
    console.error('ERROR en consultarPorCut:', err);
  }
  await pool.end();
}

main().catch(console.error);
