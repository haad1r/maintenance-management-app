import { idParams } from '../../../shared/contracts/common';
import { createPlan, updatePlan } from '../../../shared/contracts/plan';
import { listParams } from '../../core/listing';
import type { Server } from '../../core/server';
import { addPlan, changePlan, getPlan, listPlans, removePlan } from './service';

export function planRoutes({ app, withCtx }: Server) {
  const id = (req: { params: unknown }) => idParams.parse(req.params).id;
  app.get('/api/v1/plans', withCtx((ctx, req) => listPlans(ctx, listParams.parse(req.query))));
  app.post('/api/v1/plans', withCtx(async (ctx, req, reply) => reply.status(201).send(await addPlan(ctx, createPlan.parse(req.body)))));
  app.get('/api/v1/plans/:id', withCtx((ctx, req) => getPlan(ctx, id(req))));
  app.patch('/api/v1/plans/:id', withCtx((ctx, req) => changePlan(ctx, id(req), updatePlan.parse(req.body))));
  app.delete('/api/v1/plans/:id', withCtx(async (ctx, req) => {
    await removePlan(ctx, id(req));
    return { ok: true };
  }));
}
