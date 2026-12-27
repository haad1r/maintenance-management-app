import { z } from 'zod';
import { idParams } from '../../../shared/contracts/common';
import { createApiKey, createWebhook, updateWebhook } from '../../../shared/contracts/integration';
import type { Server } from '../../core/server';
import { addKey, listKeys, revokeKey } from './keys';
import { addWebhook, changeWebhook, listDeliveries, listWebhooks, removeWebhook, sendAgain, sendTest } from './webhooks';

const deliveryParams = z.object({ id: z.uuid(), delivery: z.uuid() });

export function integrationRoutes({ app, withCtx }: Server) {
  const id = (req: { params: unknown }) => idParams.parse(req.params).id;
  const ok = async (run: Promise<unknown>) => {
    await run;
    return { ok: true };
  };
  app.get('/api/v1/api-keys', withCtx((ctx) => listKeys(ctx)));
  app.post('/api/v1/api-keys', withCtx(async (ctx, req, reply) => reply.status(201).send(await addKey(ctx, createApiKey.parse(req.body)))));
  app.delete('/api/v1/api-keys/:id', withCtx((ctx, req) => ok(revokeKey(ctx, id(req)))));

  app.get('/api/v1/webhooks', withCtx((ctx) => listWebhooks(ctx)));
  app.post('/api/v1/webhooks', withCtx(async (ctx, req, reply) => reply.status(201).send(await addWebhook(ctx, createWebhook.parse(req.body)))));
  app.patch('/api/v1/webhooks/:id', withCtx((ctx, req) => changeWebhook(ctx, id(req), updateWebhook.parse(req.body))));
  app.delete('/api/v1/webhooks/:id', withCtx((ctx, req) => ok(removeWebhook(ctx, id(req)))));
  app.get('/api/v1/webhooks/:id/deliveries', withCtx((ctx, req) => listDeliveries(ctx, id(req))));
  app.post('/api/v1/webhooks/:id/test', withCtx((ctx, req) => ok(sendTest(ctx, id(req)))));
  app.post('/api/v1/webhooks/:id/deliveries/:delivery/again', withCtx((ctx, req) => {
    const p = deliveryParams.parse(req.params);
    return ok(sendAgain(ctx, p.id, p.delivery));
  }));
}
