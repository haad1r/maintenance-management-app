import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { idParams } from '../../../shared/contracts/common';
import { answerQuote, createQuote, decideQuote, reviseQuote, sendQuote, updateQuote } from '../../../shared/contracts/quote';
import { listParams } from '../../core/listing';
import { RateLimiter } from '../../core/ratelimit';
import type { Server } from '../../core/server';
import { organizationLogo } from '../org/logo';
import { answer, describeQuote, openQuote } from './public';
import { addQuote, changeQuote, decide, getQuote, listQuotes, removeQuote, revise, send } from './service';

const tokenParams = z.object({ token: z.string().max(100) });
const MINUTE = 60_000;

export function quoteRoutes({ app, deps, events, withCtx }: Server) {
  const id = (req: { params: unknown }) => idParams.parse(req.params).id;
  app.get('/api/v1/quotes', withCtx((ctx, req) => listQuotes(ctx, listParams.parse(req.query))));
  app.post('/api/v1/quotes', withCtx(async (ctx, req, reply) => reply.status(201).send(await addQuote(ctx, createQuote.parse(req.body)))));
  app.get('/api/v1/quotes/:id', withCtx((ctx, req) => getQuote(ctx, id(req))));
  app.patch('/api/v1/quotes/:id', withCtx((ctx, req) => changeQuote(ctx, id(req), updateQuote.parse(req.body))));
  app.post('/api/v1/quotes/:id/send', withCtx((ctx, req) => send(ctx, id(req), sendQuote.parse(req.body))));
  app.post('/api/v1/quotes/:id/revise', withCtx((ctx, req) => revise(ctx, id(req), reviseQuote.parse(req.body).version)));
  app.post('/api/v1/quotes/:id/decide', withCtx((ctx, req) => decide(ctx, id(req), decideQuote.parse(req.body))));
  app.delete('/api/v1/quotes/:id', withCtx(async (ctx, req) => {
    await removeQuote(ctx, id(req));
    return { ok: true };
  }));

  // Nobody signs in below. People on the same network often share one address.
  const reads = new RateLimiter(deps.clock, 240);
  const answers = new RateLimiter(deps.clock, 20, 10 * MINUTE);
  const open = (req: FastifyRequest) => openQuote({ ...deps, events }, tokenParams.parse(req.params).token);
  const look = (req: FastifyRequest) => {
    reads.take(req.ip);
    return open(req);
  };
  app.get('/api/v1/public/quotes/:token', async (req) => describeQuote(await look(req)));
  app.get('/api/v1/public/quotes/:token/logo', async (req, reply) =>
    reply.type('image/webp').header('x-content-type-options', 'nosniff').send(await organizationLogo((await look(req)).organization, deps.storage)));
  app.post('/api/v1/public/quotes/:token', async (req) => {
    answers.take(req.ip);
    const reader = await open(req);
    await answer(reader, deps.storage, answerQuote.parse(req.body));
    return describeQuote(await open(req));
  });
}
