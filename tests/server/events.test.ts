import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { recordActivity } from '../../src/server/core/activity';
import { inTx } from '../../src/server/core/context';
import { publish, type LiveEvent } from '../../src/server/core/events';
import { addMember, makeOrg, testApp, type Client, type TestApp } from '../helpers/app';
import { ctxFor } from '../helpers/ctx';

let t: TestApp;
let a: Client;
let b: Client;
let port: number;
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  b = await makeOrg(t, 'B');
  await t.app.listen({ port: 0, host: '127.0.0.1' });
  port = (t.app.server.address() as AddressInfo).port;
});
afterAll(() => t?.close());

/** Opens a real stream and collects what arrives. */
async function listen(c: Client) {
  const abort = new AbortController();
  const res = await fetch(`http://127.0.0.1:${port}/api/v1/events`, {
    headers: { cookie: [...c.cookies].map(([k, v]) => `${k}=${v}`).join('; ') },
    signal: abort.signal,
  });
  const received: LiveEvent[] = [];
  let ended = false;
  void (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of res.body!) {
      for (const line of decoder.decode(chunk).split('\n')) if (line.startsWith('data: ')) received.push(JSON.parse(line.slice(6)));
    }
  })().catch(() => {}).finally(() => (ended = true));
  return { res, received, isEnded: () => ended, stop: () => abort.abort() };
}

test('a change reaches open screens in the same organization only, as ids without contents', async () => {
  const mine = await listen(a);
  const theirs = await listen(b);
  expect(mine.res.headers.get('content-type')).toContain('text/event-stream');
  const { body } = await a.post('/assets', { name: 'Secret machine' });
  await b.post('/assets', { name: 'Other machine' });
  await expect.poll(() => mine.received.length).toBe(1);
  await expect.poll(() => theirs.received.length).toBe(1);
  expect(mine.received[0]).toEqual({ type: 'created', subjectType: 'asset', subjectId: body.id });
  expect(theirs.received[0]!.subjectId).not.toBe(body.id);
  mine.stop();
  theirs.stop();
});

test('an event with an audience reaches only those people', async () => {
  const p = await addMember(t, a.orgId);
  const seen = await listen(p);
  const unseen = await listen(a);
  const ctx = await ctxFor(t, a);
  publish(ctx, { type: 'x', subjectType: 'workorder', subjectId: 'one', audience: [p.userId] });
  publish(ctx, { type: 'y', subjectType: 'workorder', subjectId: 'two' });
  await expect.poll(() => seen.received.map((e) => e.type)).toEqual(['x', 'y']);
  await expect.poll(() => unseen.received.map((e) => e.type)).toEqual(['y']);
  expect(seen.received[0]).not.toHaveProperty('audience');
  seen.stop();
  unseen.stop();
});

test('a change that is undone publishes nothing', async () => {
  const stream = await listen(a);
  const ctx = await ctxFor(t, a);
  const entry = { subjectType: 'asset', subjectId: crypto.randomUUID() } as const;
  await inTx(ctx, async (tx) => {
    await recordActivity(tx, { ...entry, verb: 'undone' });
    throw new Error('stop');
  }).catch(() => {});
  await inTx(ctx, (tx) => recordActivity(tx, { ...entry, verb: 'kept' }));
  await expect.poll(() => stream.received.map((e) => e.type)).toEqual(['kept']);
  stream.stop();
});

test('deactivating someone closes their stream', async () => {
  const p = await addMember(t, a.orgId);
  const stream = await listen(p);
  await a.post(`/people/${p.userId}/deactivate`);
  await expect.poll(stream.isEnded).toBe(true);
});

test('the stream needs a session', async () => {
  expect((await fetch(`http://127.0.0.1:${port}/api/v1/events`)).status).toBe(401);
});
