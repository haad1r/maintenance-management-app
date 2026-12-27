import type { Line } from './sheet';
import { plain } from './values';

export interface Known {
  id: string;
  name: string;
  externalId: string | null;
  code?: string | null;
  deletedAt: Date | null;
}
export interface Item<K extends Known> {
  line: Line;
  id: string;
  externalId?: string;
  code?: string;
  name: string;
  /** What tells it from others of the same name, such as where it is. */
  place: string;
  /** Whether a record is where the file says. Left out when the file does not say. */
  fits?: (known: K) => boolean;
  /** The record this row is about. Null for a new one. */
  known: K | null;
  /** Nothing is done with this row. */
  skip?: boolean;
}

/**
 * Decides which record each row is about: by original ID, code, then name.
 * All rows go through one step before the next, so that a name never takes a record whose ID comes later in the file.
 */
export function matchItems<K extends Known>(noun: string, items: Item<K>[], records: K[]): void {
  const live = records.filter((r) => !r.deletedAt);
  const deleted = records.filter((r) => r.deletedAt);
  const taken = new Map<K, Item<K>>();
  const open = () => items.filter((i) => !i.known && !i.skip);
  const take = (item: Item<K>, known: K) => {
    const other = taken.get(known);
    if (other) {
      item.line.problem(`This is the same ${noun} as on line ${other.line.at}.`);
      item.skip = true;
      return;
    }
    taken.set(known, item);
    item.known = known;
    item.id = known.id;
  };
  const leaveDeleted = (item: Item<K>) => {
    item.line.warn(`“${item.name}” was deleted here, so it is left out.`);
    item.skip = true;
  };

  const byId = new Map(live.flatMap((r) => (r.externalId ? [[r.externalId, r] as const] : [])));
  const deletedIds = new Set(deleted.flatMap((r) => r.externalId ?? []));
  const inFile = new Map<string, Item<K>>();
  for (const item of items) {
    if (!item.externalId) continue;
    const twin = inFile.get(item.externalId);
    if (twin) {
      item.line.problem(`This has the same ID as line ${twin.line.at}.`);
      item.skip = true;
      continue;
    }
    inFile.set(item.externalId, item);
    const known = byId.get(item.externalId);
    if (known) take(item, known);
    else if (deletedIds.has(item.externalId)) leaveDeleted(item);
  }

  // A record that came with another ID is another record, whatever it is called.
  const mayBe = (item: Item<K>, r: K) => !(item.externalId && r.externalId);
  const byCode = new Map(live.flatMap((r) => (r.code ? [[r.code, r] as const] : [])));
  for (const item of open()) {
    const known = item.code ? byCode.get(item.code) : undefined;
    if (known && !taken.has(known) && mayBe(item, known)) take(item, known);
  }

  const byName = new Map<string, K[]>();
  for (const r of live) {
    const same = byName.get(plain(r.name));
    if (same) same.push(r);
    else byName.set(plain(r.name), [r]);
  }
  const namesakes = (item: Item<K>) => (byName.get(plain(item.name)) ?? []).filter((r) => !taken.has(r) && mayBe(item, r));
  for (const item of open()) {
    const there = item.fits ? namesakes(item).filter(item.fits) : [];
    if (there.length === 1) take(item, there[0]!);
  }
  for (const item of open()) {
    const same = namesakes(item);
    if (same.length === 1) take(item, same[0]!);
    if (same.length > 1) {
      item.line.problem(`Several here are called “${item.name}”. Give this one an ID or a barcode, so that it is clear which is meant.`);
      item.skip = true;
    }
  }

  // Without an ID, only the name and the place tell rows apart.
  const key = (item: Item<K>) => JSON.stringify([plain(item.name), item.place]);
  const first = new Map<string, Item<K>>();
  for (const item of items) {
    const twin = first.get(key(item));
    if (!twin) first.set(key(item), item);
    else if (!item.skip && item.name && !(item.externalId && twin.externalId) && !item.known) {
      item.line.problem(`This has the same name as line ${twin.line.at}. Give each an ID or a barcode, so that they can be told apart.`);
      item.skip = true;
    }
  }
  const deletedNames = new Set(deleted.map((r) => plain(r.name)));
  for (const item of open()) if (!item.externalId && !byName.has(plain(item.name)) && deletedNames.has(plain(item.name))) leaveDeleted(item);
}
