import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export interface MailSettings {
  host: string;
  port: number;
  user: string;
  password: string;
  from: string;
  /** When set, only these addresses and domains are really written to. */
  onlyTo: string[];
}
export interface SupabaseSettings {
  url: string;
  key: string;
  bucket: string;
}
export interface Settings {
  /** Used by real people, as opposed to on one's own computer. */
  live: boolean;
  dataDir: string;
  databaseUrl: string | null;
  port: number;
  host: string;
  baseUrl: string;
  sessionSecret: string | null;
  trustedProxies: string;
  mail: MailSettings | null;
  supabase: SupabaseSettings | null;
  backups: { dir: string; keep: number } | null;
}

const LIVE_FILE = '.env.live';

/**
 * Settings of the live app are kept apart, so that nobody reaches it by accident while trying something.
 * Only a command that ends in `--live` reads them.
 */
export function readLiveFile(argv = process.argv): boolean {
  if (!argv.includes('--live')) return false;
  if (!existsSync(LIVE_FILE)) throw new Error(`There is no file called ${LIVE_FILE} in this folder. See docs/going-live.md.`);
  process.loadEnvFile(LIVE_FILE);
  if (!process.env.DATABASE_URL) throw new Error(`DATABASE_URL is missing in ${LIVE_FILE}.`);
  return true;
}

const isAddress = (s: string) => /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(s);
const isLocal = (host: string) => ['localhost', '127.0.0.1', '[::1]'].includes(host);

