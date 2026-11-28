import { defineConfig } from 'vitest/config';

// Ejecución focalizada de TramiCore con el mismo aislamiento y DDL real que E2E.
export default defineConfig({
  test: {
    include: ['tests/e2e/domains/tramicore/**/*.test.ts'],
    globalSetup: ['./tests/setup/e2e-global-setup.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    pool: 'forks',
    env: {
      AUTH_JWT_SECRET: 'sigd-e2e-only-secret-not-for-production-2026',
      REDIS_URL: '',
    },
  },
});
