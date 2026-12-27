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
    // NFR-MNT-002: coverage gate on business rules (leave, attendance, payroll, permissions). `npm run test:coverage`.
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'json-summary'],
      reportsDirectory: './coverage',
      include: ['src/modules/leave/**', 'src/modules/attendance/**', 'src/modules/payroll/**', 'src/modules/rbac/**', 'src/packs/**', 'src/modules/approvals/**'],
      exclude: ['src/packs/in/reference-engine.ts'],
      thresholds: { lines: 80 },
    },
    hookTimeout: 120_000,
  },
});
