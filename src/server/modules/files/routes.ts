import multipart from '@fastify/multipart';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { idParams } from '../../../shared/contracts/common';
import type { Ctx } from '../../core/context';
import { AppError } from '../../core/errors';
import type { Server } from '../../core/server';
import { MAX_FILE_BYTES, openFile, saveFile } from './service';

export async function receiveFile(req: FastifyRequest, maxBytes = MAX_FILE_BYTES): Promise<{ name: string; data: Buffer }> {
  const part = await req.file({ limits: { fileSize: maxBytes } });
  if (!part) throw new AppError('invalid', 'Choose a file.');
  const data = await part.toBuffer().catch(() => {
    throw new AppError('invalid', `Files can be up to ${maxBytes / 1024 / 1024} MB.`);
  });
  return { name: part.filename, data };
}

const STRANGER_BYTES = 15 * 1024 * 1024;
/** From someone who is not signed in. Sending very slowly must not keep others waiting. */
export async function receiveFromStranger(req: FastifyRequest) {
  const tooSlow = setTimeout(() => req.raw.destroy(), 120_000);
  return receiveFile(req, STRANGER_BYTES).finally(() => clearTimeout(tooSlow));
}

/** Never lets a file act as a page of this website. */
export function sendFile(reply: FastifyReply, { stream, type, name }: Awaited<ReturnType<typeof openFile>>) {
  const show = type.startsWith('image/') ? 'inline' : 'attachment';
  return reply
    .type(type)
    .header('content-disposition', `${show}; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`)
    .header('x-content-type-options', 'nosniff')
    .header('content-security-policy', "default-src 'none'; sandbox")
    .header('cache-control', 'private, max-age=3600')
    .send(stream);
}

export async function fileRoutes({ app, deps, withCtx }: Server) {
  await app.register(multipart, { limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 0 } });

  app.post('/api/v1/files', withCtx(async (ctx, req, reply) => {
    const { name, data } = await receiveFile(req);
    return reply.status(201).send(await saveFile(ctx, deps.storage, name, data));
  }));

  const send = (thumbnail: boolean) => async (ctx: Ctx, req: FastifyRequest, reply: FastifyReply) =>
    sendFile(reply, await openFile(ctx, deps.storage, idParams.parse(req.params).id, thumbnail));
  app.get('/api/v1/files/:id', withCtx(send(false)));
  app.get('/api/v1/files/:id/thumbnail', withCtx(send(true)));
}
