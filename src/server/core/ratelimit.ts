import type { Clock } from './clock';
import { AppError } from './errors';

/** Lets only so many pieces of heavy work run at once; a few more wait. */
export class Turns {
  private running = 0;
  private waiting: (() => void)[] = [];
  constructor(private max: number, private maxWaiting: number) {}

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.running < this.max) this.running++;
    else if (this.waiting.length >= this.maxWaiting) throw new AppError('rate_limited', 'This is busy right now. Please try again in a minute.');
    else await new Promise<void>((go) => this.waiting.push(go));
    try {
      return await work();
    } finally {
      // The place goes straight to the next one.
      const next = this.waiting.shift();
      if (next) next();
      else this.running--;
    }
  }
}

/** Counts attempts per key in a sliding window. Kept in memory: one server process is enough here. */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private clock: Clock, private max: number, private windowMs = 60_000) {}

  private recent(key: string) {
    const since = this.clock.now().getTime() - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter((at) => at > since);
    if (list.length) this.hits.set(key, list);
    else this.hits.delete(key);
    return list;
  }

  /** Counts an attempt, or refuses it. Returns a way to take it back, for attempts that turn out fine. */
  take(key: string): () => void {
    if (this.hits.size > 10_000) for (const k of [...this.hits.keys()]) this.recent(k);
    const list = this.recent(key);
    if (list.length >= this.max) throw new AppError('rate_limited', `Too many attempts. Please wait ${this.windowMs > 60_000 ? 'a while' : 'a minute'} and try again.`);
    const at = this.clock.now().getTime();
    this.hits.set(key, [...list, at]);
    return () => {
      const now = this.recent(key);
      const i = now.indexOf(at);
      if (i >= 0) this.hits.set(key, now.toSpliced(i, 1));
    };
  }
}
