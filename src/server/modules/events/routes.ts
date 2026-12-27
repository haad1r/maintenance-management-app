import type { OutgoingHttpHeaders } from 'node:http';
import type { Server } from '../../core/server';

const PING_MS = 25_000;

export function eventRoutes({ app, events, withCtx, stillSignedIn }: Server) {
  app.addHook('preClose', async () => events.closeAll());

  app.get('/api/v1/events', withCtx(async (ctx, req, reply) => {
    reply.hijack();
    const { raw } = reply;
    raw.writeHead(200, {
      ...(reply.getHeaders() as OutgoingHttpHeaders),
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
    });
    raw.write(': connected\n\n');
    const close = () => {
      clearInterval(ping);
      remove();
      raw.end();
    };
    const write = (text: string) => {
      if (!raw.writableEnded) raw.write(text);
    };
    const remove = events.add({
      orgId: ctx.orgId,
      userId: ctx.userId,
      send: (e) => write(`data: ${JSON.stringify(e)}\n\n`),
      close,
    });
    const ping = setInterval(() => {
      stillSignedIn(req, ctx.orgId).then((ok) => (ok ? write(': ping\n\n') : close()), close);
    }, PING_MS);
    raw.on('close', close);
    // A dropped connection; 'close' follows.
    raw.on('error', () => {});
  }));
}
