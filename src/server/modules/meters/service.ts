import { sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { createMeter, Meter, updateMeter } from '../../../shared/contracts/meter';
import type { Page } from '../../../shared/filters';
import { type Ctx, inTx } from '../../core/context';
import { changeReference, createRecord, deleteRecord, findRecord, recordRefs, updateRecord } from '../../core/crud';
import { listQuery, textFilter, uuidFilter, yesOrNo, type ListParams, type ListSpec } from '../../core/listing';
import { personRefs } from '../../core/people';
import { requirePermission } from '../../core/permissions';
import { withinFilter } from '../../core/tree';
import type { Changes } from '../../db/schema/activity';
import { assets } from '../../db/schema/assets';
import { locations } from '../../db/schema/locations';
import { meters } from '../../db/schema/meters';
import { filesOf, linkFiles } from '../files/service';
import { wallClock } from '../workorders/dates';
import { type MeterRow, settleMeter } from './readings';

type Input = Omit<z.output<typeof updateMeter>, 'version'>;

const today = (ctx: Ctx) => wallClock(ctx.now(), ctx.timeZone).date;

export const spec: ListSpec<typeof meters> = {
  table: meters,
  searchable: [meters.name, meters.description, meters.unit],
  filters: {
    asset: uuidFilter(meters.assetId),
    location: withinFilter(meters.locationId, locations),
    unit: textFilter(meters.unit),
    overdue: yesOrNo((ctx) => sql`coalesce(${meters.nextDue} < ${today(ctx)}::date, false)`),
  },
  sorts: { name: meters.name, nextDue: meters.nextDue, lastAt: meters.lastAt, createdAt: meters.createdAt, updatedAt: meters.updatedAt },
  defaultSort: 'name:asc',
};

async function present(ctx: Ctx, rows: MeterRow[]): Promise<Meter[]> {
  if (!rows.length) return [];
  const files = await filesOf(ctx, 'meter', rows.map((r) => r.id));
  const assetsById = await recordRefs(ctx, assets, rows.map((r) => r.assetId));
  const locationsById = await recordRefs(ctx, locations, rows.map((r) => r.locationId));
  const people = await personRefs(ctx, rows.map((r) => r.createdBy));
  const now = today(ctx);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    unit: r.unit,
    asset: assetsById.get(r.assetId ?? '') ?? null,
    location: locationsById.get(r.locationId ?? '') ?? null,
    frequency: r.frequency,
    last: r.lastAt && { value: r.lastValue!, at: r.lastAt },
    nextDue: r.nextDue,
    overdue: r.nextDue !== null && r.nextDue < now,
    ...files.get(r.id)!,
    createdBy: people.get(r.createdBy ?? '') ?? null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    version: r.version,
  }));
}

const fresh = async (ctx: Ctx, id: string) => (await present(ctx, [await findRecord(ctx, meters, id)]))[0]!;

const references = async (ctx: Ctx, before: Pick<MeterRow, 'assetId' | 'locationId'>, input: Input): Promise<Changes> => ({
  ...(await changeReference(ctx, assets, 'assetId', before.assetId, input.assetId)),
  ...(await changeReference(ctx, locations, 'locationId', before.locationId, input.locationId)),
});

const columns = ({ pictures, files, ...rest }: Input) => rest;

export async function listMeters(ctx: Ctx, params: ListParams): Promise<Page<Meter>> {
  requirePermission(ctx, 'meter.view');
  const { items, total } = await listQuery(ctx, spec, params);
  return { items: await present(ctx, items), total };
}

export async function getMeter(ctx: Ctx, id: string): Promise<Meter> {
  requirePermission(ctx, 'meter.view');
  return fresh(ctx, id);
}

export async function addMeter(ctx: Ctx, input: z.output<typeof createMeter>): Promise<Meter> {
  const row = await createRecord(ctx, 'meter', meters, columns(input), (tx) => references(tx, { assetId: null, locationId: null }, input), async (tx, made) => {
    await linkFiles(tx, 'meter', made.id, input);
    await settleMeter(tx, made.id);
  });
  return fresh(ctx, row.id);
}

export async function changeMeter(ctx: Ctx, id: string, { version, ...input }: z.output<typeof updateMeter>): Promise<Meter> {
  await inTx(ctx, async (all) => {
    await updateRecord(all, 'meter', meters, id, version, columns(input), async (tx, before) => ({
      ...(await references(tx, before, input)),
      ...(await linkFiles(tx, 'meter', id, input)),
    }));
    await settleMeter(all, id);
  });
  return fresh(ctx, id);
}

export const removeMeter = (ctx: Ctx, id: string) => deleteRecord(ctx, 'meter', meters, id);
