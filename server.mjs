// Starts the app without Docker: `node server.mjs`. For hosts that run a Node.js app from one file,
// such as cPanel's "Setup Node.js App". Build the pages first with `npm run build`.
// Settings come from the host's environment variables, or from a file called .env next to this one.
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { register } from 'tsx/esm/api';

const here = dirname(fileURLToPath(import.meta.url));
process.chdir(here);
if (existsSync(join(here, '.env'))) process.loadEnvFile(join(here, '.env'));
process.env.NODE_ENV ??= 'production';
register();
await import(pathToFileURL(join(here, 'src/server/main.ts')).href);
