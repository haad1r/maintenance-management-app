import { createVendor, updateVendor } from '../../../shared/contracts/vendor';
import { idParams } from '../../../shared/contracts/common';
import { listParams } from '../../core/listing';
import type { Server } from '../../core/server';
import { addVendor, changeVendor, getVendor, listVendors, removeVendor } from './service';

export function vendorRoutes({ app, withCtx }: Server) {
  const id = (req: { params: unknown }) => idParams.parse(req.params).id;
  app.get('/api/v1/vendors', withCtx((ctx, req) => listVendors(ctx, listParams.parse(req.query))));
  app.post('/api/v1/vendors', withCtx(async (ctx, req, reply) => reply.status(201).send(await addVendor(ctx, createVendor.parse(req.body)))));
  app.get('/api/v1/vendors/:id', withCtx((ctx, req) => getVendor(ctx, id(req))));
  app.patch('/api/v1/vendors/:id', withCtx((ctx, req) => changeVendor(ctx, id(req), updateVendor.parse(req.body))));
  app.delete('/api/v1/vendors/:id', withCtx(async (ctx, req) => {
    await removeVendor(ctx, id(req));
    return { ok: true };
  }));
}
