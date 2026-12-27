import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';

// Someone may have renamed, deactivated or deleted the sample people since.
test('the app opens even when new sample data cannot be added', { timeout: 240_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hic-open-'));
  const env: NodeJS.ProcessEnv = { ...process.env, DATA_DIR: dir, PORT: '3190', NO_BROWSER: '1', NODE_ENV: 'production' };
  delete env.DATABASE_URL;
  // The test runner sets one of its own, which is not an address.
  delete env.BASE_URL;
  execFileSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'src/server/cli/setup.ts', '--org', 'Harbor', '--name', 'Pat Example', '--email', 'pat@example.com'], { env, stdio: 'pipe' });
  writeFileSync(join(dir, 'ready'), '3');
  const app = spawn(process.execPath, ['scripts/open.mjs'], { env });
  let said = '';
  app.stdout.on('data', (d) => (said += d));
  app.stderr.on('data', (d) => (said += d));
  const ended = new Promise((done) => app.on('exit', done));
  try {
    await Promise.race([ended, expect.poll(() => said, { timeout: 200_000, interval: 300 }).toContain('The app is open at')]);
    expect(said).toContain('The app is open at');
    expect(said).toContain('What you entered is still there');
    // Tried again next time.
    expect(readFileSync(join(dir, 'ready'), 'utf8')).toBe('3');
  } finally {
    // The server is a program of its own, started by the one above.
    if (app.exitCode === null) {
      if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' });
      else app.kill('SIGINT');
      await ended;
    }
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
});
