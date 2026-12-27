import { defineConfig } from '@playwright/test';

/** Checks over the whole app, which need it full of sample data. */
const STAGE = ['stage1.spec.ts', 'accessibility.spec.ts', 'reporting.spec.ts', 'moving-over.spec.ts', 'phones.spec.ts'];

/** Runs the built app with its own throwaway data, never the data used while developing. */
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: 'http://localhost:3100',
    channel: 'chrome',
    viewport: { width: 1504, height: 868 },
    timezoneId: 'America/New_York',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'setup', testMatch: 'sign-in.setup.ts' },
    { name: 'app', testMatch: '*.spec.ts', testIgnore: STAGE, dependencies: ['setup'], use: { storageState: 'test-results/.auth/admin.json' } },
    { name: 'stage', testMatch: STAGE, use: { baseURL: 'http://localhost:3101' } },
  ],
  webServer: { command: 'node tests/e2e/server.mjs', url: 'http://localhost:3100/signin', timeout: 120_000, reuseExistingServer: false, gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 } },
});
