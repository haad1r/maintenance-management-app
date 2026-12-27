import { and, eq, isNull } from 'drizzle-orm';
import type { Clock } from '../../core/clock';
import { inTx, systemContext } from '../../core/context';
import type { EventBus } from '../../core/events';
import type { Db } from '../../db/client';
import { organizations } from '../../db/schema/org';
import { plans } from '../../db/schema/plans';
import { runPlan } from './schedule';

/** Makes the work that has come due. Safe to run as often as wanted. */
export async function runPlans(deps: { db: Db; clock: Clock; events: EventBus; baseUrl: string }): Promise<void> {
  const waiting = await deps.db
    .select({ id: plans.id, org: { id: organizations.id, timeZone: organizations.timeZone } })
    .from(plans)
    .innerJoin(organizations, eq(organizations.id, plans.organizationId))
    .where(and(eq(plans.active, true), isNull(plans.deletedAt)));
  for (const { id, org } of waiting) {
    // One that fails does not hold up the others.
    await inTx(systemContext(deps, org), (tx) => runPlan(tx, id)).catch((err: unknown) => console.error(`Maintenance plan ${id} could not be run.`, err));
  }
}
