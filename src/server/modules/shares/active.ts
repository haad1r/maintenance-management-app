import { and, eq, gte, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { Ctx } from '../../core/context';
import { shares } from '../../db/schema/shares';
import { workorders } from '../../db/schema/workorders';
import { wallClock } from '../workorders/dates';

/** A link that works today. */
export const working = (ctx: Pick<Ctx, 'now' | 'timeZone'>): SQL => and(isNull(shares.endedAt), or(isNull(shares.expiresOn), gte(shares.expiresOn, wallClock(ctx.now(), ctx.timeZone).date)))!;

export const isShared = (ctx: Ctx): SQL => sql`exists (select 1 from ${shares} where ${shares.workorderId} = ${workorders.id} and ${working(ctx)})`;

/** The link of each work order that has one. */
export async function activeShares(ctx: Ctx, workorderIds: string[]): Promise<Map<string, string>> {
  if (!workorderIds.length) return new Map();
  const rows = await ctx.db.select({ id: shares.id, workorderId: shares.workorderId }).from(shares).where(and(eq(shares.organizationId, ctx.orgId), inArray(shares.workorderId, workorderIds), working(ctx)));
  return new Map(rows.map((r) => [r.workorderId, r.id]));
}
