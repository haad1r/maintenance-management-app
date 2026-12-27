// Behind "Start HIC.cmd": starts the app with the sample data and opens it in the browser.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

/** Raised whenever the sample data gains something. */
const SAMPLE = '7';
const port = process.env.PORT ?? '5173';
const url = `http://localhost:${port}`;
const dir = process.env.DATA_DIR ?? '.data/sample';
const env = { ...process.env, DATA_DIR: dir, PORT: port, BASE_URL: url, NODE_ENV: 'production' };
// This never touches a live database.
delete env.DATABASE_URL;

const show = () => process.env.NO_BROWSER || spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore' });
const answers = () => fetch(`${url}/api/v1/me`).then((r) => r.status === 401, () => false);
const node = (...args) => execFileSync(process.execPath, args, { stdio: ['ignore', 'ignore', 'inherit'], env });

if (await answers()) {
  console.log('The app is already running. Opening it in your browser.');
  show();
} else {
  if (!existsSync('node_modules')) throw new Error('The app is not installed yet. See "First time" in README.md.');
  console.log('Getting the app ready...');
  node('node_modules/vite/bin/vite.js', 'build', '--logLevel', 'error');
  // Written last, so that sample data interrupted half way is made again.
  const ready = `${dir}/ready`;
  if (!existsSync(ready)) {
    console.log('Adding the sample data. This happens only once and can take a minute...');
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    node('node_modules/tsx/dist/cli.mjs', 'src/server/cli/seed.ts');
    writeFileSync(ready, SAMPLE);
  } else if (readFileSync(ready, 'utf8') !== SAMPLE) {
    console.log('Adding the new sample data. What you entered stays as it is...');
    // It needs the sample people, who may have been changed or removed since. The app works without it.
    try {
      node('node_modules/tsx/dist/cli.mjs', 'src/server/cli/seed.ts', '--update');
      writeFileSync(ready, SAMPLE);
    } catch {
      console.log('Not all of the new sample data could be added. What you entered is still there, and the app opens without it.');
    }
  }
  const server = spawn(process.execPath, ['--import', 'tsx', 'src/server/main.ts'], { stdio: 'inherit', env });
  server.on('exit', (code) => process.exit(code ?? 0));
  process.on('SIGINT', () => {});
  while (!(await answers())) await new Promise((r) => setTimeout(r, 500));
  console.log(`\nThe app is open at ${url}\n\n  Email:     sam@example.com\n  Password:  sample password\n\nKeep this window open while you use it. Close it to stop the app.\n`);
  show();
}
