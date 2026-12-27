import type { FastifyRequest } from 'fastify';
import { idParams } from '../../../shared/contracts/common';
import { approvePurchaseOrder, createPurchaseOrder, receiveItems, rejectPurchaseOrder, updatePurchaseOrder } from '../../../shared/contracts/purchaseorder';
import type { Ctx } from '../../core/context';
import { listParams } from '../../core/listing';
import { notFound } from '../../core/records';
import type { Server } from '../../core/server';
import { addOrder, approveOrder, cancelOrder, changeOrder, completeOrder, getOrder, listOrders, receiveOrder, rejectOrder, removeOrder } from './service';

export function purchaseOrderRoutes({ app, withCtx }: Server) {
  /** While the feature is off there is nothing here. */
  const on = <T>(run: (ctx: Ctx, req: FastifyRequest, id: string) => Promise<T>) =>
    withCtx(async (ctx, req) => {
      if (!ctx.purchaseOrders) throw notFound();
      const { id } = req.params as { id?: string };
      return run(ctx, req, id === undefined ? '' : idParams.parse({ id }).id);
    });
  app.get('/api/v1/purchaseorders', on((ctx, req) => listOrders(ctx, listParams.parse(req.query))));
  app.post('/api/v1/purchaseorders', withCtx(async (ctx, req, reply) => {
    if (!ctx.purchaseOrders) throw notFound();
    return reply.status(201).send(await addOrder(ctx, createPurchaseOrder.parse(req.body)));
  }));
  app.get('/api/v1/purchaseorders/:id', on((ctx, _req, id) => getOrder(ctx, id)));
  app.patch('/api/v1/purchaseorders/:id', on((ctx, req, id) => changeOrder(ctx, id, updatePurchaseOrder.parse(req.body))));
  app.delete('/api/v1/purchaseorders/:id', on(async (ctx, _req, id) => {
    await removeOrder(ctx, id);
    return { ok: true };
  }));
  app.post('/api/v1/purchaseorders/:id/approve', on((ctx, req, id) => approveOrder(ctx, id, approvePurchaseOrder.parse(req.body).version)));
  app.post('/api/v1/purchaseorders/:id/reject', on((ctx, req, id) => {
    const { version, reason } = rejectPurchaseOrder.parse(req.body);
    return rejectOrder(ctx, id, version, reason);
  }));
  app.post('/api/v1/purchaseorders/:id/cancel', on((ctx, _req, id) => cancelOrder(ctx, id)));
  app.post('/api/v1/purchaseorders/:id/complete', on((ctx, _req, id) => completeOrder(ctx, id)));
  app.post('/api/v1/purchaseorders/:id/receive', on((ctx, req, id) => receiveOrder(ctx, id, receiveItems.parse(req.body))));
}
