import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { createRotation, Rotation, updateRotation } from '../../../shared/contracts/workload';
import type { Page } from '../../../shared/filters';
import { recordActivity } from '../../core/activity';
import { inTx, scoped, type Ctx } from '../../core/context';
import { findRecord } from '../../core/crud';
import { personRefs } from '../../core/people';
import { requirePermission } from '../../core/permissions';
import { diff, invalid, stale } from '../../core/records';
import type { Changes } from '../../db/schema/activity';
import { memberships } from '../../db/schema/org';
import { rotations } from '../../db/schema/rotations';

type Row = typeof rotations.$inferSelect;

async function membersOf(ctx: Ctx, ids: string[]) {
  if (!ids.length) return [];
  return ctx.db.select({ userId: memberships.userId, rotationId: memberships.rotationId }).from(memberships).where(and(scoped(ctx, memberships), inArray(memberships.rotationId, ids)));
}

async function present(ctx: Ctx, rows: Row[]): Promise<Rotation[]> {
  const links = await membersOf(ctx, rows.map((r) => r.id));
  const people = await personRefs(ctx, links.map((l) => l.userId));
  return rows.map(({ id, name, startDate, minutes, version }) => ({
    id, name, startDate, minutes, version,
    members: links.filter((l) => l.rotationId === id).map((l) => people.get(l.userId)!).sort((a, b) => a.name.localeCompare(b.name)),
  }));
}
const fresh = async (ctx: Ctx, id: string) => (await present(ctx, [await findRecord(ctx, rotations, id)]))[0]!;

export async function listRotations(ctx: Ctx): Promise<Page<Rotation>> {
  requirePermission(ctx, 'people.view');
  const rows = await ctx.db.select().from(rotations).where(scoped(ctx, rotations)).orderBy(asc(sql`lower(${rotations.name})`));
  return { items: await present(ctx, rows), total: rows.length };
}

async function requireFreeName(tx: Ctx, name: string, id?: string): Promise<void> {
  const same = and(scoped(tx, rotations), sql`lower(${rotations.name}) = lower(${name})`, id ? ne(rotations.id, id) : undefined);
  if (await tx.db.$count(rotations, same)) throw invalid('name', 'Another rotation already has this name.');
}

async function setMembers(tx: Ctx, id: string, memberIds: string[] | undefined): Promise<Changes> {
  if (!memberIds) return {};
  const before = (await membersOf(tx, [id])).map((m) => m.userId);
  const added = memberIds.filter((m) => !before.includes(m));
  const removed = before.filter((m) => !memberIds.includes(m));
  if (!added.length && !removed.length) return {};
  if (added.length && (await tx.db.$count(memberships, and(scoped(tx, memberships), eq(memberships.status, 'active'), inArray(memberships.userId, added)))) !== added.length) {
    throw invalid('memberIds', 'Someone is no longer available. Choose another from the list.');
  }
  const set = (ids: string[], rotationId: string | null) => tx.db.update(memberships).set({ rotationId }).where(and(scoped(tx, memberships), inArray(memberships.userId, ids)));
  if (removed.length) await set(removed, null);
  if (added.length) await set(added, id);
  const people = await personRefs(tx, [...before, ...memberIds]);
  const names = (ids: string[]) => ids.map((p) => people.get(p)!.name);
  return { members: { from: names(before), to: names(memberIds) } };
}

export async function addRotation(ctx: Ctx, { memberIds, ...values }: z.output<typeof createRotation>): Promise<Rotation> {
  requirePermission(ctx, 'people.manage');
  return inTx(ctx, async (tx) => {
    await requireFreeName(tx, values.name);
    const now = tx.now();
    const [row] = await tx.db.insert(rotations).values({ ...values, organizationId: tx.orgId, createdBy: tx.userId, createdAt: now, updatedAt: now }).returning();
    await setMembers(tx, row!.id, memberIds);
    await recordActivity(tx, { subjectType: 'rotation', subjectId: row!.id, verb: 'created' });
    return fresh(tx, row!.id);
  });
}

export async function changeRotation(ctx: Ctx, id: string, { version, memberIds, ...patch }: z.output<typeof updateRotation>): Promise<Rotation> {
  requirePermission(ctx, 'people.manage');
  return inTx(ctx, async (tx) => {
    const before = await findRecord(tx, rotations, id, true);
    if (before.version !== version) throw stale();
    if (patch.name) await requireFreeName(tx, patch.name, id);
    const changes = { ...diff<object>(before, patch), ...(await setMembers(tx, id, memberIds)) };
    if (Object.keys(changes).length) {
      await tx.db.update(rotations).set({ ...patch, version: version + 1, updatedAt: tx.now() }).where(eq(rotations.id, id));
      await recordActivity(tx, { subjectType: 'rotation', subjectId: id, verb: 'updated', changes });
    }
    return fresh(tx, id);
  });
}

/** Its people go back to the usual week. */
export async function removeRotation(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx, 'people.manage');
  await inTx(ctx, async (tx) => {
    const row = await findRecord(tx, rotations, id, true);
    await setMembers(tx, id, []);
    await tx.db.update(rotations).set({ deletedAt: tx.now(), version: row.version + 1 }).where(eq(rotations.id, id));
    await recordActivity(tx, { subjectType: 'rotation', subjectId: id, verb: 'deleted' });
  });
}
