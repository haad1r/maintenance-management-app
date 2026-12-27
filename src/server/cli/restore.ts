import { databaseOf } from '../core/settings';
import { storageFor } from '../core/storage';
import { restoreBackup } from '../modules/backup/service';
import { command, where, words } from './common';

await command(async (settings) => {
  const [path] = words();
  if (!path) throw new Error('Say which backup to restore, such as:\n  npm run restore -- backups/hic-2026-12-18T033000Z.hicbackup');
  console.log(`Restoring into ${where(settings)}...`);
  const { rows, files, missing, at } = await restoreBackup(path, databaseOf(settings), storageFor(settings));
  console.log(`Done. ${rows} rows and ${files} files are as they were on ${new Date(at).toLocaleString('en-US')}.`);
  if (missing) console.log(`${missing} files could not be found when this backup was made.`);
  console.log('Everyone signs in again with the password they had. Webhooks are paused, and emails that were still waiting are not sent. Switch webhooks on again under Settings, Integrations.');
});
