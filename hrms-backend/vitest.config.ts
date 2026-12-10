import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: ['./tests/global-setup.ts'],
    env: {
      NODE_ENV: 'test',
      STORAGE_DIR: './storage-test',
      DATABASE_URL: 'postgresql://hrms:hrms_dev_password@127.0.0.1:5544/hrms_test?connection_limit=5',
    },
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
