import { and, asc, eq, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { ALL_PERMISSIONS, type Permission } from '../../shared/permissions';
import type { Db } from '../db/client';
import { memberships, organizations } from '../db/schema/org';
import { purchaseOrders } from '../db/schema/purchaseorders';
import { procedures } from '../db/schema/procedures';
import { requests } from '../db/schema/requests';
import { roles } from '../db/schema/roles';
import { workorders } from '../db/schema/workorders';
import type { Clock } from './clock';
import { EventBus } from './events';
import { orderVisibility, permissionsOf, requestVisibility, workOrderVisibility } from './visibility';

/** Who is asking, in which organization, and what they may do. Every service takes one. */
export interface Ctx {
  db: Db;
  orgId: string;
  /** Empty for someone who followed a link without signing in. */
  userId: string;
  /** The name that person gave. */
  guest?: string;
  membershipId: string;
  permissions: Set<Permission>;
  visibility: 'full' | 'limited';
  /** Whether the organization uses them. */
  purchaseOrders?: boolean;
  timeZone: string;
  /** After how long without anyone there the session ends. */
  idleMinutes?: number | null;
  /** For links in emails. */
  baseUrl: string;
  now(): Date;
  events: EventBus;
  /** Set inside a transaction: things to do once it has been saved. */
  afterCommit?: (() => void)[];
}

export async function loadContext(deps: { db: Db; clock: Clock; events?: EventBus; baseUrl?: string }, userId: string): Promise<Ctx | null> {
  const [row] = await deps.db
    .select({ m: memberships, o: organizations, r: roles })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .innerJoin(roles, eq(roles.id, memberships.roleId))
    .where(and(eq(memberships.userId, userId), eq(memberships.status, 'active')))
    .orderBy(asc(memberships.createdAt), asc(memberships.id))
    .limit(1);
  if (!row) return null;
  return {
    db: deps.db,
    orgId: row.o.id,
    userId,
    membershipId: row.m.id,
    permissions: new Set(permissionsOf(row.r)),
    visibility: row.r.preset === 'administrator' ? 'full' : (row.m.visibility ?? row.o.defaultVisibility),
    purchaseOrders: row.o.purchaseOrdersEnabled,
    timeZone: row.o.timeZone,
    idleMinutes: row.o.idleMinutes,
    baseUrl: deps.baseUrl ?? '',
    now: () => deps.clock.now(),
    events: deps.events ?? new EventBus(),
  };
}

/** The app itself, which may do everything and is nobody. For work that an automation or a schedule does. */
export function asSystem({ guest: _, ...ctx }: Ctx): Ctx {
  return { ...ctx, userId: '', membershipId: '', permissions: new Set(ALL_PERMISSIONS), visibility: 'full' };
}

/** For what happens by itself, such as on a schedule. */
export const systemContext = ({ clock, ...deps }: { db: Db; clock: Clock; events: EventBus; baseUrl: string }, org: { id: string; timeZone: string }): Ctx =>
  asSystem({ ...deps, orgId: org.id, timeZone: org.timeZone, now: () => clock.now(), userId: '', membershipId: '', permissions: new Set(), visibility: 'full' });

/** Limits a query to live records of the current organization, and to the work orders, requests, purchase orders and procedures this person may see. */
export function scoped(ctx: Ctx, table: { organizationId: PgColumn; deletedAt?: PgColumn }): SQL {
  return and(
    eq(table.organizationId, ctx.orgId),
    table.deletedAt ? isNull(table.deletedAt) : undefined,
    (table as unknown) === workorders ? workOrderVisibility(ctx) : undefined,
    (table as unknown) === procedures ? and(isNull(procedures.madeFor), or(isNotNull(procedures.publishedVersion), ctx.userId ? eq(procedures.createdBy, ctx.userId) : undefined)) : undefined,
    (table as unknown) === requests ? requestVisibility(ctx) : undefined,
    (table as unknown) === purchaseOrders ? orderVisibility(ctx) : undefined,
  )!;
}

/**
 * Held until the transaction ends, so each organization saves one change at a time.
 * Checks such as "this name is free" or "this parent still exists" then stay true until the change is saved.
 */
export const lockOrg = (db: Db, orgId: string) => db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${orgId}, 0))`);

export async function inTx<T>(ctx: Ctx, fn: (tx: Ctx) => Promise<T>): Promise<T> {
  const afterCommit: (() => void)[] = [];
  const result = await ctx.db.transaction(async (db) => {
    const tx = { ...ctx, db: db as Db, afterCommit };
    if (!ctx.afterCommit) await lockOrg(tx.db, ctx.orgId);
    return fn(tx);
  });
  if (ctx.afterCommit) ctx.afterCommit.push(...afterCommit);
  else for (const run of afterCommit) run();
  return result;
}
