import { eq } from 'drizzle-orm';
import type { Ctx } from '../../core/context';
import { assets, assetStatusEvents } from '../../db/schema/assets';
import { locations } from '../../db/schema/locations';
import { vendors } from '../../db/schema/vendors';
import { Finder, isAt, pathOf, type Node } from './finder';
import { matchItems, type Item } from './match';
import { Mentioned, Places, settled, type Place } from './names';
import { claimCodes, entryOf, inChunks, linksOf, otherEnds, saveEntries, touch } from './save';
import type { Line, Sheet } from './sheet';
import { plain } from './values';

type Known = Pick<typeof locations.$inferSelect, 'id' | 'name' | 'externalId' | 'code' | 'deletedAt' | 'parentId' | 'version'>;
interface TreeNode extends Node {
  parentId: string | null;
  item?: Item<Known>;
  state: 'unread' | 'reading' | 'read';
}

const itemOf = (line: Line): Item<Known> => {
  const externalId = line.text('externalId');
  const code = line.text('code', 80);
  return { line, id: crypto.randomUUID(), ...(externalId ? { externalId } : {}), ...(code ? { code } : {}), name: line.required('name'), place: '', known: null };
};

/** Whether what is here has the parent that the file names. */
function fitsParent(records: Known[]): (line: Line) => ((known: Known) => boolean) | undefined {
  const byId = new Map(records.map((r) => [r.id, { ...r, deleted: false }]));
  const parentOf = (r: Known) => byId.get(r.parentId ?? '');
  return (line) => {
    const id = line.get('parentId');
    const name = line.get('parent');
    if (!id && !name) return undefined;
    return (known) => {
      const parent = parentOf(known);
      return !!parent && ((!!id && parent.externalId === id) || (!!name && isAt(pathOf(parent, parentOf), name)));
    };
  };
}

/** Finds each row's parent, also when that comes later in the file, and puts parents before what is in them. */
function settleParents(noun: string, items: Item<Known>[], records: Known[]): { parentOf: Map<string, string>; order: Map<string, number>; name: (id: string) => string } {
  const inFile = new Map(items.map((i) => [i.id, i]));
  const nodes = new Map<string, TreeNode>();
  for (const r of records) {
    const item = inFile.get(r.id);
    nodes.set(r.id, { id: r.id, name: item?.name || r.name, externalId: item?.externalId ?? r.externalId, parentId: r.parentId, deleted: r.deletedAt !== null, state: 'unread', ...(item ? { item } : {}) });
  }
  // Rows that are left out are known too, so that what is in them can say so.
  for (const item of items) if (!item.known) nodes.set(item.id, { id: item.id, name: item.name, externalId: item.externalId ?? null, parentId: null, deleted: !!item.skip, state: 'unread', item });

  const parentOf = new Map<string, string>();
  const above = (n: TreeNode): TreeNode | undefined => {
    if (n.item && !n.item.skip && n.state === 'unread') {
      n.state = 'reading';
      const parent = read(n, n.item.line);
      n.state = 'read';
      if (parent) {
        n.parentId = parent.id;
        parentOf.set(n.id, parent.id);
      }
    }
    return nodes.get(n.parentId ?? '');
  };
  const finder = new Finder(nodes.values(), above);
  const read = (n: TreeNode, line: Line): TreeNode | undefined => {
    const id = line.get('parentId');
    const name = line.get('parent');
    const byId = id ? finder.byId(id) : 'none';
    if (typeof byId === 'object') return byId;
    if (!name) return settled<TreeNode>(line, `parent ${noun}`, id, () => byId);
    return settled<TreeNode>(line, `parent ${noun}`, name, (t) => {
      // The name of the record itself may mean another one that is called the same.
      const other = finder.find(t, { not: n });
      return other === 'none' && finder.find(t) === n ? n : other;
    });
  };

  const order = new Map<string, number>();
  for (const start of nodes.values()) {
    const way: TreeNode[] = [];
    const seen = new Set<TreeNode>();
    let at: TreeNode | undefined = start;
    while (at && !order.has(at.id) && !seen.has(at)) {
      seen.add(at);
      way.push(at);
      at = above(at);
    }
    if (at && seen.has(at)) for (const n of way.slice(way.indexOf(at))) n.item?.line.problem(`“${n.name}” would be inside itself. Change its parent ${noun}.`);
    let depth = at ? (order.get(at.id) ?? 0) : 0;
    for (const n of way.reverse()) order.set(n.id, ++depth);
  }
  return { parentOf, order, name: (id) => nodes.get(id)?.name ?? '' };
}

