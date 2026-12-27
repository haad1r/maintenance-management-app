import { resolve } from 'node:path';
import { systemClock } from '../core/clock';
import { databaseOf } from '../core/settings';
import { storageFor } from '../core/storage';
import { openDb } from '../db/client';
import { makeBackup } from '../modules/backup/service';
import { command, where, words } from './common';

await command(async (settings) => {
  // As it is: this is also made right before an update, with the new version already on this computer.
  const { db, close } = await openDb({ ...databaseOf(settings), asItIs: true });
  try {
    const dir = resolve(words()[0] ?? settings.backups?.dir ?? 'backups');
    console.log(`Making a backup of ${where(settings)}...`);
    const { path, rows, files, missing } = await makeBackup({ db, storage: storageFor(settings), clock: systemClock }, dir);
    console.log(`Done: ${path}\n${rows} rows and ${files} files are in it.`);
    if (missing) console.log(`${missing} files are named in the app but could not be found, so they are not in it.`);
    console.log('It holds everything the app knows, including names, contacts and encrypted passwords. Keep it somewhere private.');
  } finally {
    await close();
  }
});
