import { eq, sql } from 'drizzle-orm';
import { vendorContact, type VendorContact } from '../../../shared/contracts/vendor';
import { minus } from '../../../shared/stock';
import type { Ctx } from '../../core/context';
import type { Changes } from '../../db/schema/activity';
import { parts, partStock, stockMoves } from '../../db/schema/parts';
import { vendors } from '../../db/schema/vendors';
import { matchItems, type Item, type Known } from './match';
import { Mentioned, Places } from './names';
import { claimCodes, entryOf, inChunks, linksOf, otherEnds, saveEntries, touch } from './save';
import type { Line, Sheet } from './sheet';
import { plain, quantityOf } from './values';

type Stock = typeof partStock.$inferSelect;
interface Group extends Item<Known> {
  /** A part has one row for each place it is kept. */
  lines: Line[];
}

/** Rows about one part, which may have several because it is kept in several places. */
function groupsOf(lines: Line[]): Group[] {
  const groups = new Map<string, Group>();
  for (const line of lines) {
    const externalId = line.text('externalId');
    const code = line.text('code', 80);
    const name = line.required('name');
    const key = JSON.stringify(externalId ? ['id', externalId] : code ? ['code', code] : ['name', plain(name)]);
    const group = groups.get(key);
    if (!group) {
      groups.set(key, { line, lines: [line], id: crypto.randomUUID(), ...(externalId ? { externalId } : {}), ...(code ? { code } : {}), name, place: '', known: null });
      continue;
    }
    group.lines.push(line);
    if (plain(name) !== plain(group.name)) line.problem(`Line ${group.line.at} has the same ${externalId ? 'ID' : 'barcode'} but is called “${group.name}”.`);
    if (code && group.code && code !== group.code) line.problem(`Line ${group.line.at} is the same part with another barcode.`);
    if (code) group.code ??= code;
  }
  return [...groups.values()];
}

/** Every row is read, so that each mistake is found; the first that says something counts. */
const first = <T>(lines: Line[], read: (line: Line) => T | undefined): T | undefined => lines.map(read).find((v) => v !== undefined);

