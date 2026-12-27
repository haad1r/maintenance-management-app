import { and, asc, inArray, isNull, not, or, sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { filterSchema, type Filter, type Page } from '../../shared/filters';
import type { teams } from '../db/schema/teams';
import { scoped, type Ctx } from './context';
import { AppError } from './errors';

const jsonFilters = z.string().max(20_000).transform((text, issues) => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    issues.addIssue({ code: 'custom', message: 'The filter could not be read.' });
    return z.NEVER;
  }
}).pipe(z.array(filterSchema).max(30));

export const listParams = z.object({
  q: z.string().trim().max(200).default(''),
  filter: jsonFilters.default([]),
  sort: z.string().max(60).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ListParams = z.output<typeof listParams>;

export type FilterBuilder = (f: Filter, ctx: Ctx) => SQL;
type Expr = PgColumn | SQL;
type ListTable = PgTable & { id: PgColumn; organizationId: PgColumn; deletedAt?: PgColumn };

export interface ListSpec<T extends ListTable> {
  table: T;
  searchable: Expr[];
  filters: Record<string, FilterBuilder>;
  sorts: Record<string, Expr>;
  /** For example `name:asc`. */
  defaultSort: string;
  /** Orders records whose sorted values are equal. */
  tieBreak?: SQL[];
  /** Extra limits, such as one group of the To Do list. */
  where?: SQL;
}

export const badFilter = () => new AppError('invalid', 'This filter is not available here.');
export const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

function need(f: Filter): string[] {
  if (!f.values?.length) throw badFilter();
  return f.values;
}

/** Matches a plain text column. "Not in" also keeps records with no value. */
export const textFilter = (column: PgColumn, allowed?: readonly string[]): FilterBuilder => (f) => {
  const value = column.getSQLType() === 'text' ? sql`nullif(${column}, '')` : sql`${column}`;
  if (f.op === 'is_empty') return sql`${value} is null`;
  if (f.op === 'is_not_empty') return sql`${value} is not null`;
  const values = need(f);
  if (allowed && values.some((v) => !allowed.includes(v))) throw badFilter();
  if (f.op === 'in') return inArray(column, values);
  if (f.op === 'not_in') return or(isNull(column), sql`not ${inArray(column, values)}`)!;
  throw badFilter();
};

/** Matches a list column when it contains any of the chosen values. */
export const arrayFilter = (column: PgColumn): FilterBuilder => (f) => {
  if (f.op === 'is_empty') return sql`cardinality(${column}) = 0`;
  if (f.op === 'is_not_empty') return sql`cardinality(${column}) > 0`;
  const chosen = sql`${column} && array[${sql.join(need(f).map((v) => sql`${v}`), sql`, `)}]::text[]`;
  if (f.op === 'in') return chosen;
  if (f.op === 'not_in') return sql`not (${chosen})`;
  throw badFilter();
};

export const requireIds = (values: string[]) => {
  if (values.some((v) => !z.uuid().safeParse(v).success)) throw badFilter();
  return values;
};

export const uuidFilter = (column: PgColumn): FilterBuilder => (f, ctx) => {
  if (f.values) requireIds(f.values);
  return textFilter(column)(f, ctx);
};

/** For many-to-many links. `exists` receives the chosen ids, or nothing to mean "any link at all". */
export const linkFilter = (exists: (ids?: string[]) => SQL): FilterBuilder => (f) => {
  if (f.op === 'is_empty') return sql`not ${exists()}`;
  if (f.op === 'is_not_empty') return exists();
  const ids = requireIds(need(f));
  if (f.op === 'in') return exists(ids);
  if (f.op === 'not_in') return sql`not ${exists(ids)}`;
  throw badFilter();
};

export const yesOrNo = (condition: (ctx: Ctx) => SQL): FilterBuilder => (f, ctx) => {
  const [answer] = f.values ?? [];
  if (f.op !== 'in' || f.values?.length !== 1 || (answer !== 'yes' && answer !== 'no')) throw badFilter();
  return answer === 'yes' ? condition(ctx) : not(condition(ctx));
};

/** The chosen filters alone. The caller limits the query to what this person may see. */
export const filterWhere = (ctx: Ctx, filters: Record<string, FilterBuilder>, chosen: Filter[]): SQL[] =>
  chosen.map((f) => {
    const build = Object.hasOwn(filters, f.field) ? filters[f.field] : undefined;
    if (!build) throw badFilter();
    return build(f, ctx);
  });

export function buildWhere<T extends ListTable>(ctx: Ctx, spec: ListSpec<T>, params: Pick<ListParams, 'q' | 'filter'>): SQL {
  const like = `%${escapeLike(params.q)}%`;
  return and(
    scoped(ctx, spec.table),
    spec.where,
    params.q ? or(...spec.searchable.map((c) => sql`${c}::text ilike ${like}`)) : undefined,
    ...filterWhere(ctx, spec.filters, params.filter),
  )!;
}

export async function listQuery<T extends ListTable>(ctx: Ctx, spec: ListSpec<T>, params: ListParams): Promise<Page<T['$inferSelect']>> {
  const where = buildWhere(ctx, spec, params);
  const [field = '', direction] = (params.sort ?? spec.defaultSort).split(':');
  const column = Object.hasOwn(spec.sorts, field) ? spec.sorts[field] : undefined;
  if (!column || (direction !== 'asc' && direction !== 'desc')) throw new AppError('invalid', 'This list cannot be sorted that way.');
  const isText = 'getSQLType' in column && column.getSQLType() === 'text';
  const key = isText ? sql`lower(${column})` : sql`${column}`;
  const order = direction === 'asc' ? sql`${key} asc nulls last` : sql`${key} desc nulls last`;

  // The query builder cannot type a table chosen at run time, so it is shown one concrete table instead.
  const items: unknown[] = await ctx.db
    .select()
    .from(spec.table as unknown as typeof teams)
    .where(where)
    .orderBy(order, ...(spec.tieBreak ?? []), asc(spec.table.id))
    .limit(params.limit)
    .offset(params.offset);
  return { items: items as T['$inferSelect'][], total: await ctx.db.$count(spec.table, where) };
}
