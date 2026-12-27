import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import { portalErrors, type PublicPortal, type PublicRequestInput } from '../../../shared/contracts/portal';
import type { PlaceChoice } from '../../../shared/contracts/request';
import type { Page } from '../../../shared/filters';
import type { Clock } from '../../core/clock';
import { inTx, scoped, type Ctx } from '../../core/context';
import { AppError } from '../../core/errors';
import type { EventBus } from '../../core/events';
import type { ListParams } from '../../core/listing';
import { invalid, notFound } from '../../core/records';
import { Tree } from '../../core/tree';
import type { Db } from '../../db/client';
import { assets } from '../../db/schema/assets';
import { locations } from '../../db/schema/locations';
import { organizations } from '../../db/schema/org';
import { portals } from '../../db/schema/portals';
import { checkSent } from '../files/strangers';
import { placeChoices } from '../requests/choices';
import { insertRequest } from '../requests/service';

const HIDDEN = { shown: false, required: false };

/** Someone who followed a portal's link, without signing in. */
export interface Visit {
  ctx: Ctx;
  portal: typeof portals.$inferSelect;
  organization: typeof organizations.$inferSelect;
  /** The one place this portal is for. */
  fixed: { id: string; name: string } | null;
  /** The places and assets on offer. Undefined means all of them. */
  only: { location: string[]; asset: string[] } | undefined;
}

export async function openPortal(deps: { db: Db; clock: Clock; events: EventBus; baseUrl: string }, token: string): Promise<Visit> {
  const [row] = await deps.db
    .select({ portal: portals, organization: organizations })
    .from(portals)
    .innerJoin(organizations, eq(organizations.id, portals.organizationId))
    .where(and(eq(portals.token, token), eq(portals.enabled, true), isNull(portals.deletedAt)));
  if (!row) throw notFound();
  const { organization } = row;
  let { portal } = row;
  const ctx: Ctx = {
    db: deps.db,
    events: deps.events,
    orgId: organization.id,
    userId: '',
    membershipId: '',
    permissions: new Set(['request.create']),
    visibility: 'limited',
    timeZone: organization.timeZone,
    baseUrl: deps.baseUrl,
    now: () => deps.clock.now(),
  };
  const only = portal.fields.location.shown ? portal.locationId : null;
  const [fixed] = only ? await deps.db.select({ id: locations.id, name: locations.name }).from(locations).where(and(scoped(ctx, locations), eq(locations.id, only))) : [];
  // When that place is deleted, the portal must not open up the list of all the others.
  if (only && !fixed) portal = { ...portal, fields: { ...portal.fields, location: HIDDEN, asset: HIDDEN } };
  return { ctx, portal, organization, fixed: fixed ?? null, only: await offered(ctx, portal, fixed?.id) };
}

/** A portal for one place offers what lies inside it, and one for a customer what is theirs. */
async function offered(ctx: Ctx, { customerId }: Visit['portal'], fixed: string | undefined): Promise<Visit['only']> {
  if (!fixed && !customerId) return undefined;
  const theirs = customerId ? await ctx.db.select({ id: locations.id }).from(locations).where(and(scoped(ctx, locations), eq(locations.customerId, customerId))) : [];
  const tree = await Tree.load(ctx, locations);
  const inside = [...new Set((fixed ? [fixed] : theirs.map((l) => l.id)).flatMap((id) => [id, ...tree.descendants(id)]))];
  const here = inArray(assets.locationId, inside);
  const things = await ctx.db.select({ id: assets.id }).from(assets).where(and(scoped(ctx, assets), fixed ? here : or(here, eq(assets.customerId, customerId!))));
  return { location: fixed ? [fixed] : inside, asset: things.map((a) => a.id) };
}

export const describePortal = ({ portal: p, organization, fixed }: Visit): PublicPortal => ({
  name: p.name,
  welcome: p.welcome,
  organization: organization.name,
  hasLogo: organization.logoFileId !== null,
  colour: organization.colour,
  fields: p.fields,
  contactEmailOnly: p.contactEmailOnly,
  location: fixed,
  emailUpdates: p.emailUpdates && p.fields.contact.shown,
  supportContact: p.supportContact,
});


export async function portalChoices(visit: Visit, kind: 'location' | 'asset', params: ListParams): Promise<Page<PlaceChoice>> {
  if (!visit.portal.fields[kind].shown) throw notFound();
  const { items, total } = await placeChoices(visit.ctx, kind, params, visit.only?.[kind]);
  // Those do not say what lies around them.
  return { items: visit.only ? items.map((i) => ({ ...i, within: '' })) : items, total };
}

export const takesFiles = ({ portal: { fields } }: Visit) => fields.pictures.shown || fields.files.shown;

export async function submitRequest(visit: Visit, sent: PublicRequestInput): Promise<void> {
  const { ctx, portal, fixed } = visit;
  const input = { ...sent, locationId: sent.locationId ?? fixed?.id ?? null };
  const errors = portalErrors(describePortal(visit), input);
  if (Object.keys(errors).length) throw new AppError('invalid', 'Please check the highlighted fields.', errors);
  if (input.assetId) {
    if (visit.only && !visit.only.asset.includes(input.assetId)) throw invalid('assetId', 'This is no longer available. Choose another from the list.');
  }
  if (input.locationId && visit.only && !visit.only.location.includes(input.locationId)) throw invalid('locationId', 'This is no longer available. Choose another from the list.');
  await inTx(ctx, async (tx) => {
    for (const field of ['pictures', 'files'] as const) await checkSent(tx, { portalId: portal.id }, field, input[field]);
    const { contact, wantsUpdates, website, ...request } = input;
    await insertRequest(tx, request, { portalId: portal.id, contact, wantsUpdates });
  });
}
