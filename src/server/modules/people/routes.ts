import { z } from 'zod';
import { idParams } from '../../../shared/contracts/common';
import { acceptInvite, createInvites, updatePerson } from '../../../shared/contracts/people';
import { listParams } from '../../core/listing';
import type { Server } from '../../core/server';
import { invitePeople, joinByInvite, listInvites, readInvite, resendInvite, revokeInvite, sendSignInEmails } from './invites';
import { getPerson, listPeople, setPersonStatus, updatePersonAccess } from './service';

export function peopleRoutes({ app, deps, withCtx }: Server) {
  const id = (req: { params: unknown }) => idParams.parse(req.params).id;
  app.get('/api/v1/people', withCtx((ctx, req) => listPeople(ctx, listParams.parse(req.query))));
  app.get('/api/v1/people/invites', withCtx((ctx) => listInvites(ctx)));
  app.post('/api/v1/people/invites', withCtx(async (ctx, req, reply) =>
    reply.status(201).send(await invitePeople(ctx, deps.baseUrl, createInvites.parse(req.body)))));
  app.post('/api/v1/people/invites/:id/resend', withCtx(async (ctx, req) => {
    await resendInvite(ctx, deps.baseUrl, id(req));
    return { ok: true };
  }));
  app.delete('/api/v1/people/invites/:id', withCtx(async (ctx, req) => {
    await revokeInvite(ctx, id(req));
    return { ok: true };
  }));
  app.post('/api/v1/people/sign-in-emails', withCtx((ctx, req) =>
    sendSignInEmails(ctx, deps.baseUrl, z.object({ ids: z.array(z.uuid()).min(1).max(1000).optional() }).parse(req.body ?? {}).ids)));
  app.get('/api/v1/people/:id', withCtx((ctx, req) => getPerson(ctx, id(req))));
  app.patch('/api/v1/people/:id', withCtx((ctx, req) => updatePersonAccess(ctx, id(req), updatePerson.parse(req.body))));
  app.post('/api/v1/people/:id/deactivate', withCtx((ctx, req) => setPersonStatus(ctx, id(req), 'deactivated')));
  app.post('/api/v1/people/:id/reactivate', withCtx((ctx, req) => setPersonStatus(ctx, id(req), 'active')));

  // Reached from the emailed link, before signing in.
  const token = (req: { params: unknown }) => z.object({ token: z.string().max(100) }).parse(req.params).token;
  app.get('/api/v1/invites/:token', (req) => readInvite(deps, token(req)));
  app.post('/api/v1/invites/:token/accept', async (req) => {
    await joinByInvite(deps, token(req), acceptInvite.parse(req.body ?? {}));
    return { ok: true };
  });
}
