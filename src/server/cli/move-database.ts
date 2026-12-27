import { resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { openDb } from '../db/client';
import { users } from '../db/schema/auth';
import { copyDatabase } from '../modules/backup/service';
import { command, where, words } from './common';

// The data on this computer is only read. It stays as it is.
await command(async (settings) => {
  if (!settings.databaseUrl) throw new Error('Say where to copy to: add --live, and fill in .env.live. See docs/going-live.md.');
  const folder = resolve(words()[0] ?? '.data');
  const from = await openDb({ dataDir: resolve(folder, 'db') });
  try {
    if ((await from.db.$count(users, eq(users.email, 'sam@example.com'))) > 0 && !process.argv.includes('--sample')) {
      throw new Error(`${folder} holds the invented sample data, so it was not copied. To try things out with it on a trial database, add --sample.`);
    }
    const to = await openDb({ url: settings.databaseUrl });
    try {
      console.log(`Copying ${folder} to ${where(settings)}...`);
      const counts = await copyDatabase(from.db, to.db);
      for (const [table, n] of counts) if (n) console.log(`  ${table}: ${n}`);
      console.log('Done, and every count was checked. Now copy the pictures and files with: npm run move-files -- --live');
    } finally {
      await to.close();
    }
  } finally {
    await from.close();
  }
});
