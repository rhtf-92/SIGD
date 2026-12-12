// Ejecuta el código TypeScript real con adaptadores en memoria; nunca abre sockets ni procesos.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const ts = require('../../backend/node_modules/typescript');
const file = path.resolve(__dirname, '../../scratch/serve_demo.ts');
const root = path.resolve(path.dirname(file), '..');
const source = fs.readFileSync(file, 'utf8').replace('fileURLToPath(import.meta.url)', JSON.stringify(file));
const javascript = ts.transpileModule(source, { compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
async function run(args, overrides = {}, storedFlag = 'true') {
  const spawned = [], writes = [], queries = [], ports = [], errors = [];
  const config = { DATABASE_URL: 'postgres://sigd_jacobo_user:fixture@127.0.0.1:5433/sigd_jacobo_demo', SIGD_SAFE_BOOT: 'false', VITE_AUTOSTART: 'false', MIGRATE_ON_BOOT: 'false', OUTBOX_WORKER_ENABLED: 'true', PORT: '3008', HOST: '127.0.0.1', REDIS_URL: 'redis://127.0.0.1:6379/1', S3_ENDPOINT: 'http://127.0.0.1:9000', S3_BUCKET: 'sigd-sandbox-e2e', ...overrides };
  const adapters = {
    dotenv: { parse: () => config },
    pg: { Client: class { async connect() {} async end() {} async query(sql) { queries.push(sql); return { rows: [{ db: 'sigd_jacobo_demo', username: 'sigd_jacobo_user', rolsuper: false, rolcreatedb: false, rolcreaterole: false }] }; } } },
    ioredis: class { async connect() {} async ping() { return 'PONG'; } disconnect() {} },
    '@aws-sdk/client-s3': { S3Client: class { async send() {} destroy() {} }, HeadBucketCommand: class {} },
  };
  const fakeProcess = { argv: ['node', file, ...args], env: { LOCALAPPDATA: 'C:/fixture', SIGD_START_ID: 'nonce-aislado' }, execPath: 'node.exe', exitCode: 0 };
  const fakeFs = {
    readFileSync: name => name.endsWith('demo-processes.json') ? JSON.stringify({ root, demoOmitirPago: storedFlag }) : '',
    existsSync: () => true, mkdirSync: () => {}, openSync: () => 123, closeSync: () => {},
    writeFileSync: (name, contents) => writes.push({ name, contents: JSON.parse(contents) }),
  };
  const fakeChild = {
    execFileSync: () => 'B_JACOBO',
    spawn(command, argv, options) { spawned.push({ command, argv, options }); const child = new EventEmitter(); child.pid = 80000; child.unref = () => {}; queueMicrotask(() => child.emit('spawn')); return child; },
  };
  const fakeNet = { createServer() { return { once() {}, listen(port, host, ready) { ports.push({ port, host }); ready(); }, close(done) { done(); } }; } };
  const context = { URL, exports: {}, process: fakeProcess, console: { log() {}, error: message => errors.push(message) }, require(name) {
    if (name === 'node:fs') return fakeFs;
    if (name === 'node:child_process') return fakeChild;
    if (name === 'node:net') return fakeNet;
    if (name === 'node:module') return { createRequire: () => name => adapters[name] };
    return require(name);
  } };
  vm.runInNewContext(javascript, context, { filename: file });
  await new Promise(resolve => setImmediate(resolve));
  return { spawned, writes, queries, ports, errors, exitCode: fakeProcess.exitCode };
}
test('preflight solo lectura, sin procesos ni listeners ni archivos', async () => {
  const r = await run(['--check']);
  assert.equal(r.exitCode, 0, r.errors.join(';')); assert.equal(r.spawned.length, 0); assert.equal(r.ports.length, 0); assert.equal(r.writes.length, 0);
  r.queries.forEach(sql => assert.match(sql, /^(BEGIN READ ONLY|SELECT |ROLLBACK)/));
});
for (const [component, script, port] of [['backend', 'dev:api', 3008], ['frontend', 'dev:ui', 5178]]) {
  test(`${component}: npm interno, supervisor desacoplado y pago preservado`, async () => {
    const r = await run([`--${component}`]);
    assert.equal(r.exitCode, 0, r.errors.join(';')); assert.equal(r.spawned.length, 1); assert.equal(r.ports.length, 1); assert.equal(r.ports[0].port, port);
    assert.match(r.spawned[0].argv[3], new RegExp(`npm.cmd run ${script}`));
    assert.equal(r.spawned[0].options.env.SIGD_DEMO_OMITIR_PAGO, 'true');
    assert.equal(r.spawned[0].options.env.MIGRATE_ON_BOOT, 'false');
    assert.equal(r.spawned[0].options.env.BROWSER, 'none');
    assert.equal(r.spawned[0].options.detached, true);
    assert.equal(r.writes[0].contents.nonce, 'nonce-aislado');
  });
}
test('rechaza otra base y migraciones automáticas antes de lanzar', async () => {
  for (const overrides of [{ DATABASE_URL: 'postgres://fixture@127.0.0.1:5433/sigd_prueba' }, { MIGRATE_ON_BOOT: 'true' }]) {
    const r = await run(['--backend'], overrides);
    assert.equal(r.exitCode, 1); assert.equal(r.spawned.length, 0); assert.equal(r.queries.length, 0);
  }
});
test('rechaza cambios del valor económico verificado', async () => {
  const r = await run(['--backend'], { SIGD_DEMO_OMITIR_PAGO: 'false' });
  assert.equal(r.exitCode, 1); assert.equal(r.spawned.length, 0);
});
