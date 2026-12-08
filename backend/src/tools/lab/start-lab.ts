import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargarYValidarEntornoLab } from './envLab.js';

const __archivo = fileURLToPath(import.meta.url);
const __dir = path.dirname(__archivo);

/**
 * Arranca el servidor backend + Vite frontend estrictamente en modo laboratorio
 * usando backend/.env.lab y frontend/.env.lab (puertos 3001 / 5174), validando
 * antes el guardia de aislamiento.
 */
function iniciarLaboratorio(): void {
  const cfg = cargarYValidarEntornoLab({ exigirPuertosLab: true });
  console.log(
    `[LAB_START] Aislamiento verificado -> DB=${cfg.databaseName} | Buckets=${cfg.s3BucketExpedientes},${cfg.s3BucketDocumentos} | Redis=/${cfg.redisDb} | SMTP=${cfg.smtpHost}:${cfg.smtpPort}`,
  );

  const backendRoot = path.resolve(__dir, '../../..');
  const serverTs = path.resolve(backendRoot, 'src/server.ts');
  const tsxBin = path.resolve(backendRoot, 'node_modules/tsx/dist/cli.mjs');

  const child = spawn(process.execPath, [tsxBin, serverTs], {
    cwd: backendRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      SIGD_ENV_FILE: '.env.lab',
      SIGD_LAB_MODE: 'true',
    },
  });

  const reenviarSenal = (senal: NodeJS.Signals) => {
    child.kill(senal);
  };
  process.on('SIGINT', () => reenviarSenal('SIGINT'));
  process.on('SIGTERM', () => reenviarSenal('SIGTERM'));

  child.on('exit', (code) => {
    process.exit(code ?? 0);
  });
}

iniciarLaboratorio();
