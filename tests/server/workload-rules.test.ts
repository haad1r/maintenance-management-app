import { expect, test } from 'vitest';
import { capacityOn, layOut, shares } from '../../src/shared/workload';

test('without a rotation, Monday to Friday are eight hours', () => {
  expect(['2026-12-14', '2026-12-18', '2026-12-19', '2026-12-20', '2019-01-07'].map((d) => capacityOn(null, d))).toEqual([480, 480, 0, 0, 480]);
});

test('a cycle runs on over months, and back before its start', () => {
  const fourOnTwoOff = { startDate: '2026-12-01', minutes: [600, 600, 600, 600, 0, 0] };
  const run = (dates: string[]) => dates.map((d) => capacityOn(fourOnTwoOff, d));
  expect(run(['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07'])).toEqual([600, 0, 0, 600]);
  expect(run(['2026-11-30', '2026-11-29', '2026-11-28', '2026-11-25'])).toEqual([0, 0, 600, 600]);
  // 90 days later is the first day of a cycle again.
  expect(run(['2027-02-28', '2027-03-01'])).toEqual([0, 600]);
  expect(capacityOn({ startDate: '2026-12-01', minutes: [60] }, '1999-01-01')).toBe(60);
});

test('people share an estimate in whole minutes that add up to it', () => {
  expect(shares(100, 3)).toEqual([34, 33, 33]);
  expect(shares(null, 2)).toEqual([0, 0]);
  expect(shares(1, 4)).toEqual([1, 0, 0, 0]);
});

test('a share is laid over the working days up to the due day', () => {
  // Friday to Monday, so over the weekend.
  expect(layOut(100, { startDate: '2026-12-18', dueDate: '2026-12-21' }, null)).toEqual([{ date: '2026-12-18', minutes: 50 }, { date: '2026-12-21', minutes: 50 }]);
  expect(layOut(100, { startDate: '2026-12-14', dueDate: '2026-12-16' }, null).map((d) => d.minutes)).toEqual([33, 34, 33]);
  expect(layOut(90, { startDate: '2026-12-01', dueDate: '2026-12-02' }, { startDate: '2026-12-01', minutes: [600, 300] }).map((d) => d.minutes)).toEqual([60, 30]);
});

test('all of it is on the due day when there is no start, no working day, or a start that is too late', () => {
  const onDue = (startDate: string | null, dueDate: string) => layOut(60, { startDate, dueDate }, null);
  expect(onDue(null, '2026-12-19')).toEqual([{ date: '2026-12-19', minutes: 60 }]);
  expect(onDue('2026-12-19', '2026-12-20')).toEqual([{ date: '2026-12-20', minutes: 60 }]);
  expect(onDue('2026-12-25', '2026-12-18')).toEqual([{ date: '2026-12-18', minutes: 60 }]);
  expect(layOut(60, { startDate: '2026-12-18', dueDate: null }, null)).toEqual([]);
});

test('work that started ages ago is not counted day by day for ever', () => {
  const long = layOut(1000, { startDate: '1000-01-01', dueDate: '2026-12-18' }, null);
  expect(long.length).toBeLessThan(300);
  expect(long.reduce((sum, d) => sum + d.minutes, 0)).toBe(1000);
});
