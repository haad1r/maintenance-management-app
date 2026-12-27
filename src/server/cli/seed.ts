import { resolve } from 'node:path';

if (process.env.DATABASE_URL) {
  console.error('Sample data is only for trying the app on this computer, so it is never added while DATABASE_URL is set.');
  process.exit(1);
}
// Adds only what newer versions of the sample data have, for a folder made by an older one.
const onlyNew = process.argv.includes('--update');
const { openDb } = await import('../db/client');
const { SAMPLE_EMAIL, SAMPLE_PASSWORD, seedSample } = await import('./sample');
const { addRequestSamples } = await import('./sample-requests');
const { addLibrarySamples } = await import('./sample-library');
const { addStockSamples } = await import('./sample-stock');
const { addPlanningSamples } = await import('./sample-planning');
const { addReportSamples } = await import('./sample-reports');
const { addCustomerSamples } = await import('./sample-customers');
const { db, close } = await openDb({ dataDir: resolve(process.env.DATA_DIR ?? '.data', 'db') });
try {
  const now = new Date();
  if (onlyNew) {
    await addRequestSamples(db, now);
    await addLibrarySamples(db, now);
    await addStockSamples(db, now);
    await addPlanningSamples(db, now);
    await addReportSamples(db, now);
    await addCustomerSamples(db, now);
  } else await seedSample(db, now);
  console.log(`Done. Sign in with ${SAMPLE_EMAIL} and the password: ${SAMPLE_PASSWORD}`);
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await close();
}
