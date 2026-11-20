import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'tests/integration/**/*.test.ts',
      'tests/unit/domains/corelink/outbox.spec.ts',
    ],
    globalSetup: ['./tests/setup/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    pool: 'forks',
    env: {
      ALLOW_HEADER_IDENTITY: 'true',
    },
  },
});
