import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/integration/domains/organicore/bloque_ghi_control_portales.spec.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    pool: 'forks',
  },
});
