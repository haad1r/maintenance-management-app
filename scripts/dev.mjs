// Runs the server and the web app together; stopping one stops both.
import { spawn } from 'node:child_process';

const run = (script, ...args) => spawn(process.execPath, [script, ...args], { stdio: 'inherit' });
const children = [
  run('node_modules/tsx/dist/cli.mjs', 'watch', 'src/server/main.ts'),
  run('node_modules/vite/bin/vite.js'),
];
const stop = () => {
  for (const c of children) c.kill();
};
for (const c of children) c.on('exit', stop);
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
