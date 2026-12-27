import { expect, test } from 'vitest';
import { healthOf, spansOf, type StatusChange } from '../../src/shared/health';

const HOUR = 3600_000;
const at = (h: number) => h * HOUR;
const change = (h: number, status: StatusChange['status'], downtimeType: StatusChange['downtimeType'] = null, reason: string | null = null): StatusChange => ({ at: at(h), status, downtimeType, reason });
const health = (changes: StatusChange[], from: number, to: number, created = 0) => healthOf(spansOf(at(created), changes, at(from), at(to)));

test('an asset is online from when it was added until something is said', () => {
  expect(health([], 0, 10)).toMatchObject({ online: 10, planned: 0, unplanned: 0, failures: 0 });
  expect(health([], 0, 10, 4)).toMatchObject({ online: 6 });
  expect(health([], 0, 10, 12)).toMatchObject({ online: 0 });
});

test('each status lasts until the next, cut at both ends of the range', () => {
  const changes = [change(2, 'offline', 'unplanned', 'Leak'), change(6, 'online'), change(8, 'offline', 'planned'), change(20, 'online')];
  expect(health(changes, 4, 10)).toMatchObject({ online: 2, unplanned: 2, planned: 2 });
});

test('time that is not tracked counts as neither', () => {
  expect(health([change(2, 'do_not_track'), change(6, 'online')], 0, 10)).toMatchObject({ online: 6, planned: 0, unplanned: 0 });
});

test('a failure counts when it begins in the range, once even if its reason is corrected', () => {
  const changes = [change(2, 'offline', 'unplanned', 'Leak'), change(3, 'offline', 'unplanned', 'Broken pipe'), change(6, 'online')];
  expect(health(changes, 0, 10).failures).toBe(1);
  expect(health(changes, 4, 10).failures).toBe(0);
  // From planned work into a breakdown.
  expect(health([change(1, 'offline', 'planned'), change(2, 'offline', 'unplanned'), change(3, 'online')], 0, 10).failures).toBe(1);
});

test('a repair takes from the failure until it is online again, also from before the range', () => {
  const changes = [change(2, 'offline', 'unplanned'), change(3, 'offline', 'unplanned', 'Pipe'), change(6, 'online'), change(9, 'offline', 'unplanned')];
  expect(health(changes, 4, 10).repairs).toEqual([4]);
  expect(health(changes, 0, 10).repairs).toEqual([4]);
});
