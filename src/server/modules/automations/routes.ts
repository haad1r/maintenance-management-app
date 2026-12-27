import { createAutomation, setEnabled, updateAutomation } from '../../../shared/contracts/automation';
import { idParams } from '../../../shared/contracts/common';
import { listParams } from '../../core/listing';
import type { Server } from '../../core/server';
import { addAutomation, changeAutomation, getAutomation, listAutomations, listRuns, removeAutomation, switchAutomation } from './service';

export function automationRoutes({ app, withCtx }: Server) {
  const id = (req: { params: unknown }) => idParams.parse(req.params).id;
  app.get('/api/v1/automations', withCtx((ctx, req) => listAutomations(ctx, listParams.parse(req.query))));
  app.post('/api/v1/automations', withCtx(async (ctx, req, reply) => reply.status(201).send(await addAutomation(ctx, createAutomation.parse(req.body)))));
  app.get('/api/v1/automations/:id', withCtx((ctx, req) => getAutomation(ctx, id(req))));
  app.patch('/api/v1/automations/:id', withCtx((ctx, req) => changeAutomation(ctx, id(req), updateAutomation.parse(req.body))));
  app.delete('/api/v1/automations/:id', withCtx(async (ctx, req) => {
    await removeAutomation(ctx, id(req));
    return { ok: true };
  }));
  app.post('/api/v1/automations/:id/enabled', withCtx((ctx, req) => switchAutomation(ctx, id(req), setEnabled.parse(req.body).enabled)));
  app.get('/api/v1/automations/:id/runs', withCtx((ctx, req) => listRuns(ctx, id(req), listParams.parse(req.query))));
}