/** Reads every setting, and says in plain words what is missing or wrong. */
export function readSettings(env: NodeJS.ProcessEnv = process.env): { settings: Settings; problems: string[]; warnings: string[] } {
  const problems: string[] = [];
  const warnings: string[] = [];
  const get = (name: string) => env[name]?.trim() || null;
  const databaseUrl = get('DATABASE_URL');
  const live = databaseUrl !== null;
  const number = (name: string, usual: number, most: number) => {
    const text = get(name);
    const n = text === null ? usual : Number(text);
    if (Number.isInteger(n) && n > 0 && n <= most) return n;
    problems.push(`${name} must be a whole number from 1 to ${most}.`);
    return usual;
  };
  /** Settings that only make sense together. */
  const together = (what: string, names: string[]): boolean => {
    const missing = names.filter((n) => !get(n));
    if (missing.length === names.length) return false;
    if (missing.length) problems.push(`${what} needs ${missing.join(' and ')} too. Fill in all of ${names.join(', ')}, or none of them.`);
    return !missing.length;
  };

  const baseUrl = get('BASE_URL') ?? 'http://localhost:5173';
  const address = URL.canParse(baseUrl) ? new URL(baseUrl) : null;
  if (!address || address.origin !== baseUrl) problems.push('BASE_URL must be only the address of the app, such as https://maintenance.example.org, in lower case and without anything after it, not even a slash.');

  if (databaseUrl) {
    const db = URL.canParse(databaseUrl) ? new URL(databaseUrl) : null;
    if (!db || !/^postgres(ql)?:$/.test(db.protocol)) problems.push('DATABASE_URL must be the connection string of the database. It begins with postgresql:// . Special characters in its password must be percent-encoded.');
    else if (db.port === '6543') problems.push('DATABASE_URL uses port 6543, the "Transaction pooler", which does not suit this app. Copy the "Session pooler" address instead, which uses port 5432.');
    if (!get('BASE_URL')) problems.push('BASE_URL is missing. It is the address people will open, such as https://maintenance.example.org.');
    else if (address && address.protocol !== 'https:' && !isLocal(address.hostname)) problems.push('BASE_URL must begin with https://, so that passwords are not sent in the open.');
    const secret = get('SESSION_SECRET');
    if (!secret) problems.push('SESSION_SECRET is missing. It is a long random text that protects sign-ins. "npm run secret" makes one.');
    else if (secret.length < 32) problems.push('SESSION_SECRET is too short. Use at least 32 random characters. "npm run secret" makes one.');
    if (address?.protocol === 'https:' && !get('TRUSTED_PROXIES')) warnings.push('TRUSTED_PROXIES is not set. Behind a web host, everyone then seems to come from one address and shares the same limits. For most hosts the value is: uniquelocal');
  }

  const supabase = together('Keeping files in Supabase', ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'SUPABASE_BUCKET']);
  const files = get('SUPABASE_URL');
  if (files && !(URL.canParse(files) && new URL(files).protocol === 'https:')) problems.push('SUPABASE_URL must be an address such as https://abcdefgh.supabase.co.');
  if (get('SUPABASE_BUCKET') && !/^[\w.-]+$/.test(get('SUPABASE_BUCKET')!)) problems.push('SUPABASE_BUCKET may hold only letters, digits, dots, dashes and underscores.');
  if (live && !files) warnings.push('Files are kept on the disk of this server. Many web hosts empty that disk at every update. Set the SUPABASE_ settings, or make sure that DATA_DIR is on a disk that stays.');

  const mail = together('Sending email', ['SMTP_HOST', 'EMAIL_FROM', 'SMTP_USER', 'SMTP_PASSWORD']);
  const from = get('EMAIL_FROM') ?? '';
  if (from && !isAddress(/<([^<>]+)>$/.exec(from)?.[1] ?? from)) problems.push('EMAIL_FROM must be an email address, such as maintenance@example.org or Maintenance <maintenance@example.org>.');
  const onlyTo = (get('EMAIL_ONLY_TO') ?? '').toLowerCase().split(',').map((s) => s.trim().replace(/^@/, '')).filter(Boolean);
  if (live && !mail) warnings.push('Email is not set up. Invitations, password resets and notices are written down but not sent.');
  if (mail && onlyTo.length) warnings.push(`Emails go only to ${onlyTo.join(', ')}. Remove EMAIL_ONLY_TO to write to everyone.`);

  if (together('Sending notices to phones', ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY'])) {
    if (!/^[\w-]{87}$/.test(get('VAPID_PUBLIC_KEY')!) || !/^[\w-]{43}$/.test(get('VAPID_PRIVATE_KEY')!)) problems.push('VAPID_PUBLIC_KEY or VAPID_PRIVATE_KEY is not complete. Copy both again as "npm run secret" printed them.');
  }
  if (get('VAPID_SUBJECT') && !/^(mailto:[^\s@]+@[^\s@]+|https:\/\/\S+)$/.test(get('VAPID_SUBJECT')!)) problems.push('VAPID_SUBJECT must be like mailto:maintenance@example.org.');

  const dataDir = resolve(get('DATA_DIR') ?? '.data');
  const backupDir = get('BACKUP_DIR');
  return {
    settings: {
      live, dataDir, databaseUrl, baseUrl,
      port: number('PORT', 3001, 65_535),
      host: get('HOST') ?? '127.0.0.1',
      sessionSecret: get('SESSION_SECRET'),
      trustedProxies: get('TRUSTED_PROXIES') ?? '',
      mail: mail ? { host: get('SMTP_HOST')!, port: number('SMTP_PORT', 587, 65_535), user: get('SMTP_USER')!, password: get('SMTP_PASSWORD')!, from, onlyTo } : null,
      // The app on one's own computer keeps its files there, whatever else is set.
      supabase: supabase && live ? { url: files!.replace(/\/+$/, ''), key: get('SUPABASE_SERVICE_KEY')!, bucket: get('SUPABASE_BUCKET')! } : null,
      backups: backupDir ? { dir: resolve(backupDir), keep: number('BACKUP_KEEP', 14, 1000) } : null,
    },
    problems,
    warnings,
  };
}

/** For commands and the server: stops with the whole list, rather than one thing at a time. */
export function requireSettings(): Settings {
  const { settings, problems, warnings } = readSettings();
  if (problems.length) throw new Error(`The settings are not complete:\n${problems.map((p) => `  - ${p}`).join('\n')}\nSee docs/going-live.md.`);
  for (const w of warnings) console.warn(`Note: ${w}`);
  return settings;
}

/** Where the database is, in the form `openDb` takes. */
export const databaseOf = ({ databaseUrl, dataDir }: Settings): { url: string } | { dataDir: string } => (databaseUrl ? { url: databaseUrl } : { dataDir: resolve(dataDir, 'db') });
