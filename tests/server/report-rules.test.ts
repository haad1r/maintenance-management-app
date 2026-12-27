import { expect, test } from 'vitest';
import { pointsOf, resolveRange, splitsFor, stepOf } from '../../src/shared/reports';

const r = (preset: string, today: string) => Object.values(resolveRange({ preset: preset as 'this_month' }, today));

test('named ranges follow today, also at the ends of months and years', () => {
  expect(r('last_7_weeks', '2026-12-15')).toEqual(['2026-10-27', '2026-12-15']);
  expect(r('last_7_days', '2027-01-03')).toEqual(['2026-12-27', '2027-01-03']);
  expect(r('last_3_months', '2026-05-31')).toEqual(['2026-02-28', '2026-05-31']);
  expect(r('last_12_months', '2028-02-29')).toEqual(['2027-02-28', '2028-02-29']);
  expect(r('this_week', '2026-12-20')).toEqual(['2026-12-14', '2026-12-20']);
  expect(r('this_month', '2028-02-10')).toEqual(['2028-02-01', '2028-02-29']);
  expect(r('last_month', '2027-01-31')).toEqual(['2026-12-01', '2026-12-31']);
  expect(r('this_year', '2026-12-31')).toEqual(['2026-01-01', '2026-12-31']);
  expect(r('last_year', '2026-01-01')).toEqual(['2025-01-01', '2025-12-31']);
  expect(resolveRange({ from: '2026-01-05', to: '2026-01-06' }, '2026-12-15')).toEqual({ from: '2026-01-05', to: '2026-01-06' });
});

test('a short range is shown by day, a longer one by week, a long one by month', () => {
  const step = (from: string, to: string) => stepOf({ from, to });
  expect(step('2026-12-01', '2026-12-14')).toBe('day');
  expect(step('2026-12-01', '2026-12-15')).toBe('week');
  expect(step('2026-01-01', '2026-12-31')).toBe('month');
});

test('the points cover the whole range, each at the start of its day, week or month', () => {
  expect(pointsOf({ from: '2026-12-30', to: '2027-01-01' }, 'day')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01']);
  expect(pointsOf({ from: '2026-10-27', to: '2026-11-09' }, 'week')).toEqual(['2026-10-26', '2026-11-02', '2026-11-09']);
  expect(pointsOf({ from: '2026-11-15', to: '2027-01-01' }, 'month')).toEqual(['2026-11-01', '2026-12-01', '2027-01-01']);
});

test('only splits that fit every measure are offered', () => {
  expect(splitsFor(['created', 'completed'])).toEqual(['time', 'team', 'user', 'asset', 'location', 'category', 'asset_type', 'vendor']);
  expect(splitsFor(['created', 'requested'])).toEqual(['time', 'asset', 'location', 'asset_type']);
});
