import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import type { RecordRef } from '../../../shared/contracts/common';
import { type createRequest, REQUEST_STATUSES, type updateRequest, type WorkRequest } from '../../../shared/contracts/request';
import { PRIORITIES } from '../../../shared/contracts/workorder';
import type { Page } from '../../../shared/filters';
import { recordActivity } from '../../core/activity';
import { inTx, type Ctx } from '../../core/context';
import { changeReference, createRecord, deleteRecord, findRecord, recordRefs, updateRecord } from '../../core/crud';
import { AppError } from '../../core/errors';
import { listQuery, textFilter, uuidFilter, type ListParams, type ListSpec } from '../../core/listing';
import { nextNumber } from '../../core/numbers';
import { personRefs } from '../../core/people';
import { can, requirePermission } from '../../core/permissions';
import { withinFilter } from '../../core/tree';
import type { Changes } from '../../db/schema/activity';
import { assets } from '../../db/schema/assets';
import { automations } from '../../db/schema/automations';
import { customers } from '../../db/schema/customers';
import { locations } from '../../db/schema/locations';
import { portals } from '../../db/schema/portals';
import { requestCounters, requests } from '../../db/schema/requests';
import { workorders } from '../../db/schema/workorders';
import { filesOf, linkFiles } from '../files/service';
import { requestAudience } from '../../core/visibility';
import { notify } from '../notifications/notify';
import { emailAsker } from './updates';

type Row = typeof requests.$inferSelect;
type Input = Omit<z.output<typeof updateRequest>, 'version'>;

const inOrder = sql`array_position(array[${sql.join(PRIORITIES.map((p) => sql`${p}`), sql`, `)}]::text[], ${requests.priority})`;
export const spec: ListSpec<typeof requests> = {
  table: requests,
  searchable: [requests.title, requests.description, requests.contact, sql`('#' || ${requests.number})`],
  filters: {
    status: textFilter(requests.status, REQUEST_STATUSES),
    priority: textFilter(requests.priority, PRIORITIES),
    location: withinFilter(requests.locationId, locations),
    asset: uuidFilter(requests.assetId),
    creator: uuidFilter(requests.createdBy),
  },
  sorts: { createdAt: requests.createdAt, updatedAt: requests.updatedAt, priority: inOrder, number: requests.number, title: requests.title },
  defaultSort: 'createdAt:desc',
};

/** The customer each is for: whose portal it came through, or whose asset or location it is about. */
export async function ownersOf(ctx: Ctx, rows: Pick<Row, 'id' | 'portalId' | 'assetId' | 'locationId'>[]): Promise<Map<string, RecordRef>> {
  const of = async (table: typeof portals | typeof assets | typeof locations, ids: (string | null)[]) => {
    const wanted = ids.filter((id) => id !== null);
    const t = table as typeof locations;
    const found = wanted.length ? await ctx.db.select({ id: t.id, customerId: t.customerId }).from(t).where(and(eq(t.organizationId, ctx.orgId), inArray(t.id, wanted))) : [];
    return new Map(found.map((f) => [f.id, f.customerId]));
  };
  const doors = await of(portals, rows.map((r) => r.portalId));
  const things = await of(assets, rows.map((r) => r.assetId));
  const places = await of(locations, rows.map((r) => r.locationId));
  const likely = rows.map((r) => ({ id: r.id, ids: [doors.get(r.portalId ?? ''), things.get(r.assetId ?? ''), places.get(r.locationId ?? '')].flatMap((id) => id ?? []) }));
  const refs = await recordRefs(ctx, customers, likely.flatMap((l) => l.ids));
  return new Map(likely.flatMap(({ id, ids }) => {
    const owner = ids.map((c) => refs.get(c)!).find((c) => !c.deleted);
    return owner ? [[id, owner] as const] : [];
  }));
}

async function present(ctx: Ctx, rows: Row[]): Promise<WorkRequest[]> {
  if (!rows.length) return [];
  const people = await personRefs(ctx, rows.flatMap((r) => [r.createdBy, r.decidedBy]));
  const locationsById = await recordRefs(ctx, locations, rows.map((r) => r.locationId));
  const assetsById = await recordRefs(ctx, assets, rows.map((r) => r.assetId));
  const portalsById = await recordRefs(ctx, portals, rows.map((r) => r.portalId));
  const owners = await ownersOf(ctx, rows);
  const automationsById = await recordRefs(ctx, automations, rows.map((r) => r.automationId));
  const files = await filesOf(ctx, 'request', rows.map((r) => r.id));
  const made = rows.flatMap((r) => r.workorderId ?? []);
  // Not limited to the work orders this person may see: whoever asked should know how it is going.
  const orders = made.length ? await ctx.db.select().from(workorders).where(inArray(workorders.id, made)) : [];
  return rows.map((r) => {
    const order = orders.find((o) => o.id === r.workorderId);
    return {
      id: r.id,
      number: r.number,
      title: r.title,
      description: r.description,
      priority: r.priority,
      status: r.status,
      location: locationsById.get(r.locationId ?? '') ?? null,
      asset: assetsById.get(r.assetId ?? '') ?? null,
      customer: owners.get(r.id) ?? null,
      ...files.get(r.id)!,
      contact: r.contact,
      portal: portalsById.get(r.portalId ?? '') ?? null,
      automation: automationsById.get(r.automationId ?? '') ?? null,
      declineReason: r.declineReason,
      decidedBy: people.get(r.decidedBy ?? '') ?? null,
      decidedAt: r.decidedAt,
      workOrder: order ? { id: order.id, number: order.number, status: order.status, deleted: order.deletedAt !== null } : null,
      createdBy: people.get(r.createdBy ?? '') ?? null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      version: r.version,
    };
  });
}

