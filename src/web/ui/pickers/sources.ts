import { Bookmark, Building2, Cog, Gauge, ListChecks, type LucideIcon, MapPin, Network, Store, Tag, User, Users, Wrench } from 'lucide-react';
import type { Asset } from '@shared/contracts/asset';
import type { Category } from '@shared/contracts/category';
import type { RecordRef } from '@shared/contracts/common';
import type { Customer } from '@shared/contracts/customer';
import type { Location } from '@shared/contracts/location';
import type { Meter } from '@shared/contracts/meter';
import type { Part } from '@shared/contracts/part';
import type { Person, PersonRef, Team, TeamRef } from '@shared/contracts/people';
import type { Procedure } from '@shared/contracts/procedure';
import type { Plan } from '@shared/contracts/plan';
import type { PlaceChoice } from '@shared/contracts/request';
import type { Template } from '@shared/contracts/template';
import type { Vendor } from '@shared/contracts/vendor';
import type { Filter, Page } from '@shared/filters';
import { api, ApiError } from '../../api';
import type { ChoiceKind } from '../form/fields';
import { units } from '../form/numbers';

/** One thing that can be chosen, or already is. */
export interface PickItem {
  id: string;
  name: string;
  detail?: string | undefined;
  /** Why a chosen item is no longer offered. */
  gone?: 'deleted' | 'deactivated';
  kind?: 'person' | 'team';
  avatarUrl?: string | null;
  colour?: string;
  childCount?: number;
  /** Whose it is, which work there starts with. */
  customer?: PickItem;
}
export interface PickSource {
  /** The collection, so live changes refresh the choices. */
  key: string;
  icon?: LucideIcon;
  /** Without a search, `parentId` null gives the top level of a tree. */
  load(q: string, parentId: string | null): Promise<{ items: PickItem[]; more: boolean }>;
  /** Finds a chosen item by id, for filters kept in the address. */
  get(id: string): Promise<PickItem>;
}

export interface ListQuery {
  q?: string;
  filter?: Filter[];
  sort?: string;
  limit?: number;
  offset?: number;
}
export function listUrl(path: string, { q, filter, sort, limit, offset }: ListQuery, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams(extra);
  if (q) p.set('q', q);
  if (filter?.length) p.set('filter', JSON.stringify(filter));
  if (sort) p.set('sort', sort);
  if (limit) p.set('limit', String(limit));
  if (offset !== undefined) p.set('offset', String(offset));
  return `${path}${path.includes('?') ? '&' : '?'}${p}`;
}

const gone = (id: string): PickItem => ({ id, name: 'No longer available', gone: 'deleted' });
const orGone = (id: string) => (err: unknown) => {
  if (err instanceof ApiError && err.code === 'not_found') return gone(id);
  throw err;
};

function recordSource<T extends { id: string }>(path: string, icon: LucideIcon, toItem: (t: T) => PickItem, opts: { tree?: boolean; filter?: Filter[] } = {}): PickSource {
  return {
    key: path.slice(1),
    icon,
    async load(q, parentId) {
      const place: Filter[] = !opts.tree || q ? [] : [parentId ? { field: 'parent', op: 'in', values: [parentId] } : { field: 'parent', op: 'is_empty' }];
      const { items, total } = await api<Page<T>>(listUrl(path, { q, filter: [...(opts.filter ?? []), ...place], limit: 100 }));
      return { items: items.map(toItem), more: total > items.length };
    },
    get: (id) => api<T>(`${path}/${id}`).then(toItem).catch(orGone(id)),
  };
}

// From what a record holds to what a picker shows.
export const refItem = (r: RecordRef): PickItem => ({ id: r.id, name: r.name, ...(r.deleted ? { gone: 'deleted' as const } : {}) });
export const personItem = (p: PersonRef): PickItem => ({ id: p.id, name: p.name, kind: 'person', avatarUrl: p.avatarUrl, ...(p.active ? {} : { gone: 'deactivated' as const }) });
export const teamItem = (t: TeamRef): PickItem => ({ id: t.id, name: t.name, kind: 'team', colour: t.colour });

const ownedBy = ({ customer }: { customer: RecordRef | null }) => (customer && !customer.deleted ? { customer: refItem(customer) } : {});

