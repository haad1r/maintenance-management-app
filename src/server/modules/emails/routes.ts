import { z } from 'zod';
import { listParams } from '../../core/listing';
import type { Server } from '../../core/server';
import { emailProblem, listEmails, sendEmailAgain } from './service';

const params = z.object({ id: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER) });

export function emailRoutes({ app, withCtx }: Server) {
  app.get('/api/v1/emails', withCtx((ctx, req) => listEmails(ctx, listParams.parse(req.query))));
  app.get('/api/v1/emails/problem', withCtx(async (ctx) => ({ problem: await emailProblem(ctx) })));
  app.post('/api/v1/emails/:id/again', withCtx(async (ctx, req) => {
    await sendEmailAgain(ctx, params.parse(req.params).id);
    return { ok: true };
  }));
}
