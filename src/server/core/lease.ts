import { randomUUID } from 'node:crypto';
import { and, eq, lt, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { jobLeases } from '../db/schema/jobs';

const LASTS_S = 90;
const RENEWED_MS = 25_000;

/**
 * Lets one server at a time do the work that happens by itself, also while a new version starts before the old one stops.
 * The time is the database's, as the clocks of two servers differ.
 */
export class Lease {
  private readonly me = randomUUID();
  private heldUntil = 0;
  private timer: NodeJS.Timeout | undefined;
  constructor(private db: Db, private name: string) {}

  /** A little early, so that it ends here before it ends in the database. */
  get held(): boolean {
    return performance.now() < this.heldUntil;
  }
  async start(): Promise<void> {
    await this.renew();
    this.timer = setInterval(() => void this.renew(), RENEWED_MS);
  }
  private async renew(): Promise<void> {
    const asked = performance.now();
    const until = sql`now() + make_interval(secs => ${LASTS_S}::int)`;
    try {
      const got = await this.db
        .insert(jobLeases)
        .values({ name: this.name, holder: this.me, until: until as never })
        .onConflictDoUpdate({ target: jobLeases.name, set: { holder: this.me, until }, setWhere: or(eq(jobLeases.holder, this.me), lt(jobLeases.until, sql`now()`)) })
        .returning({ name: jobLeases.name });
      this.heldUntil = got.length ? asked + (LASTS_S - 15) * 1000 : 0;
    } catch {
      // The database cannot be reached. What is held runs out by itself.
    }
  }
  /** So that the next server need not wait. */
  async stop(): Promise<void> {
    clearInterval(this.timer);
    this.heldUntil = 0;
    await this.db.delete(jobLeases).where(and(eq(jobLeases.name, this.name), eq(jobLeases.holder, this.me)));
  }
}
