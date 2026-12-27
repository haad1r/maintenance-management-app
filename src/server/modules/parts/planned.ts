import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import type { PlannedPart, plannedPartList } from '../../../shared/contracts/part';
import type { Ctx } from '../../core/context';
import { recordRefs, requireRecords } from '../../core/crud';
import type { Changes } from '../../db/schema/activity';
import { partUses, plannedParts } from '../../db/schema/costs';
import { locations } from '../../db/schema/locations';
import { parts, partStock } from '../../db/schema/parts';
import { workorders } from '../../db/schema/workorders';

/** For work orders and templates alike. */
export async function plannedOf(ctx: Ctx, ownerIds: string[]): Promise<Map<string, PlannedPart[]>> {
  const result = new Map<string, PlannedPart[]>(ownerIds.map((id) => [id, []]));
  if (!ownerIds.length) return result;
  const rows = await ctx.db
    .select()
    .from(plannedParts)
    .where(and(eq(plannedParts.organizationId, ctx.orgId), inArray(plannedParts.ownerId, ownerIds)))
    .orderBy(asc(plannedParts.position));
  const names = await recordRefs(ctx, parts, rows.map((r) => r.partId));
  const places = await recordRefs(ctx, locations, rows.map((r) => r.locationId));
  for (const r of rows) result.get(r.ownerId)!.push({ part: names.get(r.partId)!, location: places.get(r.locationId ?? '') ?? null, quantity: r.quantity });
  return result;
}

const inWords = (list: PlannedPart[]) => list.map((p) => `${p.quantity} × ${p.part.name}${p.location ? ` from ${p.location.name}` : ''}`);

/** Replaces the list. `rows` undefined means it is not being changed. */
export async function setPlanned(tx: Ctx, ownerId: string, rows: z.output<typeof plannedPartList> | undefined): Promise<Changes> {
  if (!rows) return {};
  const read = async () => (await plannedOf(tx, [ownerId])).get(ownerId)!;
  const before = await read();
  await requireRecords(tx, parts, 'parts', rows.map((r) => r.partId), before.map((p) => p.part.id));
  await requireRecords(tx, locations, 'parts', rows.flatMap((r) => r.locationId ?? []), before.flatMap((p) => p.location?.id ?? []));
  await tx.db.delete(plannedParts).where(eq(plannedParts.ownerId, ownerId));
  if (rows.length) await tx.db.insert(plannedParts).values(rows.map((r, position) => ({ ...r, organizationId: tx.orgId, ownerId, position })));
  const [from, to] = [inWords(before), inWords(await read())];
  return JSON.stringify(from) === JSON.stringify(to) ? {} : { parts: { from, to } };
}

export const hasPlanned = (): SQL => sql`exists (select 1 from ${plannedParts} where ${plannedParts.ownerId} = ${workorders.id})`;

/** Something planned is not there in the number still needed, after what was used already. */
export const lacksPlanned = (): SQL => {
  const used = sql`(select coalesce(sum(${partUses.quantity}), 0) from ${partUses}
    where ${partUses.workorderId} = ${workorders.id} and ${partUses.partId} = ${plannedParts.partId} and ${partUses.deletedAt} is null)`;
  const there = sql`(select coalesce(sum(${partStock.quantity}), 0) from ${partStock} join ${parts} on ${parts.id} = ${partStock.partId} and ${parts.deletedAt} is null
    where ${partStock.partId} = ${plannedParts.partId} and (${plannedParts.locationId} is null or ${partStock.locationId} = ${plannedParts.locationId}))`;
  return sql`exists (select 1 from ${plannedParts} where ${plannedParts.ownerId} = ${workorders.id}
    and ${plannedParts.quantity} > ${used} and ${plannedParts.quantity} - ${used} > ${there})`;
};

/** Planned for or used on a work order. */
export const usesPart = (ids?: string[]): SQL => {
  const among = (column: typeof plannedParts.partId | typeof partUses.partId) => (ids ? sql`and ${inArray(column, ids)}` : sql``);
  return sql`(exists (select 1 from ${plannedParts} where ${plannedParts.ownerId} = ${workorders.id} ${among(plannedParts.partId)})
    or exists (select 1 from ${partUses} where ${partUses.workorderId} = ${workorders.id} and ${partUses.deletedAt} is null ${among(partUses.partId)}))`;
};
