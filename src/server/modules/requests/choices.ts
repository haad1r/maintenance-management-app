import { inArray } from 'drizzle-orm';
import type { PlaceChoice } from '../../../shared/contracts/request';
import type { Page } from '../../../shared/filters';
import type { Ctx } from '../../core/context';
import { listQuery, type ListParams } from '../../core/listing';
import { Tree } from '../../core/tree';
import { assets } from '../../db/schema/assets';
import { locations } from '../../db/schema/locations';

/** Names only. `only` limits it to these records. */
export async function placeChoices(ctx: Ctx, kind: 'location' | 'asset', params: ListParams, only?: string[]): Promise<Page<PlaceChoice>> {
  const table = kind === 'location' ? locations : assets;
  const spec = { table, searchable: [table.name], filters: {}, sorts: { name: table.name }, defaultSort: 'name:asc', ...(only ? { where: inArray(table.id, only) } : {}) };
  const { items, total } = await listQuery(ctx, spec, { ...params, filter: [], sort: 'name:asc' });
  const tree = await Tree.load(ctx, table);
  return { items: items.map(({ id, name }) => ({ id, name, within: tree.path(id).map((p) => p.name).join(' / ') })), total };
}
