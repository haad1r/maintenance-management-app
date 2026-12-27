import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const alias = { '@shared': fileURLToPath(new URL('./src/shared', import.meta.url)) };

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: { name: 'server', environment: 'node', include: ['tests/server/**/*.test.ts'], testTimeout: 30_000, hookTimeout: 60_000 },
      },
      {
        plugins: [react()],
        resolve: { alias },
        test: { name: 'web', environment: 'jsdom', include: ['tests/web/**/*.test.tsx'], testTimeout: 15_000 },
      },
    ],
  },
});
