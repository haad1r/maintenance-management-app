import { eq } from 'drizzle-orm';
import type { Ctx } from '../../core/context';
import { queueEmail } from '../../core/outbox';
import { organizations } from '../../db/schema/org';
import { portals } from '../../db/schema/portals';
import { requests } from '../../db/schema/requests';

const SAYS = { approved: 'was approved and is now planned', declined: 'was declined', done: 'is done' };

/** Writes to whoever asked through a portal, if they wanted that and the portal still allows it. */
export async function emailAsker(ctx: Ctx, requestId: string, news: keyof typeof SAYS, reason = ''): Promise<void> {
  const [row] = await ctx.db
    .select({ request: requests, allowed: portals.emailUpdates, organization: organizations.name })
    .from(requests)
    .innerJoin(portals, eq(portals.id, requests.portalId))
    .innerJoin(organizations, eq(organizations.id, requests.organizationId))
    .where(eq(requests.id, requestId));
  if (!row?.allowed || !row.request.wantsUpdates || row.request.deletedAt) return;
  const { title, contact, number } = row.request;
  await queueEmail(
    { db: ctx.db, orgId: ctx.orgId },
    {
      to: contact,
      subject: `Your request #${number} ${SAYS[news]}`,
      text: `Your request “${title}” to ${row.organization} ${SAYS[news]}.${reason && `\n\nReason: ${reason}`}`,
    },
  );
}
