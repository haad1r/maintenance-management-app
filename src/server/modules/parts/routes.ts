import { idParams } from '../../../shared/contracts/common';
import { adjustStock, createPart, restock, transferStock, updatePart } from '../../../shared/contracts/part';
import type { Ctx } from '../../core/context';
import { listParams } from '../../core/listing';
import type { Server } from '../../core/server';
import { addPart, changePart, getPart, listParts, removePart } from './service';
import { addStock, adjust, listMoves, transfer } from './stock';

export function partRoutes({ app, withCtx }: Server) {
  const id = (req: { params: unknown }) => idParams.parse(req.params).id;
  app.get('/api/v1/parts', withCtx((ctx, req) => listParts(ctx, listParams.parse(req.query))));
  app.post('/api/v1/parts', withCtx(async (ctx, req, reply) => reply.status(201).send(await addPart(ctx, createPart.parse(req.body)))));
  app.get('/api/v1/parts/:id', withCtx((ctx, req) => getPart(ctx, id(req))));
  app.patch('/api/v1/parts/:id', withCtx((ctx, req) => changePart(ctx, id(req), updatePart.parse(req.body))));
  app.delete('/api/v1/parts/:id', withCtx(async (ctx, req) => {
    await removePart(ctx, id(req));
    return { ok: true };
  }));
  app.get('/api/v1/parts/:id/moves', withCtx((ctx, req) => listMoves(ctx, id(req), listParams.parse(req.query))));
  const moving = <T>(schema: { parse(body: unknown): T }, run: (ctx: Ctx, part: string, input: T) => Promise<void>) =>
    withCtx(async (ctx, req) => {
      await run(ctx, id(req), schema.parse(req.body));
      return { ok: true };
    });
  app.post('/api/v1/parts/:id/adjust', moving(adjustStock, adjust));
  app.post('/api/v1/parts/:id/restock', moving(restock, addStock));
  app.post('/api/v1/parts/:id/transfer', moving(transferStock, transfer));
}
