import { expect, test } from 'vitest';
import { checkUsage, dateOf, fresh, type PlanInterval, planProblems, type Progress, skipTo, upcoming } from '../../src/shared/planning';

const every = (n: number, unit: 'day' | 'week' | 'month' | 'year', id = `${n}${unit}`): PlanInterval => ({ id, title: id, description: '', procedureId: null, time: { every: n, unit }, usage: null });
const dates = (interval: PlanInterval, start: string, n: number) => Array.from({ length: n }, (_, i) => dateOf(interval.time!, fresh(start), i + 1));

test('monthly from the 31st stays at the end of each month, in a leap year too', () => {
  expect(dates(every(1, 'month'), '2027-01-31', 14)).toEqual(['2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31', '2027-06-30', '2027-07-31', '2027-08-31', '2027-09-30', '2027-10-31', '2027-11-30', '2027-12-31', '2028-01-31', '2028-02-29', '2028-03-31']);
  expect(dates(every(1, 'year'), '2028-02-29', 4)).toEqual(['2029-02-28', '2030-02-28', '2031-02-28', '2032-02-29']);
});

test('what falls on one day comes together', () => {
  const intervals = [every(1, 'month'), every(3, 'month'), every(1, 'year')];
  const next = upcoming(intervals, () => fresh('2026-01-01'), 12);
  expect(next[0]).toEqual({ date: '2026-02-01', intervalIds: ['1month'] });
  expect(next[2]).toEqual({ date: '2026-04-01', intervalIds: ['1month', '3month'] });
  expect(next[11]).toEqual({ date: '2027-01-01', intervalIds: ['1month', '3month', '1year'] });
});

test('moving on stops at the first date that is not before the one given', () => {
  const { time } = every(1, 'month');
  expect(dateOf(time!, skipTo(time!, fresh('2020-01-31'), '2026-12-15'))).toBe('2026-12-31');
  expect(dateOf(time!, skipTo(time!, fresh('2020-01-15'), '2026-12-15'))).toBe('2026-12-15');
  expect(dateOf(time!, skipTo(time!, fresh('2027-03-01'), '2026-12-15'))).toBe('2027-04-01');
  const daily = every(2, 'day').time!;
  expect(dateOf(daily, skipTo(daily, fresh('2000-01-01'), '2026-12-15'))).toBe('2026-12-16');
});

test('usage comes due at each multiple, once however far it went past', () => {
  const start = { ...fresh('2026-01-01'), baseline: 0 };
  const read = (p: Progress, id: string, value: number) => checkUsage(250, p, 0, { id, value });
  expect(read(start, 'a', 249.999).due).toBe(false);
  const at = read(start, 'a', 250);
  expect([at.due, at.progress.baseline]).toEqual([true, 250]);
  const far = read(start, 'a', 1300);
  expect([far.due, far.progress.baseline]).toEqual([true, 1250]);
  expect(read(far.progress, 'a', 1300).due).toBe(false);
  expect(read(far.progress, 'b', 1499).due).toBe(false);
  expect(read(far.progress, 'b', 1500).due).toBe(true);
});

test('a reading corrected afterwards counts as if it had been right at once', () => {
  const start = { ...fresh('2026-01-01'), baseline: 900 };
  const high = checkUsage(250, start, null, { id: 'a', value: 10_000 });
  expect(high.due).toBe(true);
  const right = checkUsage(250, high.progress, null, { id: 'a', value: 1000 });
  expect([right.due, right.progress.baseline]).toEqual([false, 900]);
  const low = checkUsage(250, start, null, { id: 'a', value: 100 });
  expect([low.due, low.progress.baseline]).toEqual([false, 100]);
  expect(checkUsage(250, low.progress, null, { id: 'a', value: 1000 })).toMatchObject({ due: false, progress: { baseline: 900 } });
  // A new meter that starts at nothing again.
  expect(checkUsage(250, low.progress, null, { id: 'b', value: 350 }).due).toBe(true);
});

test('usage counts from where it was told to, or from the first reading', () => {
  const none = fresh('2026-01-01');
  expect(checkUsage(250, none, null, { id: 'a', value: 4000 })).toMatchObject({ due: false, progress: { baseline: 4000 } });
  const later = { ...none, baseline: 5000 };
  expect(checkUsage(250, later, 5000, { id: 'a', value: 4000 })).toMatchObject({ due: false, progress: { baseline: 5000 } });
});

test('what cannot work is refused beside what it is about', () => {
  const target = { id: 't', assetId: 'x', locationId: null, meterId: null, startReading: null };
  const say = (p: Partial<Parameters<typeof planProblems>[0]>) => Object.fromEntries(planProblems({ targets: [target], intervals: [every(1, 'month')], ...p }));
  expect(say({})).toEqual({});
  expect(say({ targets: [{ ...target, assetId: null }] })).toHaveProperty(['targets.0.assetId']);
  expect(say({ targets: [target, { ...target, id: 'u' }] })).toHaveProperty(['targets.1.assetId']);
  expect(say({ intervals: [{ ...every(1, 'month'), time: null }] })).toHaveProperty(['intervals.0.time']);
  expect(say({ intervals: [{ ...every(1, 'month'), usage: 5 }] })).toHaveProperty(['targets.0.meterId']);
});
