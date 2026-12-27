import { expect, test } from 'vitest';
import { describe as say, followDate, inPattern, nextDate, nextDue, ruleFor, type Recurrence } from '../../src/shared/recurrence';

const run = (rule: Recurrence, from: string, times: number) => {
  const dates: string[] = [];
  for (let d = from; dates.length < times; dates.push(d)) d = nextDate(rule, d);
  return dates;
};

test('the 31st uses the last day of shorter months and then returns to the 31st', () => {
  const rule: Recurrence = { kind: 'monthly_date', every: 1, day: 31 };
  expect(run(rule, '2027-01-31', 4)).toEqual(['2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
  expect(run({ ...rule, every: 3 }, '2027-11-30', 2)).toEqual(['2028-02-29', '2028-05-31']);
});

test('29 February falls on the 28th in ordinary years', () => {
  const rule: Recurrence = { kind: 'yearly', every: 1, month: 2, day: 29 };
  expect(run(rule, '2024-02-29', 4)).toEqual(['2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29']);
});

test('several weekdays are used in order before weeks are skipped', () => {
  const rule: Recurrence = { kind: 'weekly', every: 2, weekdays: [1, 4] };
  expect(run(rule, '2026-12-14', 3)).toEqual(['2026-12-17', '2026-12-28', '2026-12-31']);
  expect(run({ kind: 'weekly', every: 1, weekdays: [0] }, '2026-12-13', 2)).toEqual(['2026-12-20', '2026-12-27']);
});

test('daily patterns cross years and clock changes', () => {
  expect(run({ kind: 'daily', every: 3 }, '2026-12-30', 2)).toEqual(['2027-01-02', '2027-01-05']);
  expect(nextDate({ kind: 'daily', every: 1 }, '2027-03-13')).toBe('2027-03-14');
  expect(nextDate({ kind: 'daily', every: 1 }, '2027-11-07')).toBe('2027-11-08');
});

test('weekdays of the month', () => {
  expect(run({ kind: 'monthly_weekday', every: 1, nth: -1, weekday: 5 }, '2026-12-25', 3)).toEqual(['2027-01-29', '2027-02-26', '2027-03-26']);
  expect(run({ kind: 'monthly_weekday', every: 1, nth: 2, weekday: 2 }, '2026-12-08', 2)).toEqual(['2027-01-12', '2027-02-09']);
});

test('dates already past are skipped, keeping the rhythm', () => {
  expect(nextDue({ kind: 'daily', every: 1 }, '2026-12-05', '2026-12-15')).toBe('2026-12-15');
  expect(nextDue({ kind: 'daily', every: 7 }, '2026-12-01', '2026-12-15')).toBe('2026-12-15');
  expect(nextDue({ kind: 'daily', every: 7 }, '2026-12-02', '2026-12-15')).toBe('2026-12-16');
  expect(nextDue({ kind: 'monthly_date', every: 1, day: 31 }, '2026-08-31', '2027-02-10')).toBe('2027-02-28');
  expect(nextDue({ kind: 'daily', every: 1 }, '2026-12-20', '2026-12-15')).toBe('2026-12-21');
});

test('a pattern starts from the due date and follows it when it moves', () => {
  expect(ruleFor('weekly', '2026-12-15')).toEqual({ kind: 'weekly', every: 1, weekdays: [2] });
  expect(ruleFor('monthly_weekday', '2026-12-15')).toEqual({ kind: 'monthly_weekday', every: 1, nth: 3, weekday: 2 });
  expect(ruleFor('monthly_weekday', '2026-12-29')).toEqual({ kind: 'monthly_weekday', every: 1, nth: -1, weekday: 2 });
  expect(followDate({ kind: 'monthly_date', every: 2, day: 15 }, '2026-12-14')).toEqual({ kind: 'monthly_date', every: 2, day: 14 });
  expect(followDate({ kind: 'monthly_weekday', every: 1, nth: -1, weekday: 5 }, '2027-02-25')).toEqual({ kind: 'monthly_weekday', every: 1, nth: -1, weekday: 4 });
  expect(followDate({ kind: 'weekly', every: 1, weekdays: [2] }, '2026-12-17')).toEqual({ kind: 'weekly', every: 1, weekdays: [4] });
  expect(followDate({ kind: 'weekly', every: 1, weekdays: [1, 4] }, '2026-12-16')).toEqual({ kind: 'weekly', every: 1, weekdays: [1, 4] });
  expect(followDate({ kind: 'daily', every: 2 }, '2026-12-16')).toEqual({ kind: 'daily', every: 2 });
});

test('a date is in the pattern or was moved out of it', () => {
  const last: Recurrence = { kind: 'monthly_date', every: 2, day: 31 };
  expect([inPattern(last, '2027-02-28'), inPattern(last, '2027-02-27'), inPattern(last, '2027-01-31')]).toEqual([true, false, true]);
  const sundays: Recurrence = { kind: 'weekly', every: 3, weekdays: [0] };
  expect([inPattern(sundays, '2027-01-10'), inPattern(sundays, '2027-01-11')]).toEqual([true, false]);
  expect(inPattern({ kind: 'daily', every: 9 }, '2027-01-11')).toBe(true);
});

test('patterns read as sentences', () => {
  expect(say({ kind: 'daily', every: 1 })).toBe('Every day');
  expect(say({ kind: 'weekly', every: 2, weekdays: [1, 4] })).toBe('Every 2 weeks on Monday and Thursday');
  expect(say({ kind: 'monthly_date', every: 1, day: 22 })).toBe('Every month on the 22nd');
  expect(say({ kind: 'monthly_date', every: 3, day: 11 })).toBe('Every 3 months on the 11th');
  expect(say({ kind: 'monthly_weekday', every: 1, nth: -1, weekday: 5 })).toBe('Every month on the last Friday');
  expect(say({ kind: 'yearly', every: 1, month: 2, day: 29 })).toBe('Every year on February 29');
});
