import { idParams } from '../../../shared/contracts/common';
import { createDashboard, newCard, updateDashboard } from '../../../shared/contracts/dashboard';
import type { Server } from '../../core/server';
import { addCard, addDashboard, changeDashboard, getDashboard, listDashboards, removeDashboard } from './service';

export function dashboardRoutes({ app, withCtx }: Server) {
  const id = (req: { params: unknown }) => idParams.parse(req.params).id;
  app.get('/api/v1/dashboards', withCtx((ctx) => listDashboards(ctx)));
  app.get('/api/v1/dashboards/:id', withCtx((ctx, req) => getDashboard(ctx, id(req))));
  app.post('/api/v1/dashboards', withCtx(async (ctx, req, reply) => reply.status(201).send(await addDashboard(ctx, createDashboard.parse(req.body)))));
  app.post('/api/v1/dashboards/:id/cards', withCtx(async (ctx, req, reply) => reply.status(201).send(await addCard(ctx, id(req), newCard.parse(req.body)))));
  app.patch('/api/v1/dashboards/:id', withCtx((ctx, req) => changeDashboard(ctx, id(req), updateDashboard.parse(req.body))));
  app.delete('/api/v1/dashboards/:id', withCtx(async (ctx, req) => {
    await removeDashboard(ctx, id(req));
    return {};
  }));
}
