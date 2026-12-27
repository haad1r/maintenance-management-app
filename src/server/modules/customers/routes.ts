import { createCustomer, updateCustomer } from '../../../shared/contracts/customer';
import { idParams } from '../../../shared/contracts/common';
import { listParams } from '../../core/listing';
import type { Server } from '../../core/server';
import { addCustomer, changeCustomer, getCustomer, listCustomers, removeCustomer } from './service';

export function customerRoutes({ app, withCtx }: Server) {
  const id = (req: { params: unknown }) => idParams.parse(req.params).id;
  app.get('/api/v1/customers', withCtx((ctx, req) => listCustomers(ctx, listParams.parse(req.query))));
  app.post('/api/v1/customers', withCtx(async (ctx, req, reply) => reply.status(201).send(await addCustomer(ctx, createCustomer.parse(req.body)))));
  app.get('/api/v1/customers/:id', withCtx((ctx, req) => getCustomer(ctx, id(req))));
  app.patch('/api/v1/customers/:id', withCtx((ctx, req) => changeCustomer(ctx, id(req), updateCustomer.parse(req.body))));
  app.delete('/api/v1/customers/:id', withCtx(async (ctx, req) => {
    await removeCustomer(ctx, id(req));
    return { ok: true };
  }));
}
