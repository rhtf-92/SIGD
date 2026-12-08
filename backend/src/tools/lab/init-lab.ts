import { cargarYValidarEntornoLab } from './envLab.js';
import { resetearInfraestructuraLab } from './reset-lab.js';
import { ejecutarSeedOrganizacionalLab } from './seed-lab-isolated.js';
import { ejecutarSeedDocumentalLab } from './seed-lab-docs.js';
import { crearPool } from '../../database.js';

/**
 * Inicializa o reinicia por completo el laboratorio SIGD aislado:
 * 1) Valida guardia estricto de aislamiento.
 * 2) Recrea BD sigd_lab + buckets MinIO lab + Redis DB 2 + .lab-storage + Mailpit.
 * 3) Ejecuta migraciones canónicas M01–M61.
 * 4) Ejecuta seed organizacional/usuarios sintéticos [LABORATORIO].
 * 5) Crea casos documentales sintéticos iniciales (sin numeración ni firmas oficiales).
 */
export async function inicializarLaboratorioCompleto(): Promise<void> {
  cargarYValidarEntornoLab();
  await resetearInfraestructuraLab({ soloInfra: false });

  const pool = crearPool(process.env.DATABASE_URL!);
  try {
    await ejecutarSeedOrganizacionalLab(pool);
    await ejecutarSeedDocumentalLab(pool);
    console.log('[INIT_LAB] Laboratorio RBAC-01 completamente inicializado y aislado.');
  } finally {
    await pool.end();
  }
}

const esDirecto =
  process.argv[1]?.endsWith('init-lab.ts') || process.argv[1]?.endsWith('init-lab.js');

if (esDirecto) {
  inicializarLaboratorioCompleto().catch((err) => {
    console.error('[INIT_LAB] Abortado:', err);
    process.exit(1);
  });
}
