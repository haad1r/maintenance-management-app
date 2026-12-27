/** One entry of an asset's status history. Moments are in milliseconds. */
export interface StatusChange {
  at: number;
  status: 'online' | 'offline' | 'do_not_track';
  downtimeType: 'planned' | 'unplanned' | null;
  reason: string | null;
}
export type Kind = 'online' | 'planned' | 'unplanned' | 'untracked';
export interface Span {
  kind: Kind;
  reason: string | null;
  start: number;
  end: number;
  /** An unplanned downtime that began here, and not before the range. */
  fails: boolean;
  /** How long the repair took when this ends one, in hours. */
  repaired: number | null;
}

const HOUR = 3_600_000;
const kindOf = (c: StatusChange): Kind => (c.status === 'online' ? 'online' : c.status === 'do_not_track' ? 'untracked' : (c.downtimeType ?? 'unplanned'));

/** How long each status lasted between two moments. `changes` are in order; until the first, the asset was online. */
export function spansOf(createdAt: number, changes: StatusChange[], from: number, to: number): Span[] {
  const all: StatusChange[] = [{ at: createdAt, status: 'online', downtimeType: null, reason: null }, ...changes];
  const spans: Span[] = [];
  let brokeAt: number | null = null;
  all.forEach((c, i) => {
    const kind = kindOf(c);
    const next = all[i + 1];
    const fails = kind === 'unplanned' && brokeAt === null;
    if (fails) brokeAt = c.at;
    const ends = kind === 'unplanned' && next && kindOf(next) !== 'unplanned';
    const repaired = ends && next.at >= from && next.at < to ? (next.at - brokeAt!) / HOUR : null;
    if (ends) brokeAt = null;
    const start = Math.max(c.at, from);
    const end = Math.min(next?.at ?? Infinity, to);
    if (end > start) spans.push({ kind, reason: c.reason, start, end, fails: fails && c.at >= from, repaired });
  });
  return spans;
}

export interface Health {
  /** Hours of each. */
  online: number;
  planned: number;
  unplanned: number;
  failures: number;
  /** How long each repair that ended took, in hours. */
  repairs: number[];
}

/** Adds up spans, of one asset or of many. `within` cuts them to a shorter time, such as one week. */
export function healthOf(spans: Span[], within?: { from: number; to: number }): Health {
  const sum: Health = { online: 0, planned: 0, unplanned: 0, failures: 0, repairs: [] };
  for (const s of spans) {
    const hours = (Math.min(s.end, within?.to ?? Infinity) - Math.max(s.start, within?.from ?? -Infinity)) / HOUR;
    if (hours > 0 && s.kind !== 'untracked') sum[s.kind] += hours;
    if (s.fails) sum.failures++;
    if (s.repaired !== null) sum.repairs.push(s.repaired);
  }
  return sum;
}

/** In percent of the time that was tracked. */
export const availabilityOf = ({ online, planned, unplanned }: Health): number | null => (online + planned + unplanned > 0 ? (online / (online + planned + unplanned)) * 100 : null);
/** Mean time between failures. */
export const mtbfOf = (h: Health): number | null => (h.failures ? h.online / h.failures : null);
/** Mean time to repair. */
export const mttrOf = (h: Health): number | null => (h.repairs.length ? h.repairs.reduce((a, b) => a + b, 0) / h.repairs.length : null);
