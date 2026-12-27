import { databaseOf } from '../core/settings';
import { supabaseStorage } from '../core/supabase';
import { smtpCheck } from '../modules/emails/send';
import { layouts, openDb } from '../db/client';
import { layoutOf } from '../modules/backup/tables';
import { command, where } from './common';

// Looks whether everything can be reached. It writes to nobody and changes nothing.
await command(async (settings) => {
  console.log('The settings are complete.');
  const { db, close } = await openDb({ ...databaseOf(settings), asItIs: true });
  try {
    const layout = await layoutOf(db).catch((err: Error) => err.message);
    const missing = typeof layout === 'number' ? layouts().filter((l) => l > layout).length : 0;
    console.log(`Database: ${where(settings)} answers.${typeof layout === 'string' ? ` ${layout}` : ''}`);
    if (missing) console.log(`Database: this version of the app will change how data is kept (${missing} steps) when it starts. Make a backup first.`);
  } finally {
    await close();
  }
  if (settings.supabase) {
    await supabaseStorage(settings.supabase).check();
    console.log('Files: the bucket can be reached and is private.');
  }
  if (settings.mail) {
    await smtpCheck(settings.mail);
    console.log('Email: the account accepts the sign-in. Nothing was sent.');
  }
});
