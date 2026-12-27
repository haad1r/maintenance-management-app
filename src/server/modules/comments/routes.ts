import { createComment, markRead, updateComment } from '../../../shared/contracts/comment';
import { idParams } from '../../../shared/contracts/common';
import { listParams } from '../../core/listing';
import type { Server } from '../../core/server';
import { addComment, editComment, markWorkOrderRead, readFeed, removeComment } from './service';
import { countUnread, markAllRead } from './unread';

export function commentRoutes({ app, withCtx }: Server) {
  const id = (req: { params: unknown }) => idParams.parse(req.params).id;
  app.get('/api/v1/workorders/unread-count', withCtx(async (ctx) => ({ count: await countUnread(ctx) })));
  app.post('/api/v1/workorders/read-all', withCtx(async (ctx) => {
    await markAllRead(ctx);
    return { ok: true };
  }));
  app.get('/api/v1/workorders/:id/feed', withCtx((ctx, req) => readFeed(ctx, id(req), listParams.parse(req.query))));
  app.post('/api/v1/workorders/:id/comments', withCtx(async (ctx, req, reply) =>
    reply.status(201).send(await addComment(ctx, id(req), createComment.parse(req.body)))));
  app.post('/api/v1/workorders/:id/read', withCtx(async (ctx, req) => {
    await markWorkOrderRead(ctx, id(req), markRead.parse(req.body ?? {}).seq);
    return { ok: true };
  }));
  app.patch('/api/v1/comments/:id', withCtx((ctx, req) => editComment(ctx, id(req), updateComment.parse(req.body).body)));
  app.delete('/api/v1/comments/:id', withCtx(async (ctx, req) => {
    await removeComment(ctx, id(req));
    return { ok: true };
  }));
}
