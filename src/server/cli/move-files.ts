import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { filesDir, isKey } from '../core/storage';
import { supabaseStorage } from '../core/supabase';
import { command, words } from './common';

// Can be run again: what is there already with the same size is passed over.
await command(async (settings) => {
  if (!settings.supabase) throw new Error('Say where to copy to: add --live, and fill in the SUPABASE_ settings in .env.live. See docs/going-live.md.');
  const dir = filesDir(resolve(words()[0] ?? '.data'));
  const storage = supabaseStorage(settings.supabase);
  await storage.check();
  const names = (await readdir(dir).catch(() => [])).filter(isKey);
  console.log(`Copying ${names.length} files from ${dir}...`);
  let copied = 0;
  for (const [n, name] of names.entries()) {
    const data = await readFile(join(dir, name));
    if ((await storage.sizeOf(name)) !== data.length) {
      // What kind of file it is, is kept in the database.
      await storage.put(name, data, 'application/octet-stream');
      copied++;
    }
    if ((n + 1) % 100 === 0) console.log(`  ${n + 1} of ${names.length}`);
  }
  console.log(`Done. ${copied} were copied, and ${names.length - copied} were there already.`);
});
