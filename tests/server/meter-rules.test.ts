import { expect, test } from 'vitest';
import { addUnits, readingDue } from '../../src/shared/meters';

test('months and years keep the day, or take the last one of a shorter month', () => {
  expect(addUnits('2027-01-31', 1, 'month')).toBe('2027-02-28');
  expect(addUnits('2027-01-31', 2, 'month')).toBe('2027-03-31');
  expect(addUnits('2028-02-29', 1, 'year')).toBe('2029-02-28');
  expect(addUnits('2028-02-29', 4, 'year')).toBe('2032-02-29');
  expect(addUnits('2026-11-15', 3, 'month')).toBe('2027-02-15');
  expect(addUnits('2026-12-30', 2, 'week')).toBe('2027-01-13');
  expect(addUnits('2026-12-30', 3, 'day')).toBe('2027-01-02');
  expect(addUnits('2027-03-31', -1, 'month')).toBe('2027-02-28');
});

test('a reading is due one period after the last', () => {
  expect(readingDue({ every: 2, unit: 'week' }, '2026-12-15')).toBe('2026-12-29');
  expect(readingDue(null, '2026-12-15')).toBeNull();
});
