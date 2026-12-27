import { readFileSync, rmSync, writeFileSync } from 'node:fs';

function isRunning(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // It runs, but belongs to someone else.
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Two programs in one database folder would damage it. Returns what gives the folder back. */
export function holdFolder(dir: string): () => void {
  const file = `${dir}.lock`;
  const take = () => writeFileSync(file, String(process.pid), { flag: 'wx' });
  try {
    take();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    const holder = Number(readFileSync(file, 'utf8'));
    if (isRunning(holder)) throw new Error(`The data in ${dir} is in use by the app, which runs as process ${holder}. Stop the app first. If it is not running, delete the file ${file}.`);
    // Left behind by a program that was stopped in the middle.
    rmSync(file, { force: true });
    take();
  }
  return () => rmSync(file, { force: true });
}