export async function readParts(tx: Ctx, sheet: Sheet): Promise<() => Promise<string[]>> {
  const records = await tx.db.select().from(parts).where(eq(parts.organizationId, tx.orgId));
  const places = await Places.load(tx);
  const mentioned = await Mentioned.load(tx, 'vendor');
  const linked = await linksOf(tx, 'part');
  const stock = new Map<string, Map<string, Stock>>();
  for (const s of await tx.db.select().from(partStock).where(eq(partStock.organizationId, tx.orgId)).orderBy(partStock.position)) {
    if (!stock.has(s.partId)) stock.set(s.partId, new Map());
    stock.get(s.partId)!.set(s.locationId, s);
  }
  const groups = groupsOf(sheet.lines);
  matchItems('part', groups, records);
  const kept = groups.filter((g) => !g.skip);
  const saveCodes = await claimCodes(tx, 'part', kept);

  const rows: Stock[] = [];
  const moves: (typeof stockMoves.$inferInsert)[] = [];
  const inWords = (s: Stock) => [places.name(s.locationId), s.area, s.minimum !== null && `minimum ${s.minimum}`, `${s.quantity} there`].filter(Boolean).join(', ');
  const readStock = (g: Group): Changes => {
    const had = stock.get(g.id) ?? new Map<string, Stock>();
    const now = new Map(had);
    const seen = new Map<string, Line>();
    for (const line of g.lines) {
      const location = places.read(line);
      const quantity = line.number('quantity', quantityOf, 'a number of 0 or more');
      const minimum = line.number('minimum', quantityOf, 'a number of 0 or more');
      const area = line.text('area', 100);
      if (!location) {
        if (quantity && !line.get('location')) line.problem(`There are ${quantity}, but the location is empty. Say where they are kept.`);
        continue;
      }
      const twin = seen.get(location.id);
      if (twin) line.problem(`Line ${twin.at} is the same part at the same location.`);
      seen.set(location.id, line);
      const before = had.get(location.id);
      const after: Stock = {
        ...(before ?? { organizationId: tx.orgId, partId: g.id, locationId: location.id, area: '', quantity: 0, minimum: null, maximum: null, position: now.size }),
        ...(quantity === undefined ? {} : { quantity }), ...(minimum === undefined ? {} : { minimum }), ...(area === undefined ? {} : { area }),
      };
      if (after.maximum !== null && after.minimum !== null && after.maximum < after.minimum) line.problem(`The minimum is more than the maximum of ${after.maximum} set here.`);
      if (before && JSON.stringify(before) === JSON.stringify(after)) continue;
      if (before && after.quantity !== before.quantity) line.warn(`${before.quantity} of “${g.name}” are on record at ${location.name}. This becomes ${after.quantity}.`);
      now.set(location.id, after);
      rows.push(after);
      const change = minus(after.quantity, before?.quantity ?? 0);
      if (change) moves.push({ organizationId: tx.orgId, partId: g.id, locationId: location.id, change, after: after.quantity, reason: before ? 'adjusted' : 'initial', note: 'Imported', by: tx.userId || null, at: tx.now() });
    }
    const [from, to] = [[...had.values()].map(inWords), [...now.values()].map(inWords)];
    return JSON.stringify(from) === JSON.stringify(to) ? {} : { stock: { from, to } };
  };
  const entries = kept.map((g) =>
    entryOf(g.id, g.known as (Known & { version: number }) | null, {
      externalId: g.externalId, name: g.name, code: g.code,
      description: first(g.lines, (l) => l.text('description', 10_000)), unitCostCents: first(g.lines, (l) => l.cents('unitCost')), types: first(g.lines, (l) => l.types()),
    }, {
      extra: readStock(g),
      links: [{ toType: 'vendor', field: 'vendorIds', ids: first(g.lines, (l) => mentioned.read(l, 'vendors')), had: linked(g.id, 'vendor'), name: mentioned.name }],
    }),
  );
  return async () => {
    const made = await mentioned.save();
    const saved = await saveEntries(tx, sheet, 'part', parts, entries, { types: [] });
    await saveCodes();
    await inChunks(rows, (some) => tx.db.insert(partStock).values(some).onConflictDoUpdate({ target: [partStock.partId, partStock.locationId], set: { quantity: sql`excluded.quantity`, minimum: sql`excluded.minimum`, area: sql`excluded.area` } }));
    await inChunks(moves, (some) => tx.db.insert(stockMoves).values(some));
    await touch(tx, vendors, mentioned.existing(otherEnds(saved, 'vendor')));
    return made ? ['vendor'] : [];
  };
}

/** The file knows one contact. It fills in the one it fits, or is added to the others. */
function contactsWith(line: Line, had: VendorContact[]): VendorContact[] | undefined {
  const [name, email, phone] = [line.text('contactName'), line.text('contactEmail'), line.text('contactPhone')];
  if (!name && !email && !phone) return undefined;
  if (!vendorContact.safeParse({ name, email, phone }).success) {
    if (email) line.problem(`Contact Email “${email.slice(0, 60)}” is not an email address.`);
    return undefined;
  }
  const fits = (c: VendorContact) => (email && c.email ? plain(c.email) === plain(email) : name ? plain(c.name) === plain(name) : !email && c.phone === phone);
  const at = had.findIndex(fits);
  const merged = { role: '', ...had[at], name: name ?? had[at]?.name ?? '', email: email ?? had[at]?.email ?? '', phone: phone ?? had[at]?.phone ?? '' };
  return at < 0 ? [...had, merged] : had.map((c, n) => (n === at ? merged : c));
}

export async function readVendors(tx: Ctx, sheet: Sheet): Promise<() => Promise<string[]>> {
  const records = await tx.db.select().from(vendors).where(eq(vendors.organizationId, tx.orgId));
  const items = sheet.lines.map((line): Item<(typeof records)[number]> => {
    const externalId = line.text('externalId');
    return { line, id: crypto.randomUUID(), ...(externalId ? { externalId } : {}), name: line.required('name'), place: '', known: null };
  });
  matchItems('vendor', items, records);
  const entries = items.filter((i) => !i.skip).map((i) =>
    entryOf(i.id, i.known, { externalId: i.externalId, name: i.name, description: i.line.text('description', 10_000), contacts: contactsWith(i.line, i.known?.contacts ?? []) }),
  );
  return async () => {
    await saveEntries(tx, sheet, 'vendor', vendors, entries, { types: [], contacts: [] });
    return [];
  };
}