/** Returns what to do once nothing is wrong. */
export async function readLocations(tx: Ctx, sheet: Sheet): Promise<() => Promise<string[]>> {
  const records = await tx.db.select().from(locations).where(eq(locations.organizationId, tx.orgId));
  const items = sheet.lines.map(itemOf);
  const fitting = fitsParent(records);
  for (const i of items) {
    const fits = fitting(i.line);
    if (fits) i.fits = fits;
    i.place = plain(i.line.get('parentId') ?? i.line.get('parent') ?? '');
  }
  matchItems('location', items, records);
  const { parentOf, order, name } = settleParents('location', items, records);
  const kept = items.filter((i) => !i.skip);
  const saveCodes = await claimCodes(tx, 'location', kept);
  const entries = kept.map((i) =>
    entryOf(i.id, i.known, {
      externalId: i.externalId, name: i.name, code: i.code, parentId: parentOf.get(i.id),
      address: i.line.text('address', 500), description: i.line.text('description', 10_000),
    }, { names: { parentId: name } }),
  );
  return async () => {
    await saveEntries(tx, sheet, 'location', locations, entries.sort((a, b) => order.get(a.id)! - order.get(b.id)!));
    await saveCodes();
    return [];
  };
}

const yearOf = (text: string) => (/^\d{4}$/.test(text) && Number(text) >= 1800 && Number(text) <= 2200 ? Number(text) : null);

export async function readAssets(tx: Ctx, sheet: Sheet): Promise<() => Promise<string[]>> {
  const records = await tx.db.select().from(assets).where(eq(assets.organizationId, tx.orgId));
  const places = await Places.load(tx);
  const mentioned = await Mentioned.load(tx, 'vendor');
  const linked = await linksOf(tx, 'asset');
  const locationOf = new Map<Item<Known>, Place | undefined>();
  const fitting = fitsParent(records);
  const full = new Map(records.map((r) => [r.id, r]));
  const items = sheet.lines.map(itemOf);
  for (const i of items) {
    const location = places.read(i.line);
    const serial = i.line.get('serialNumber');
    const inParent = fitting(i.line);
    locationOf.set(i, location);
    if (location || serial || inParent) i.fits = (r) => (!location || full.get(r.id)!.locationId === location.id) && (!serial || full.get(r.id)!.serialNumber === serial) && (!inParent || inParent(r));
    i.place = JSON.stringify([location?.id, serial, plain(i.line.get('parentId') ?? i.line.get('parent') ?? '')]);
  }
  matchItems('asset', items, records);
  const { parentOf, order, name } = settleParents('asset', items, records);
  const kept = items.filter((i) => !i.skip);
  const saveCodes = await claimCodes(tx, 'asset', kept);
  const entries = kept.map((i) =>
    entryOf(i.id, i.known, {
      externalId: i.externalId, name: i.name, code: i.code, parentId: parentOf.get(i.id), locationId: locationOf.get(i)?.id,
      description: i.line.text('description', 10_000), manufacturer: i.line.text('manufacturer'), model: i.line.text('model'), serialNumber: i.line.text('serialNumber'),
      year: i.line.number('year', yearOf, 'a four-digit year'), types: i.line.types(),
    }, {
      names: { parentId: name, locationId: places.name },
      links: [{ toType: 'vendor', field: 'vendorIds', ids: mentioned.read(i.line, 'vendors'), had: linked(i.id, 'vendor'), name: mentioned.name }],
    }),
  );
  return async () => {
    const made = await mentioned.save();
    const saved = await saveEntries(tx, sheet, 'asset', assets, entries.sort((a, b) => order.get(a.id)! - order.get(b.id)!), { types: [] });
    await saveCodes();
    await inChunks(saved.filter((e) => !e.before), (some) => tx.db.insert(assetStatusEvents).values(some.map((e) => ({ organizationId: tx.orgId, assetId: e.id, status: 'online' as const, at: tx.now(), by: tx.userId || null }))));
    await touch(tx, vendors, mentioned.existing(otherEnds(saved, 'vendor')));
    return made ? ['vendor'] : [];
  };
}