const within = (path: RecordRef[]) => path.map((p) => p.name).join(' / ') || undefined;
export const locationSource = recordSource<Location>('/locations', MapPin, (l) => ({ id: l.id, name: l.name, detail: within(l.path), childCount: l.childCount, ...ownedBy(l) }), { tree: true });
export const assetSource = recordSource<Asset>('/assets', Network, (a) => ({ id: a.id, name: a.name, detail: within(a.path) ?? a.location?.name, childCount: a.childCount, ...ownedBy(a) }), { tree: true });
export const partSource = recordSource<Part>('/parts', Cog, (p) => ({ id: p.id, name: p.name, detail: `${units(p.quantity)} in stock` }));
/** The unit is its detail, which forms show beside the field. */
const meterItem = (m: Meter): PickItem => ({ id: m.id, name: m.name, detail: m.unit });
export const meterSource = recordSource<Meter>('/meters', Gauge, meterItem);
export const planSource = recordSource<Plan>('/plans', Wrench, (p) => ({ id: p.id, name: p.name }));
export const metersOn = (assetId: string) => ({ ...recordSource<Meter>('/meters', Gauge, meterItem, { filter: [{ field: 'asset', op: 'in', values: [assetId] }] }), key: `meters:${assetId}` });
export const categorySource = recordSource<Category>('/categories', Tag, (c) => ({ id: c.id, name: c.name, colour: c.colour }));
export const vendorSource = recordSource<Vendor>('/vendors', Store, (v) => ({ id: v.id, name: v.name, colour: v.colour }));
export const customerSource = recordSource<Customer>('/customers', Building2, (c) => ({ id: c.id, name: c.name }));
export const teamSource = recordSource<Team>('/teams', Users, teamItem);
/** Deactivated people are never offered. */
export const personSource = recordSource<Person>('/people', User, (p) => ({ ...personItem(p), detail: p.email }), {
  filter: [{ field: 'status', op: 'in', values: ['active'] }],
});

export const procedureSource = recordSource<Procedure>('/procedures', ListChecks, (p) => ({ id: p.id, name: p.name, detail: `${p.fieldCount} ${p.fieldCount === 1 ? 'field' : 'fields'}` }));

export const templateSource = recordSource<Template>('/templates', Bookmark, (t) => ({ id: t.id, name: t.name, detail: [t.procedure?.name, t.location?.name].filter(Boolean).join(' / ') || undefined }));

/** People and teams in one list. */
export const peopleSource: PickSource = {
  key: 'people',
  icon: User,
  async load(q) {
    const [teams, people] = await Promise.all([teamSource.load(q, null), personSource.load(q, null)]);
    return { items: [...teams.items, ...people.items], more: teams.more || people.more };
  },
  async get(id) {
    const person = await personSource.get(id);
    return person.gone === 'deleted' ? teamSource.get(id) : person;
  },
};

/** A fixed list of choices. */
export function choices(options: { value: string; label: string }[]): PickSource {
  const items = options.map((o) => ({ id: o.value, name: o.label }));
  return {
    key: `choices:${options.map((o) => o.value).join()}`,
    load: async (q) => ({ items: items.filter((i) => i.name.toLowerCase().includes(q.toLowerCase())), more: false }),
    get: async (id) => items.find((i) => i.id === id) ?? gone(id),
  };
}

/** Values typed on other records, such as asset types. */
export const savedChoices = (kind: ChoiceKind): PickSource => ({
  key: `choices:${kind}`,
  load: async (q) => {
    const { items } = await api<{ items: string[] }>(`/choices/${kind}`);
    return { items: items.filter((v) => v.toLowerCase().includes(q.toLowerCase())).map((v) => ({ id: v, name: v })), more: false };
  },
  get: async (id) => ({ id, name: id }),
});

export const idsOf = (list: { id: string }[]) => list.map((i) => i.id);

/** Names only, so that people who cannot open locations and assets can still say where. */
export const placeSource = (url: string, icon: LucideIcon): PickSource => ({
  key: `places:${url}`,
  icon,
  async load(q) {
    const { items, total } = await api<Page<PlaceChoice>>(listUrl(url, { q, limit: 100 }));
    return { items: items.map(({ id, name, within }) => ({ id, name, detail: within || undefined })), more: total > items.length };
  },
  // Only filters look things up by id, and this is not used for those.
  get: async (id) => ({ id, name: '' }),
});
