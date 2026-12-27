import { and, asc, eq, or } from 'drizzle-orm';
import type { z } from 'zod';
import type { createDashboard, Dashboard, DashboardRow, NewCard, updateDashboard } from '../../../shared/contracts/dashboard';
import { type Ctx, inTx, scoped } from '../../core/context';
import { AppError } from '../../core/errors';
import { personRefs } from '../../core/people';
import { can, requirePermission } from '../../core/permissions';
import { notFound } from '../../core/records';
import { dashboards, dashboardViews } from '../../db/schema/dashboards';

type Row = typeof dashboards.$inferSelect;

const visible = (ctx: Ctx, id?: string) => and(scoped(ctx, dashboards), or(eq(dashboards.shared, true), eq(dashboards.createdBy, ctx.userId)), id ? eq(dashboards.id, id) : undefined);
const mayEdit = (ctx: Ctx, d: Row) => d.createdBy === ctx.userId;
const mayDelete = (ctx: Ctx, d: Row) => mayEdit(ctx, d) || can(ctx, 'org.manage');

async function present(ctx: Ctx, rows: { d: Row; seen: Date | null }[]): Promise<Dashboard[]> {
  const people = await personRefs(ctx, rows.map((r) => r.d.createdBy));
  return rows.map(({ d, seen }) => ({
    id: d.id, title: d.title, shared: d.shared, cards: d.cards, version: d.version, createdAt: d.createdAt,
    createdBy: people.get(d.createdBy) ?? null, lastViewedAt: seen, mayEdit: mayEdit(ctx, d), mayDelete: mayDelete(ctx, d),
  }));
}

export async function listDashboards(ctx: Ctx): Promise<{ items: DashboardRow[]; total: number }> {
  requirePermission(ctx, 'workorder.view');
  const rows = await ctx.db
    .select({ d: dashboards, seen: dashboardViews.at })
    .from(dashboards)
    .leftJoin(dashboardViews, and(eq(dashboardViews.dashboardId, dashboards.id), eq(dashboardViews.userId, ctx.userId)))
    .where(visible(ctx))
    .orderBy(asc(dashboards.title), asc(dashboards.id));
  const items = (await present(ctx, rows)).map(({ cards: _, ...row }) => row);
  return { items, total: items.length };
}

async function find(ctx: Ctx, id: string): Promise<Row> {
  requirePermission(ctx, 'workorder.view');
  const [row] = await ctx.db.select().from(dashboards).where(visible(ctx, id));
  if (!row) throw notFound();
  return row;
}
async function findOwn(ctx: Ctx, id: string): Promise<Row> {
  const row = await find(ctx, id);
  if (!mayEdit(ctx, row)) throw new AppError('forbidden', 'Only the person who made this dashboard can change it.');
  return row;
}

/** Opening it counts as having looked at it. */
export async function getDashboard(ctx: Ctx, id: string): Promise<Dashboard> {
  const d = await find(ctx, id);
  const at = ctx.now();
  await ctx.db.insert(dashboardViews).values({ dashboardId: id, userId: ctx.userId, at }).onConflictDoUpdate({ target: [dashboardViews.dashboardId, dashboardViews.userId], set: { at } });
  return (await present(ctx, [{ d, seen: at }]))[0]!;
}

const withId = (card: NewCard) => ({ ...card, id: crypto.randomUUID() });

export async function addDashboard(ctx: Ctx, { cards, ...input }: z.output<typeof createDashboard>): Promise<Dashboard> {
  requirePermission(ctx, 'workorder.view');
  const [d] = await ctx.db.insert(dashboards).values({ ...input, cards: cards.map(withId), organizationId: ctx.orgId, createdBy: ctx.userId, createdAt: ctx.now() }).returning();
  return (await present(ctx, [{ d: d!, seen: null }]))[0]!;
}

const save = async (tx: Ctx, d: Row, change: Partial<Pick<Row, 'title' | 'shared' | 'cards'>>): Promise<Dashboard> => {
  const [after] = await tx.db.update(dashboards).set({ ...change, version: d.version + 1 }).where(eq(dashboards.id, d.id)).returning();
  return (await present(tx, [{ d: after!, seen: tx.now() }]))[0]!;
};

export const changeDashboard = (ctx: Ctx, id: string, { version, title, shared, cards }: z.output<typeof updateDashboard>): Promise<Dashboard> =>
  inTx(ctx, async (tx) => {
    const d = await findOwn(tx, id);
    if (d.version !== version) throw new AppError('stale', 'This dashboard was changed somewhere else. Reload it and try again.');
    return save(tx, d, { title: title ?? d.title, shared: shared ?? d.shared, cards: cards ?? d.cards });
  });

/** Needs no version, since it takes nothing away. */
export const addCard = (ctx: Ctx, id: string, card: NewCard): Promise<Dashboard> =>
  inTx(ctx, async (tx) => {
    const d = await findOwn(tx, id);
    if (d.cards.length >= 30) throw new AppError('invalid', 'A dashboard can have up to 30 reports.');
    return save(tx, d, { cards: [...d.cards, withId(card)] });
  });

export async function removeDashboard(ctx: Ctx, id: string): Promise<void> {
  if (!mayDelete(ctx, await find(ctx, id))) throw new AppError('forbidden', 'Only the person who made this dashboard can delete it.');
  await ctx.db.delete(dashboards).where(visible(ctx, id));
}
