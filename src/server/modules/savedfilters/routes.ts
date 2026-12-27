import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { idParams } from '../../../shared/contracts/common';
import { createSavedFilter, filterPage, updateSavedFilter } from '../../../shared/contracts/savedfilter';
import { scoped, type Ctx } from '../../core/context';
import { notFound } from '../../core/records';
import type { Server } from '../../core/server';
import { savedFilters } from '../../db/schema/savedfilters';

const mine = (ctx: Ctx, id?: string) =>
  and(scoped(ctx, savedFilters), eq(savedFilters.userId, ctx.userId), id ? eq(savedFilters.id, id) : undefined);

const columns = { id: savedFilters.id, name: savedFilters.name, page: savedFilters.page, filters: savedFilters.filters, sort: savedFilters.sort };

export function savedFilterRoutes({ app, withCtx }: Server) {
  app.get('/api/v1/saved-filters', withCtx(async (ctx, req) => {
    const { page } = z.object({ page: filterPage }).parse(req.query);
    const items = await ctx.db.select(columns).from(savedFilters).where(and(mine(ctx), eq(savedFilters.page, page))).orderBy(asc(savedFilters.name));
    return { items, total: items.length };
  }));
  app.post('/api/v1/saved-filters', withCtx(async (ctx, req, reply) => {
    const input = createSavedFilter.parse(req.body);
    const [row] = await ctx.db.insert(savedFilters).values({ ...input, organizationId: ctx.orgId, userId: ctx.userId }).returning(columns);
    return reply.status(201).send(row);
  }));
  app.patch('/api/v1/saved-filters/:id', withCtx(async (ctx, req) => {
    const patch = updateSavedFilter.parse(req.body);
    const where = mine(ctx, idParams.parse(req.params).id);
    const [row] = Object.keys(patch).length
      ? await ctx.db.update(savedFilters).set(patch).where(where).returning(columns)
      : await ctx.db.select(columns).from(savedFilters).where(where);
    if (!row) throw notFound();
    return row;
  }));
  app.delete('/api/v1/saved-filters/:id', withCtx(async (ctx, req) => {
    const gone = await ctx.db.delete(savedFilters).where(mine(ctx, idParams.parse(req.params).id)).returning(columns);
    if (!gone.length) throw notFound();
    return { ok: true };
  }));
}
