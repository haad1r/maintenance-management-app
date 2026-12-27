import { createHash } from 'node:crypto';
import { and, desc, eq, isNull, lt, or } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';
import type { ApiKey, createApiKey, NewApiKey } from '../../../shared/contracts/integration';
import type { Page } from '../../../shared/filters';
import type { Clock } from '../../core/clock';
import { recordActivity } from '../../core/activity';
import { inTx, loadContext, type Ctx } from '../../core/context';
import { AppError } from '../../core/errors';
import type { EventBus } from '../../core/events';
import { personRefs } from '../../core/people';
import { requirePermission } from '../../core/permissions';
import { RateLimiter } from '../../core/ratelimit';
import { notFound } from '../../core/records';
import { newToken } from '../../core/token';
import type { Db } from '../../db/client';
import { apiKeys } from '../../db/schema/integrations';

type Row = typeof apiKeys.$inferSelect;
const DAY = 24 * 3600_000;
const MINUTE = 60_000;
const hashOf = (secret: string) => createHash('sha256').update(secret).digest('hex');

async function present(ctx: Ctx, rows: Row[]): Promise<ApiKey[]> {
  const people = await personRefs(ctx, rows.map((r) => r.createdBy));
  return rows.map(({ id, name, prefix, readOnly, createdBy, createdAt, lastUsedAt, expiresAt }) => ({ id, name, prefix, readOnly, createdBy: people.get(createdBy)!, createdAt, lastUsedAt, expiresAt, expired: expiresAt !== null && expiresAt <= ctx.now() }));
}

export async function listKeys(ctx: Ctx): Promise<Page<ApiKey>> {
  requirePermission(ctx, 'org.manage');
  const rows = await ctx.db.select().from(apiKeys).where(and(eq(apiKeys.organizationId, ctx.orgId), isNull(apiKeys.revokedAt))).orderBy(desc(apiKeys.createdAt));
  return { items: await present(ctx, rows), total: rows.length };
}

/** The only time the whole key is seen. */
export async function addKey(ctx: Ctx, { name, readOnly, expiresInDays }: z.output<typeof createApiKey>): Promise<NewApiKey> {
  requirePermission(ctx, 'org.manage');
  const secret = `hic_${newToken()}`;
  return inTx(ctx, async (tx) => {
    const now = tx.now();
    const expiresAt = expiresInDays ? new Date(now.getTime() + expiresInDays * DAY) : null;
    const [row] = await tx.db.insert(apiKeys).values({ organizationId: tx.orgId, name, prefix: secret.slice(0, 10), hash: hashOf(secret), readOnly, createdBy: tx.userId, createdAt: now, expiresAt }).returning();
    await recordActivity(tx, { subjectType: 'apikey', subjectId: row!.id, verb: 'created' });
    return { key: (await present(tx, [row!]))[0]!, secret };
  });
}

export async function revokeKey(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx, 'org.manage');
  await inTx(ctx, async (tx) => {
    const [row] = await tx.db.update(apiKeys).set({ revokedAt: tx.now() }).where(and(eq(apiKeys.organizationId, tx.orgId), eq(apiKeys.id, id), isNull(apiKeys.revokedAt))).returning({ id: apiKeys.id });
    if (!row) throw notFound();
    await recordActivity(tx, { subjectType: 'apikey', subjectId: id, verb: 'revoked' });
  });
}

/** Only for someone signed in: keys cannot make keys, change who someone is, or listen for ever. */
const isForPeople = (method: string, path: string) => /^\/api\/v1\/(api-keys|webhooks|events|push)(\/|$)/.test(path) || (method !== 'GET' && /^\/api\/v1\/me(\/|$)/.test(path));

/** Reads `Authorization: Bearer hic_…`. Whoever holds the key may do what the person who made it may do now. */
export class KeyHolders {
  private perKey: RateLimiter;
  private wrong: RateLimiter;
  constructor(private deps: { db: Db; clock: Clock; events: EventBus; baseUrl: string }) {
    this.perKey = new RateLimiter(deps.clock, 120);
    this.wrong = new RateLimiter(deps.clock, 20);
  }

  async contextOf(req: FastifyRequest, authorization: string): Promise<Ctx> {
    const { db, clock } = this.deps;
    const now = clock.now();
    // Counted before it is looked up, so that guessing stops, and taken back when the key is right.
    const fine = this.wrong.take(req.ip);
    const secret = /^Bearer\s+(hic_\S{1,100})$/i.exec(authorization)?.[1];
    const [key] = secret ? await db.select().from(apiKeys).where(and(eq(apiKeys.hash, hashOf(secret)), isNull(apiKeys.revokedAt))) : [];
    if (!key || (key.expiresAt && key.expiresAt <= now)) throw new AppError('unauthenticated', 'This API key is not valid.');
    const ctx = await loadContext(this.deps, key.createdBy);
    if (!ctx || ctx.orgId !== key.organizationId) throw new AppError('unauthenticated', 'This API key is not valid.');
    fine();
    this.perKey.take(key.id);
    const method = req.method === 'HEAD' ? 'GET' : req.method;
    if (isForPeople(method, req.routeOptions.url ?? '')) throw new AppError('forbidden', 'This cannot be done with an API key.');
    if (key.readOnly && method !== 'GET') throw new AppError('forbidden', 'This API key can only read.');
    const aMinuteAgo = new Date(now.getTime() - MINUTE);
    await db.update(apiKeys).set({ lastUsedAt: now }).where(and(eq(apiKeys.id, key.id), or(isNull(apiKeys.lastUsedAt), lt(apiKeys.lastUsedAt, aMinuteAgo))));
    return ctx;
  }
}
