import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { hashPassword } from 'better-auth/crypto';
import type { FastifyInstance } from 'fastify';
import { buildApp, type AppDeps } from '../../src/server/app';
import type { Clock } from '../../src/server/core/clock';
import { diskStorage } from '../../src/server/core/storage';
import { openDb, type Db } from '../../src/server/db/client';
import { accounts, users } from '../../src/server/db/schema/auth';
import { memberships, organizations } from '../../src/server/db/schema/org';
import { roles } from '../../src/server/db/schema/roles';
import { createOrganization } from '../../src/server/modules/auth/setup';
import type { RolePreset } from '../../src/shared/permissions';

export const ORIGIN = 'http://localhost:5173';
export const PASSWORD = 'correct horse battery';

export class FakeClock implements Clock {
  constructor(private at = new Date('2026-12-15T15:00:00Z')) {}
  now() {
    return new Date(this.at);
  }
  set(iso: string) {
    this.at = new Date(iso);
  }
  advance(ms: number) {
    this.at = new Date(this.at.getTime() + ms);
  }
}

export interface TestApp {
  app: FastifyInstance;
  db: Db;
  clock: FakeClock;
  close(): Promise<void>;
}

export async function testApp(opts: Pick<AppDeps, 'trustedProxies'> = {}): Promise<TestApp> {
  const { db, close } = await openDb({});
  const clock = new FakeClock();
  const filesDir = await mkdtemp(join(tmpdir(), 'hic-test-'));
  const app = await buildApp({ db, clock, storage: diskStorage(filesDir), baseUrl: ORIGIN, secret: 'test-secret-test-secret-test-secret', ...opts });
  return {
    app,
    db,
    clock,
    close: async () => {
      await app.close();
      await close();
      await rm(filesDir, { recursive: true, force: true });
    },
  };
}

export interface Reply<T = any> {
  status: number;
  body: T;
  headers: Record<string, unknown>;
}

/** Sends requests as one browser would: same origin, keeping its cookies. */
export class Client {
  cookies = new Map<string, string>();
  userId = '';
  membershipId = '';
  orgId = '';
  email = '';
  constructor(private app: FastifyInstance) {}

  async send<T = any>(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply<T>> {
    const res = await this.app.inject({
      method,
      url: url.startsWith('/api/') ? url : `/api/v1${url}`,
      headers: {
        ...(method === 'GET' ? {} : { origin: ORIGIN }),
        cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
        ...headers,
      },
      ...(body === undefined ? {} : { payload: body as object }),
    });
    for (const c of res.cookies) {
      if (c.maxAge === 0) this.cookies.delete(c.name);
      else this.cookies.set(c.name, encodeURIComponent(c.value));
    }
    const json = String(res.headers['content-type'] ?? '').includes('json');
    return { status: res.statusCode, body: (json && res.body ? res.json() : res.body) as T, headers: res.headers };
  }
  get = <T = any>(url: string) => this.send<T>('GET', url);
  post = <T = any>(url: string, body: unknown = {}) => this.send<T>('POST', url, body);
  patch = <T = any>(url: string, body: unknown) => this.send<T>('PATCH', url, body);
  put = <T = any>(url: string, body: unknown) => this.send<T>('PUT', url, body);
  del = <T = any>(url: string, body?: unknown) => this.send<T>('DELETE', url, body);

  async signIn(email: string, password = PASSWORD) {
    const res = await this.post('/api/auth/sign-in/email', { email, password });
    this.email = email;
    return res;
  }
}

let seq = 0;

async function givePassword(t: TestApp, userId: string) {
  await t.db.insert(accounts).values({ id: crypto.randomUUID(), accountId: userId, providerId: 'credential', userId, password: await hashPassword(PASSWORD) });
}

/** A new organization and its signed-in Administrator. */
export async function makeOrg(t: TestApp, name = 'Alpha Center'): Promise<Client> {
  const email = `admin${++seq}@example.com`;
  const { organizationId, userId, membershipId } = await createOrganization(t.db, { org: name, name: `Admin ${seq}`, email }, t.clock.now());
  await givePassword(t, userId);
  const c = new Client(t.app);
  Object.assign(c, { userId, membershipId, orgId: organizationId });
  const res = await c.signIn(email);
  if (res.status !== 200) throw new Error(`sign-in failed: ${JSON.stringify(res.body)}`);
  return c;
}

/** Another signed-in person in the same organization. */
export async function addMember(
  t: TestApp,
  orgId: string,
  preset: RolePreset = 'full_user',
  opts: { name?: string; visibility?: 'full' | 'limited' } = {},
): Promise<Client> {
  const n = ++seq;
  const email = `person${n}@example.com`;
  const userId = crypto.randomUUID();
  await t.db.insert(users).values({ id: userId, name: opts.name ?? `Person ${n}`, email, emailVerified: true });
  await givePassword(t, userId);
  const [role] = await t.db.select().from(roles).where(and(eq(roles.organizationId, orgId), eq(roles.preset, preset)));
  const [m] = await t.db
    .insert(memberships)
    .values({ organizationId: orgId, userId, roleId: role!.id, status: 'active', visibility: opts.visibility ?? null, createdAt: t.clock.now() })
    .returning();
  const c = new Client(t.app);
  Object.assign(c, { userId, membershipId: m!.id, orgId });
  const res = await c.signIn(email);
  if (res.status !== 200) throw new Error(`sign-in failed: ${JSON.stringify(res.body)}`);
  return c;
}

export { organizations };
