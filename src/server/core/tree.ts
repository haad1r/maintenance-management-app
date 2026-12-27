import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { RecordRef } from '../../shared/contracts/common';
import type { locations } from '../db/schema/locations';
import { recordActivity } from './activity';
import type { Ctx } from './context';
import type { RecordTable } from './crud';
import { AppError } from './errors';
import { badFilter, requireIds, type FilterBuilder } from './listing';
import { requireOwnOrAny } from './permissions';
import { invalid } from './records';

export type TreeTable = RecordTable & { parentId: PgColumn };
interface Node extends RecordRef {
  parentId: string | null;
}

const concrete = (table: TreeTable) => table as unknown as typeof locations;

/** Every record of one kind with its place in the tree. */
export class Tree {
  private constructor(private nodes: Map<string, Node>) {}

  static async load(ctx: Ctx, table: TreeTable): Promise<Tree> {
    const t = concrete(table);
    const rows = await ctx.db
      .select({ id: t.id, name: t.name, parentId: t.parentId, deletedAt: t.deletedAt })
      .from(t)
      .where(eq(t.organizationId, ctx.orgId));
    return new Tree(new Map(rows.map((r) => [r.id, { id: r.id, name: r.name, parentId: r.parentId, deleted: r.deletedAt !== null }])));
  }

  /** From the top down to the parent of `id`. */
  path(id: string): RecordRef[] {
    const path: RecordRef[] = [];
    let at = this.nodes.get(id)?.parentId;
    while (at) {
      const node = this.nodes.get(at);
      if (!node || path.some((p) => p.id === node.id)) break;
      path.unshift({ id: node.id, name: node.name, deleted: node.deleted });
      at = node.parentId;
    }
    return path;
  }

  children(id: string): string[] {
    return [...this.nodes.values()].filter((n) => n.parentId === id && !n.deleted).map((n) => n.id);
  }

  descendants(id: string): string[] {
    const found = new Set<string>();
    const queue = [id];
    for (let next = queue.pop(); next; next = queue.pop()) {
      for (const child of this.children(next)) {
        if (!found.has(child)) {
          found.add(child);
          queue.push(child);
        }
      }
    }
    return [...found];
  }
}

export async function assertNoCycle(ctx: Ctx, table: TreeTable, id: string, parentId: string | null | undefined): Promise<void> {
  if (!parentId) return;
  const tree = await Tree.load(ctx, table);
  if (parentId === id || tree.path(parentId).some((p) => p.id === id)) {
    throw invalid('parentId', 'This would place it inside itself. Choose another parent.');
  }
}

/** Deals with sub-records before their parent is deleted. Returns the ids deleted along with it. */
export async function settleChildren(
  ctx: Ctx,
  entity: 'location' | 'asset',
  table: TreeTable,
  row: { id: string; parentId: string | null },
  choice: 'reparent' | 'delete' | undefined,
): Promise<string[]> {
  const tree = await Tree.load(ctx, table);
  const children = tree.children(row.id);
  if (!children.length) return [];
  if (!choice) throw new AppError('invalid', 'This has others inside it. Choose whether to move them up or delete them too.', { children: 'required' });
  const t = concrete(table);
  const affected = choice === 'reparent' ? children : tree.descendants(row.id);
  if (choice === 'delete') {
    const owners = await ctx.db.select({ createdBy: t.createdBy }).from(t).where(and(eq(t.organizationId, ctx.orgId), inArray(t.id, affected)));
    for (const o of owners) requireOwnOrAny(ctx, entity, 'delete', o.createdBy);
  }
  await ctx.db
    .update(t)
    .set({ ...(choice === 'reparent' ? { parentId: row.parentId } : { deletedAt: ctx.now() }), version: sql`${t.version} + 1` })
    .where(and(eq(t.organizationId, ctx.orgId), inArray(t.id, affected)));
  for (const subjectId of affected) {
    await recordActivity(ctx, { subjectType: entity, subjectId, verb: choice === 'reparent' ? 'moved_up' : 'deleted' });
  }
  return choice === 'delete' ? affected : [];
}

/** Matches records placed at the chosen tree records or anywhere inside them. */
export const withinFilter = (column: PgColumn, table: TreeTable): FilterBuilder => (f, ctx) => {
  if (f.op === 'is_empty') return isNull(column);
  if (f.op === 'is_not_empty') return sql`${column} is not null`;
  if (!f.values?.length || (f.op !== 'in' && f.op !== 'not_in')) throw badFilter();
  const chosen = sql.join(requireIds(f.values).map((id) => sql`${id}::uuid`), sql`, `);
  const inside = sql`${column} in (
    with recursive inside as (
      select id from ${table} where id in (${chosen}) and organization_id = ${ctx.orgId}
      union
      select child.id from ${table} child join inside on child.parent_id = inside.id where child.deleted_at is null
    ) select id from inside)`;
  return f.op === 'in' ? inside : or(isNull(column), sql`not (${inside})`)!;
};
