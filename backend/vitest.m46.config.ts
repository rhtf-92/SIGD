import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/integration/domains/organicore/asignaciones_responsabilidades_m46.integration.spec.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    pool: 'forks',
  },
});
