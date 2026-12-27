import { eq } from 'drizzle-orm';
import type { Ctx } from '../../core/context';
import { users } from '../../db/schema/auth';
import { categories } from '../../db/schema/categories';
import { locations } from '../../db/schema/locations';
import { memberships } from '../../db/schema/org';
import { teams } from '../../db/schema/teams';
import { vendors } from '../../db/schema/vendors';
import { Finder, type Found, type Node } from './finder';
import { inChunks, remember } from './save';
import type { Line } from './sheet';
import { listOf, plain } from './values';

const TABLES = { vendor: vendors, team: teams, category: categories };
type Kind = keyof typeof TABLES;
const LONGEST: Record<Kind, number> = { vendor: 200, team: 80, category: 200 };

interface Named {
  id: string;
  name: string;
  /** A deleted one stays deleted; one of several with this name is nobody's guess. */
  state: 'live' | 'new' | 'deleted' | 'several';
}

/** Vendors, teams or categories that a file mentions. Those that are missing are made. */
export class Mentioned {
  private names = new Map<string, Named>();
  private byId = new Map<string, string>();
  private constructor(private tx: Ctx, private kind: Kind) {}

  static async load(tx: Ctx, kind: Kind): Promise<Mentioned> {
    const t = TABLES[kind] as typeof teams;
    const rows = await tx.db.select({ id: t.id, name: t.name, deletedAt: t.deletedAt }).from(t).where(eq(t.organizationId, tx.orgId));
    const all = new Mentioned(tx, kind);
    for (const { id, name, deletedAt } of rows) {
      all.byId.set(id, name);
      const same = all.names.get(plain(name));
      if (deletedAt) {
        if (!same) all.names.set(plain(name), { id, name, state: 'deleted' });
      } else all.names.set(plain(name), { id, name, state: same && same.state !== 'deleted' ? 'several' : 'live' });
    }
    return all;
  }

  /** Undefined when the file says nothing that can be used, so that nothing is changed. */
  read(line: Line, key: string): string[] | undefined {
    const cell = line.get(key);
    if (cell === undefined) return undefined;
    const ids = listOf(cell, (n) => this.names.has(plain(n))).flatMap((name) => {
      let one = this.names.get(plain(name));
      if (!one) {
        if (name.length > LONGEST[this.kind]) {
          line.problem(`${line.label(key)} has a name longer than ${LONGEST[this.kind]} characters.`);
          return [];
        }
        one = { id: crypto.randomUUID(), name, state: 'new' };
        this.names.set(plain(name), one);
        this.byId.set(one.id, name);
        line.warn(`The ${this.kind} “${name}” is not here yet and will be added.`);
      }
      if (one.state === 'several') line.problem(`Several ${this.kind === 'category' ? 'categories' : `${this.kind}s`} are called “${name}”.`);
      if (one.state === 'deleted') line.warn(`The ${this.kind} “${name}” was deleted here, so it is left out.`);
      return one.state === 'live' || one.state === 'new' ? [one.id] : [];
    });
    return ids.length ? ids : undefined;
  }
  name = (id: string): string => this.byId.get(id) ?? '';

  private get fresh() {
    return [...this.names.values()].filter((n) => n.state === 'new');
  }
  /** Those that were here before, for telling whoever is editing them. */
  existing = (ids: string[]): string[] => {
    const fresh = new Set(this.fresh.map((n) => n.id));
    return ids.filter((id) => !fresh.has(id));
  };
  /** Returns whether any were made. */
  async save(): Promise<boolean> {
    const { tx, kind, fresh } = this;
    const now = tx.now();
    const rows = fresh.map(({ id, name }) => ({ id, name, organizationId: tx.orgId, createdBy: tx.userId || null, createdAt: now, updatedAt: now }));
    if (kind === 'vendor') await inChunks(rows, (some) => tx.db.insert(vendors).values(some.map((r) => ({ ...r, types: [], contacts: [] }))));
    else await inChunks(rows, (some) => tx.db.insert(TABLES[kind] as typeof teams).values(some));
    await remember(tx, kind, rows);
    return rows.length > 0;
  }
}

