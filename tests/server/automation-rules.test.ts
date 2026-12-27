import { expect, test } from 'vitest';
import { holds, matches } from '../../src/shared/automation';

const when = (kind: string, value: number | null = 10, upTo: number | null = null) => ({ meterId: 'm', when: kind, value, upTo }) as Parameters<typeof matches>[0];

test('a reading is compared with the limits', () => {
  const at = (t: Parameters<typeof matches>[0]) => [9.999, 10, 10.001, 20, 20.001].filter((v) => matches(t, v));
  expect(at(when('any', null))).toHaveLength(5);
  expect(at(when('above'))).toEqual([10.001, 20, 20.001]);
  expect(at(when('below'))).toEqual([9.999]);
  expect(at(when('between', 10, 20))).toEqual([10, 10.001, 20]);
  expect(at(when('outside', 10, 20))).toEqual([9.999, 20.001]);
});

test('hours belong to the day they start on, also over midnight', () => {
  const now = (weekday: number, time: string) => ({ assetStatus: null, weekday, time });
  const day = { kind: 'hours' as const, weekdays: [1], from: '08:00', to: '17:00' };
  expect([['07:59', false], ['08:00', true], ['16:59', true], ['17:00', false]].map(([t]) => holds(day, now(1, t as string)))).toEqual([false, true, true, false]);
  expect(holds(day, now(2, '09:00'))).toBe(false);
  const night = { ...day, from: '22:00', to: '06:00' };
  expect(holds(night, now(1, '23:00'))).toBe(true);
  expect(holds(night, now(2, '05:59'))).toBe(true);
  expect(holds(night, now(2, '06:00'))).toBe(false);
  // Early on Monday still belongs to Sunday's night.
  expect(holds(night, now(1, '05:00'))).toBe(false);
  expect(holds({ ...night, weekdays: [6] }, now(0, '05:00'))).toBe(true);
  expect(holds({ ...day, from: '08:00', to: '08:00' }, now(1, '07:00'))).toBe(true);
});

test('the status of the asset must be one of those chosen', () => {
  const c = { kind: 'asset_status' as const, is: ['online' as const] };
  const now = { weekday: 1, time: '10:00' };
  expect(holds(c, { ...now, assetStatus: 'online' })).toBe(true);
  expect(holds(c, { ...now, assetStatus: 'offline' })).toBe(false);
  expect(holds(c, { ...now, assetStatus: null })).toBe(false);
});
