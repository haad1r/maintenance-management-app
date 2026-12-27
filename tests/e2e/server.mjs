// Builds the app and starts two servers for the browser tests: one with an empty organization, one with the sample data.
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, rmSync, writeFileSync } from 'node:fs';

const tsx = 'node_modules/tsx/dist/cli.mjs';
const envFor = (dir, port) => {
  const env = { ...process.env, DATA_DIR: dir, PORT: port, BASE_URL: `http://localhost:${port}`, NODE_ENV: 'production' };
  delete env.DATABASE_URL;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return env;
};
const empty = envFor('.data/e2e', '3100');
const sample = envFor('.data/e2e-sample', '3101');

execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--logLevel', 'warn'], { stdio: 'inherit', env: empty });
const said = execFileSync(process.execPath, [tsx, 'src/server/cli/setup.ts', '--org', 'Harbor Islamic Center', '--name', 'Sam Sample', '--email', 'sam@example.com'], { env: empty, encoding: 'utf8' });
writeFileSync(`${empty.DATA_DIR}/first-link.txt`, said.match(/http\S+/)[0]);
execFileSync(process.execPath, [tsx, 'src/server/cli/seed.ts'], { env: sample, stdio: 'ignore' });

// The tests begin once the first server answers, so the one with sample data starts before it.
const servers = [sample, empty].map((env) => {
  const server = spawn(process.execPath, ['--import', 'tsx', 'src/server/main.ts'], { stdio: ['ignore', 'pipe', 'inherit'], env });
  // Kept so tests can follow the links in emails, which are only printed here.
  server.stdout.pipe(createWriteStream(`${env.DATA_DIR}/server.log`));
  return server;
});
const stop = () => servers.forEach((s) => s.kill());
for (const server of servers) server.on('exit', (code) => {
  stop();
  process.exitCode = code ?? 0;
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stop);
