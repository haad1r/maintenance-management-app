import { idParams } from '../../../shared/contracts/common';
import { createTemplate, updateTemplate } from '../../../shared/contracts/template';
import { listParams } from '../../core/listing';
import type { Server } from '../../core/server';
import { addTemplate, changeTemplate, getTemplate, listTemplates, removeTemplate } from './service';

export function templateRoutes({ app, withCtx }: Server) {
  const id = (req: { params: unknown }) => idParams.parse(req.params).id;
  app.get('/api/v1/templates', withCtx((ctx, req) => listTemplates(ctx, listParams.parse(req.query))));
  app.post('/api/v1/templates', withCtx(async (ctx, req, reply) => reply.status(201).send(await addTemplate(ctx, createTemplate.parse(req.body)))));
  app.get('/api/v1/templates/:id', withCtx((ctx, req) => getTemplate(ctx, id(req))));
  app.patch('/api/v1/templates/:id', withCtx((ctx, req) => changeTemplate(ctx, id(req), updateTemplate.parse(req.body))));
  app.delete('/api/v1/templates/:id', withCtx(async (ctx, req) => {
    await removeTemplate(ctx, id(req));
    return { ok: true };
  }));
}