/** The person just saved it, so they see the result even without permission to browse. */
const fresh = async (ctx: Ctx, id: string) => (await present(ctx, [await findRecord(ctx, requests, id)]))[0]!;

const columns = ({ pictures, files, ...rest }: Input) => rest;

const saveRelated = async (ctx: Ctx, before: Pick<Row, 'id' | 'locationId' | 'assetId'>, input: Input): Promise<Changes> => ({
  ...(await changeReference(ctx, locations, 'locationId', before.locationId, input.locationId)),
  ...(await changeReference(ctx, assets, 'assetId', before.assetId, input.assetId)),
  ...(await linkFiles(ctx, 'request', before.id, input)),
});

function requirePending(row: Row) {
  if (row.status !== 'pending') throw new AppError('invalid', `This request was already ${row.status}.`);
}

export async function listRequests(ctx: Ctx, params: ListParams, where?: SQL): Promise<Page<WorkRequest>> {
  requirePermission(ctx, 'request.view');
  const { items, total } = await listQuery(ctx, where ? { ...spec, where } : spec, params);
  return { items: await present(ctx, items), total };
}

export async function getRequest(ctx: Ctx, id: string): Promise<WorkRequest> {
  requirePermission(ctx, 'request.view');
  return fresh(ctx, id);
}

const about = (r: Row) => ({ subjectType: 'request' as const, subjectId: r.id, title: r.title, number: r.number, path: `/requests/${r.id}` });

/** `asker` is for those who asked without signing in, and for automations. */
export function insertRequest(ctx: Ctx, input: z.output<typeof createRequest>, asker: Partial<Pick<Row, 'portalId' | 'contact' | 'wantsUpdates' | 'automationId'>> = {}): Promise<string> {
  return inTx(ctx, async (tx) => {
    requirePermission(tx, 'request.create');
    const values = { ...columns(input), ...asker, title: input.title, number: await nextNumber(tx, requestCounters) };
    const check = async (inner: Ctx) => {
      await changeReference(inner, locations, 'locationId', null, input.locationId);
      await changeReference(inner, assets, 'assetId', null, input.assetId);
    };
    const made = await createRecord(tx, 'request', requests, values, check, (inner, row) => linkFiles(inner, 'request', row.id, input));
    const deciding = (await requestAudience(tx, made.id)).filter((id) => id !== made.createdBy);
    await notify(tx, 'request_new', { ...about(made), detail: made.description, ...(asker.contact ? { guest: asker.contact } : {}) }, deciding);
    return made.id;
  });
}

export const addRequest = async (ctx: Ctx, input: z.output<typeof createRequest>): Promise<WorkRequest> => fresh(ctx, await insertRequest(ctx, input));

export async function changeRequest(ctx: Ctx, id: string, { version, ...input }: z.output<typeof updateRequest>): Promise<WorkRequest> {
  await updateRecord(ctx, 'request', requests, id, version, columns(input), async (tx, before) => {
    requirePending(before);
    return saveRelated(tx, before, input);
  });
  return fresh(ctx, id);
}

export const removeRequest = (ctx: Ctx, id: string): Promise<void> =>
  deleteRecord(ctx, 'request', requests, id, async (tx, row) => {
    if (!can(tx, 'request.delete_any')) requirePending(row);
  });

type Outcome = { status: 'declined'; declineReason: string } | { status: 'approved'; workorderId: string };

/** Waits for anyone deciding the same request, so it is decided once. */
async function decide(ctx: Ctx, id: string, outcome: Outcome, changes: Changes): Promise<void> {
  const row = await findRecord(ctx, requests, id, true);
  requirePending(row);
  const now = ctx.now();
  await ctx.db.update(requests).set({ ...outcome, decidedBy: ctx.userId, decidedAt: now, updatedAt: now, version: row.version + 1 }).where(eq(requests.id, id));
  await recordActivity(ctx, { subjectType: 'request', subjectId: id, verb: outcome.status, changes });
  if (row.createdBy) await notify(ctx, `request_${outcome.status}`, { ...about(row), detail: outcome.status === 'declined' ? outcome.declineReason : '' }, [row.createdBy]);
  await emailAsker(ctx, id, outcome.status, outcome.status === 'declined' ? outcome.declineReason : '');
}

export async function declineRequest(ctx: Ctx, id: string, reason: string): Promise<WorkRequest> {
  requirePermission(ctx, 'request.decide');
  await inTx(ctx, (tx) => decide(tx, id, { status: 'declined', declineReason: reason }, { reason: { from: null, to: reason } }));
  return fresh(ctx, id);
}

/** Before the work order is made, so that a request already decided is refused first. */
export async function requireUndecided(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx, 'request.decide');
  requirePending(await findRecord(ctx, requests, id, true));
}

/** Within the transaction that makes the work order. */
export const approveRequest = (ctx: Ctx, id: string, order: { id: string; number: number }): Promise<void> =>
  decide(ctx, id, { status: 'approved', workorderId: order.id }, { workOrder: { from: null, to: order.number } });
