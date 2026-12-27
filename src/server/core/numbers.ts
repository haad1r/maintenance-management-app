import { sql } from 'drizzle-orm';
import type { purchaseOrderCounters } from '../db/schema/purchaseorders';
import type { quoteCounters } from '../db/schema/quotes';
import type { requestCounters } from '../db/schema/requests';
import { workorderCounters } from '../db/schema/workorders';
import type { Ctx } from './context';

/** Part of the same transaction, so numbers have no gaps or repeats. */
export async function nextNumber(ctx: Ctx, counters: typeof workorderCounters | typeof requestCounters | typeof purchaseOrderCounters | typeof quoteCounters = workorderCounters): Promise<number> {
  // They all have the same columns; the query builder can only type one.
  const table = counters as typeof workorderCounters;
  const [row] = await ctx.db
    .insert(table)
    .values({ organizationId: ctx.orgId, last: 1 })
    .onConflictDoUpdate({ target: table.organizationId, set: { last: sql`${table.last} + 1` } })
    .returning();
  return row!.last;
}
