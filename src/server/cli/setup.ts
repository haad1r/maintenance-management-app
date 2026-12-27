import { parseArgs } from 'node:util';
import { databaseOf } from '../core/settings';
import { openDb } from '../db/client';
import { setupFirstOrganization } from '../modules/auth/setup';
import { command } from './common';

const { values } = parseArgs({ options: { org: { type: 'string' }, name: { type: 'string' }, email: { type: 'string' }, live: { type: 'boolean' } } });
if (!values.org || !values.name || !values.email?.includes('@')) {
  console.error('Usage: npm run setup -- --org "Organization name" --name "Your name" --email you@example.com');
  process.exit(1);
}
const { org, name, email } = { org: values.org, name: values.name, email: values.email };
await command(async (settings) => {
  const { db, close } = await openDb(databaseOf(settings));
  try {
    const link = await setupFirstOrganization(db, { org, name, email }, { baseUrl: settings.baseUrl, now: new Date() });
    console.log(`Done. Open this link within 24 hours to choose your password:\n\n${link}\n`);
  } finally {
    await close();
  }
});