export interface Place extends Node {
  parentId: string | null;
  customerId: string | null;
}
/** Locations as they are here, found by name, path or original ID. */
export class Places {
  private finder: Finder<Place>;
  private byId: Map<string, Place>;
  private constructor(places: Place[]) {
    this.byId = new Map(places.map((p) => [p.id, p]));
    this.finder = new Finder(places, (p) => this.byId.get(p.parentId ?? ''));
  }
  static async load(tx: Ctx): Promise<Places> {
    const rows = await tx.db.select().from(locations).where(eq(locations.organizationId, tx.orgId));
    return new Places(rows.map(({ id, name, externalId, parentId, customerId, deletedAt }) => ({ id, name, externalId, parentId, customerId, deleted: deletedAt !== null })));
  }
  find = (text: string) => this.finder.find(text);
  get = (id: string | null | undefined) => this.byId.get(id ?? '');
  name = (id: string): string => this.byId.get(id)?.name ?? '';

  /** The location in a cell. One that is missing is a problem, unless `past` says it is only history. */
  read(line: Line, past = false): Place | undefined {
    return settled(line, 'location', line.get('location'), this.find, past);
  }
}

/** Says what is wrong with a name in a cell, if anything. */
export function settled<N>(line: Line, noun: string, text: string | undefined, find: (text: string) => Found<N>, past = false): N | undefined {
  if (text === undefined) return undefined;
  const found = find(text);
  if (found === 'deleted') line.warn(`The ${noun} “${text}” was deleted here, so it is left empty.`);
  else if (found === 'none' || found === 'several') {
    const why = found === 'none' ? `The ${noun} “${text}” is not here` : `Several are called “${text}”, so it is not clear which ${noun} is meant`;
    if (past) line.warn(`${why}, so it is left empty.`);
    else line.problem(found === 'none' ? `${why}. Import or add it first.` : `${why}. Write where it is, such as “Building / ${text}”.`);
  } else return found as N;
  return undefined;
}

export interface Someone {
  id: string;
  name: string;
  email: string;
  active: boolean;
}
export class People {
  private byName = new Map<string, Someone[]>();
  private byEmail = new Map<string, Someone>();
  private byId = new Map<string, Someone>();

  static async load(tx: Ctx): Promise<People> {
    const rows = await tx.db.select({ id: users.id, name: users.name, email: users.email, status: memberships.status }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(eq(memberships.organizationId, tx.orgId));
    const all = new People();
    for (const { status, ...r } of rows) {
      const person = { ...r, active: status === 'active' };
      all.byId.set(r.id, person);
      all.byEmail.set(plain(r.email), person);
      all.byName.set(plain(r.name), [...(all.byName.get(plain(r.name)) ?? []), person]);
    }
    return all;
  }
  name = (id: string): string => this.byId.get(id)?.name ?? '';

  /** Whoever is not found is left out, with a warning. People who left can still have done work, but get no new work. */
  read(line: Line, key: string, past = true): string[] | undefined {
    const cell = line.get(key);
    if (cell === undefined) return undefined;
    const ids = listOf(cell, (n) => this.byName.has(plain(n)) || this.byEmail.has(plain(n))).flatMap((text) => {
      const email = this.byEmail.get(plain(text));
      const named = this.byName.get(plain(text)) ?? [];
      const active = named.filter((p) => p.active);
      const fitting = email ? [email] : active.length ? active : named;
      const [one] = fitting;
      if (fitting.length === 1 && (past || one!.active)) return [one!.id];
      line.warn(`${line.label(key)}: ${!one ? `nobody here is called “${text}”` : fitting.length > 1 ? `several people are called “${text}”` : `“${text}” is deactivated`}, so this is left out.`);
      return [];
    });
    return ids.length ? [...new Set(ids)] : undefined;
  }
}
