import { and, eq, ne, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { Category, createCategory, updateCategory } from '../../../shared/contracts/category';
import type { Page } from '../../../shared/filters';
import { scoped, type Ctx } from '../../core/context';
import { createRecord, deleteRecord, findRecord, updateRecord } from '../../core/crud';
import { listQuery, type ListParams, type ListSpec } from '../../core/listing';
import { personRefs } from '../../core/people';
import { requirePermission } from '../../core/permissions';
import { invalid } from '../../core/records';
import { categories } from '../../db/schema/categories';
import { requireFiles } from '../files/service';

type Row = typeof categories.$inferSelect;
type Input = Omit<z.output<typeof updateCategory>, 'version'>;

const spec: ListSpec<typeof categories> = {
  table: categories,
  searchable: [categories.name],
  filters: {},
  sorts: { name: categories.name, createdAt: categories.createdAt, updatedAt: categories.updatedAt },
  defaultSort: 'name:asc',
};

async function present(ctx: Ctx, rows: Row[]): Promise<Category[]> {
  const people = await personRefs(ctx, rows.map((r) => r.createdBy));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    icon: r.icon as Category['icon'],
    colour: r.colour,
    pictureId: r.pictureId,
    pictureUrl: r.pictureId ? `/api/v1/files/${r.pictureId}/thumbnail` : null,
    createdBy: people.get(r.createdBy ?? '') ?? null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    version: r.version,
  }));
}

async function check(ctx: Ctx, input: Input, exceptId?: string) {
  if (input.pictureId) await requireFiles(ctx, 'pictureId', [input.pictureId], true);
  if (!input.name) return;
  const same = and(scoped(ctx, categories), sql`lower(${categories.name}) = lower(${input.name})`, exceptId ? ne(categories.id, exceptId) : undefined);
  if (await ctx.db.$count(categories, same)) throw invalid('name', 'Another category already has this name.');
}

export async function listCategories(ctx: Ctx, params: ListParams): Promise<Page<Category>> {
  requirePermission(ctx, 'category.view');
  const { items, total } = await listQuery(ctx, spec, params);
  return { items: await present(ctx, items), total };
}

export async function getCategory(ctx: Ctx, id: string): Promise<Category> {
  requirePermission(ctx, 'category.view');
  return (await present(ctx, [await findRecord(ctx, categories, id)]))[0]!;
}

export async function addCategory(ctx: Ctx, input: z.output<typeof createCategory>): Promise<Category> {
  const row = await createRecord(ctx, 'category', categories, input, (tx) => check(tx, input), async () => {});
  return (await present(ctx, [row]))[0]!;
}

export async function changeCategory(ctx: Ctx, id: string, { version, ...input }: z.output<typeof updateCategory>): Promise<Category> {
  const row = await updateRecord(ctx, 'category', categories, id, version, input, async (tx) => {
    await check(tx, input, id);
    return {};
  });
  return (await present(ctx, [row]))[0]!;
}

export const removeCategory = (ctx: Ctx, id: string) => deleteRecord(ctx, 'category', categories, id);
