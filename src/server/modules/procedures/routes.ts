import { z } from 'zod';
import { idParams } from '../../../shared/contracts/common';
import { createProcedure, updateProcedure } from '../../../shared/contracts/procedure';
import { listParams } from '../../core/listing';
import type { Server } from '../../core/server';
import { addProcedure, changeProcedure, getProcedure, listProcedures, listVersions, removeProcedure } from './service';

const tabs = z.object({ tab: z.enum(['templates', 'drafts']).default('templates') });

export function procedureRoutes({ app, withCtx }: Server) {
  const id = (req: { params: unknown }) => idParams.parse(req.params).id;
  app.get('/api/v1/procedures', withCtx((ctx, req) => listProcedures(ctx, tabs.parse(req.query).tab, listParams.parse(req.query))));
  app.post('/api/v1/procedures', withCtx(async (ctx, req, reply) => reply.status(201).send(await addProcedure(ctx, createProcedure.parse(req.body)))));
  app.get('/api/v1/procedures/:id', withCtx((ctx, req) => getProcedure(ctx, id(req))));
  app.get('/api/v1/procedures/:id/versions', withCtx((ctx, req) => listVersions(ctx, id(req))));
  app.patch('/api/v1/procedures/:id', withCtx((ctx, req) => changeProcedure(ctx, id(req), updateProcedure.parse(req.body))));
  app.delete('/api/v1/procedures/:id', withCtx(async (ctx, req) => {
    await removeProcedure(ctx, id(req));
    return { ok: true };
  }));
}
