import { expect, test } from 'vitest';
import { dueInstant, isOverdue } from '../../src/server/modules/workorders/dates';

const NY = 'America/New_York';
const wo = (dueDate: string | null, dueTime: string | null = null, status = 'open') => ({ dueDate, dueTime, status });
const at = (iso: string) => new Date(iso);

test('a date without a time is due at the end of that day in the organization’s time zone', () => {
  expect(dueInstant('2026-12-15', null, NY)).toEqual(at('2026-12-16T05:00:00Z'));
  expect(isOverdue(wo('2026-12-15'), at('2026-12-16T04:59:59Z'), NY)).toBe(false);
  expect(isOverdue(wo('2026-12-15'), at('2026-12-16T05:00:00Z'), NY)).toBe(true);
});

test('days with a clock change are 23 or 25 hours long', () => {
  expect(dueInstant('2026-03-08', null, NY)).toEqual(at('2026-03-09T04:00:00Z'));
  expect(dueInstant('2026-11-01', null, NY)).toEqual(at('2026-11-02T05:00:00Z'));
});

test('a time is read in the organization’s time zone', () => {
  expect(dueInstant('2026-07-01', '15:30', NY)).toEqual(at('2026-07-01T19:30:00Z'));
  expect(dueInstant('2026-07-01', '15:30', 'Asia/Karachi')).toEqual(at('2026-07-01T10:30:00Z'));
});

test('done work and work without a due date are never overdue', () => {
  expect(isOverdue(wo('2020-01-01', null, 'done'), at('2026-12-16T05:00:00Z'), NY)).toBe(false);
  expect(isOverdue(wo(null), at('2026-12-16T05:00:00Z'), NY)).toBe(false);
});
