import { loadContext, type Ctx } from '../../src/server/core/context';
import type { Client, TestApp } from './app';

export async function ctxFor(t: TestApp, c: Client): Promise<Ctx> {
  const ctx = await loadContext({ db: t.db, clock: t.clock, events: t.app.events }, c.userId);
  if (!ctx) throw new Error('no active membership');
  return ctx;
}
