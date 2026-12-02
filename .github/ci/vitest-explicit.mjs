import { spawnSync } from "node:child_process";
import path from "node:path";

const [config, ...args] = process.argv.slice(2);
const discoveryOnly = args[0] === "--list-only";
const files = discoveryOnly ? args.slice(1) : args;
if (!config || files.length === 0 || new Set(files).size !== files.length) {
  throw new Error("Indique la configuración de Vitest y la lista exacta de suites.");
}

const vitest = path.resolve("node_modules/vitest/vitest.mjs");
const options = ["--config", config, "--configLoader", "runner"];
// filesOnly no carga suites ni ejecuta globalSetup.
const listing = spawnSync(process.execPath, [vitest, "list", ...options, ...files, "--filesOnly", "--json"], {
  encoding: "utf8",
});
if (listing.error) throw listing.error;
if (listing.stderr) process.stderr.write(listing.stderr);
if (listing.status !== 0) throw new Error(`Falló la selección de Vitest (${listing.status ?? listing.signal}).`);

const normalize = (file) => path.relative(process.cwd(), path.resolve(file)).split(path.sep).join("/");
const expected = files.map(normalize).sort();
const found = JSON.parse(listing.stdout).map(({ file }) => normalize(file)).sort();
if (JSON.stringify(found) !== JSON.stringify(expected)) {
  throw new Error(`Selección inesperada de Vitest.\nEsperada: ${expected.join(", ")}\nReal: ${found.join(", ")}`);
}
console.log(`Suites seleccionadas (${found.length}):\n${found.join("\n")}`);
if (discoveryOnly) process.exit(0);

const run = spawnSync(process.execPath, [
  vitest, "run", ...options, "--maxWorkers=1", "--no-file-parallelism", ...files,
], { stdio: "inherit" });
if (run.error) throw run.error;
process.exitCode = run.status ?? 1;
