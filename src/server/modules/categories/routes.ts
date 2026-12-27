import { createCategory, updateCategory } from '../../../shared/contracts/category';
import { idParams } from '../../../shared/contracts/common';
import { listParams } from '../../core/listing';
import type { Server } from '../../core/server';
import { addCategory, changeCategory, getCategory, listCategories, removeCategory } from './service';

export function categoryRoutes({ app, withCtx }: Server) {
  const id = (req: { params: unknown }) => idParams.parse(req.params).id;
  app.get('/api/v1/categories', withCtx((ctx, req) => listCategories(ctx, listParams.parse(req.query))));
  app.post('/api/v1/categories', withCtx(async (ctx, req, reply) => reply.status(201).send(await addCategory(ctx, createCategory.parse(req.body)))));
  app.get('/api/v1/categories/:id', withCtx((ctx, req) => getCategory(ctx, id(req))));
  app.patch('/api/v1/categories/:id', withCtx((ctx, req) => changeCategory(ctx, id(req), updateCategory.parse(req.body))));
  app.delete('/api/v1/categories/:id', withCtx(async (ctx, req) => {
    await removeCategory(ctx, id(req));
    return { ok: true };
  }));
}
