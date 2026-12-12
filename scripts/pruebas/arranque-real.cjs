// Prueba de reutilización: exige servidores activos; no llama stop/restart ni crea datos de negocio.
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
const output = path.join(root, 'scratch/evidencias-arranque-unificado');
fs.mkdirSync(output, { recursive: true });
function snapshot() {
  const script = `$listeners=@(Get-NetTCPConnection -State Listen | Where-Object LocalPort -in @(3008,5178) | Select-Object LocalAddress,LocalPort,OwningProcess); $containers=@(); foreach($n in @('sigd-postgres-1','sigd-redis-1','sigd-minio-1')){$c=(docker inspect $n | ConvertFrom-Json)[0]; $containers+=@{name=$n;id=$c.Id;health=$c.State.Health.Status}}; @{listeners=$listeners;containers=$containers} | ConvertTo-Json -Depth 5 -Compress`;
  return JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).replace(/^\uFEFF/, ''));
}
function launch(directory) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm.cmd run dev'], { cwd: path.join(root, directory), windowsHide: true });
    let stdout = '', stderr = '';
    child.stdout.on('data', value => stdout += value);
    child.stderr.on('data', value => stderr += value);
    child.once('error', reject);
    child.once('exit', code => resolve({ directory: directory || 'raiz', code, stdout, stderr }));
  });
}
async function main() {
  const before = snapshot();
  assert.equal(before.listeners.length, 2, 'Esta prueba solo reutiliza los dos servidores encendidos');
  const { chromium } = require(path.join(root, 'scratch/e2e_runner/node_modules/@playwright/test'));
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const results = [];
  try {
    for (const directory of ['', 'frontend', 'backend']) {
      const result = await launch(directory);
      results.push(result);
      assert.equal(result.code, 0, result.stdout + result.stderr);
      assert.equal((result.stdout.match(/Navegador abierto:/g) || []).length, 1);
      assert.deepEqual(snapshot(), before, 'PID, listeners y contenedores deben conservarse');
      await page.goto('http://127.0.0.1:5178/', { waitUntil: 'networkidle' });
      await page.getByRole('heading', { name: /Sistema Integral de Gestión Documentaria/i }).waitFor();
      await page.getByLabel('Cargando SIGD', { exact: true }).waitFor({ state: 'hidden' });
      const apiStatus = await page.evaluate(async () => (await fetch('http://127.0.0.1:3008/api/v1/tramites/tipos')).status);
      assert.equal(apiStatus, 200, 'La conexión desde el navegador también debe superar CORS');
      await page.screenshot({ path: path.join(output, `${directory || 'raiz'}.png`), fullPage: true });
    }
    const concurrent = await Promise.all(['', 'frontend', 'backend'].map(launch));
    results.push(...concurrent);
    concurrent.forEach(r => assert.equal(r.code, 0, r.stdout + r.stderr));
    assert.equal(concurrent.reduce((n, r) => n + (r.stdout.match(/Navegador abierto:/g) || []).length, 0), 1, 'Una apertura de navegador por grupo concurrente');
    assert.deepEqual(snapshot(), before);
    const state = JSON.parse(fs.readFileSync(path.join(process.env.LOCALAPPDATA, 'SIGD/runtime/demo-processes.json'), 'utf8').replace(/^\uFEFF/, ''));
    assert.equal(state.backend.owned, false);
    assert.equal(state.frontend.owned, false);
    assert.equal(state.demoOmitirPago, 'true');
    fs.writeFileSync(path.join(output, 'resultados.json'), JSON.stringify({ before, after: snapshot(), results, browser: 'Portada visible en Playwright; catálogo HTTP 200', demoOmitirPago: state.demoOmitirPago }, null, 2));
    console.log('APROBADO: tres entradas, concurrencia, interfaz, API, PID/IDs constantes y servidores preexistentes no administrados.');
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
