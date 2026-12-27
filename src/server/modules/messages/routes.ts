import { idParams } from '../../../shared/contracts/common';
import { messagePage, messageSearch, muteConversation, readMessages, sendMessage, startConversation, updateConversation, updateMessage } from '../../../shared/contracts/message';
import type { Server } from '../../core/server';
import { beginConversation, changeConversation, countUnread, editMessage, getConversation, leaveConversation, listConversations, listPeople, listThreads, markRead, markThreadRead, muteForMe, postMessage, readPage, readThread, removeMessage, searchMessages } from './service';

export function messageRoutes({ app, withCtx }: Server) {
  const id = (req: { params: unknown }) => idParams.parse(req.params).id;
  const done = async (work: Promise<void>) => {
    await work;
    return { ok: true };
  };
  app.get('/api/v1/conversations', withCtx((ctx) => listConversations(ctx)));
  app.get('/api/v1/conversations/unread-count', withCtx(async (ctx) => ({ count: await countUnread(ctx) })));
  app.get('/api/v1/conversations/people', withCtx((ctx) => listPeople(ctx)));
  app.post('/api/v1/conversations', withCtx((ctx, req) => beginConversation(ctx, startConversation.parse(req.body))));
  app.get('/api/v1/conversations/:id', withCtx((ctx, req) => getConversation(ctx, id(req))));
  app.patch('/api/v1/conversations/:id', withCtx((ctx, req) => changeConversation(ctx, id(req), updateConversation.parse(req.body))));
  app.post('/api/v1/conversations/:id/leave', withCtx((ctx, req) => done(leaveConversation(ctx, id(req)))));
  app.put('/api/v1/conversations/:id/muted', withCtx((ctx, req) => done(muteForMe(ctx, id(req), muteConversation.parse(req.body).muted))));
  app.post('/api/v1/conversations/:id/read', withCtx((ctx, req) => done(markRead(ctx, id(req), readMessages.parse(req.body ?? {}).seq))));
  app.get('/api/v1/conversations/:id/messages', withCtx((ctx, req) => readPage(ctx, id(req), messagePage.parse(req.query))));
  app.post('/api/v1/conversations/:id/messages', withCtx(async (ctx, req, reply) => reply.status(201).send(await postMessage(ctx, id(req), sendMessage.parse(req.body)))));
  app.get('/api/v1/threads', withCtx((ctx) => listThreads(ctx)));
  app.get('/api/v1/messages/search', withCtx((ctx, req) => searchMessages(ctx, messageSearch.parse(req.query).q)));
  app.get('/api/v1/messages/:id/thread', withCtx((ctx, req) => readThread(ctx, id(req))));
  app.post('/api/v1/messages/:id/read', withCtx((ctx, req) => done(markThreadRead(ctx, id(req), readMessages.parse(req.body ?? {}).seq))));
  app.patch('/api/v1/messages/:id', withCtx((ctx, req) => editMessage(ctx, id(req), updateMessage.parse(req.body).body)));
  app.delete('/api/v1/messages/:id', withCtx((ctx, req) => done(removeMessage(ctx, id(req)))));
}
