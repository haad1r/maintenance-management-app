import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { readSettings } from '../../src/server/core/settings';

// The commands of the guide, started as a person starts them.
const dir = mkdtempSync(join(tmpdir(), 'hic-commands-'));
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
function run(name: string, args: string[] = [], folder = 'one') {
  const env: NodeJS.ProcessEnv = { ...process.env, DATA_DIR: join(dir, folder), NODE_ENV: 'development' };
  for (const k of ['DATABASE_URL', 'BASE_URL', 'BACKUP_DIR']) delete env[k];
  const { status, stdout, stderr } = spawnSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', `src/server/cli/${name}.ts`, ...args], { env, encoding: 'utf8' });
  return { status, said: stdout + stderr };
}

test('the secrets it makes are accepted', { timeout: 60_000 }, () => {
  const { status, said } = run('secret');
  expect(status).toBe(0);
  const made = Object.fromEntries(said.trim().split(/\r?\n/).map((l) => l.split(/=(.*)/s).slice(0, 2))) as Record<string, string>;
  expect(Object.keys(made)).toEqual(['SESSION_SECRET', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY']);
  expect(readSettings({ ...made, DATABASE_URL: 'postgresql://u:p@db.example.org:5432/x', BASE_URL: 'https://m.example.org' }).problems).toEqual([]);
});

test('set up, check, back up and put back', { timeout: 240_000 }, () => {
  expect(run('setup', ['--org', 'Harbor', '--name', 'Pat Example', '--email', 'pat@example.com'])).toMatchObject({ status: 0, said: expect.stringMatching(/http\S+/) });
  expect(run('check')).toMatchObject({ status: 0, said: expect.stringContaining('answers') });
  const kept = join(dir, 'kept');
  expect(run('backup', [kept])).toMatchObject({ status: 0, said: expect.stringContaining('Done') });
  const file = join(kept, readdirSync(kept)[0]!);
  expect(run('restore', [file], 'two')).toMatchObject({ status: 0 });
  expect(run('restore', [file], 'two')).toMatchObject({ status: 1, said: expect.stringContaining('is not empty') });
  // These need a live database, and say so.
  for (const name of ['move-database', 'move-files']) expect(run(name)).toMatchObject({ status: 1, said: expect.stringMatching(/live/) });
});
