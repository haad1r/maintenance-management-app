import type { LiveSubject } from '../db/schema/activity';
import type { Ctx } from './context';

/** Tells open screens that something changed. Carries ids only; the screen asks for what it may see. */
export interface LiveEvent {
  type: string;
  subjectType: LiveSubject;
  subjectId: string;
}
interface Listener {
  orgId: string;
  userId: string;
  send(e: LiveEvent): void;
  close(): void;
}
export interface Published extends LiveEvent {
  /** Only these people receive it; everyone in the organization when left out. */
  audience?: string[];
}

/** Kept in memory: one server process is enough here. */
export class EventBus {
  private listeners = new Set<Listener>();

  add(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  emit(orgId: string, { audience, ...event }: Published) {
    for (const l of this.listeners) {
      if (l.orgId === orgId && (!audience || audience.includes(l.userId))) l.send(event);
    }
  }
  disconnect(orgId: string, userId: string) {
    for (const l of [...this.listeners]) if (l.orgId === orgId && l.userId === userId) l.close();
  }
  closeAll() {
    for (const l of [...this.listeners]) l.close();
  }
}

/** Inside a transaction the event waits until it commits. */
export function publish(ctx: Ctx, e: Published): void {
  if (ctx.afterCommit) ctx.afterCommit.push(() => ctx.events.emit(ctx.orgId, e));
  else ctx.events.emit(ctx.orgId, e);
}
