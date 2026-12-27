import { expect, test } from 'vitest';
import { parseCsv, toCsv } from '../../src/shared/csv';

test('reads back what is written here, with formulas, quotes and line breaks', () => {
  const rows = [['Name', 'Note'], ['=1+1', 'says "hi", twice'], ['-5', 'two\r\nlines'], ["'quoted'", '']];
  expect(parseCsv(toCsv(rows))).toEqual(rows);
  expect(parseCsv("a\n'tis\n")).toEqual([['a'], ["'tis"]]);
});

test('finds the separator by the headings, not by what is inside quotes', () => {
  expect(parseCsv('a;b\n1,5;2\n')).toEqual([['a', 'b'], ['1,5', '2']]);
  expect(parseCsv('a\tb\n1;2\t3')).toEqual([['a', 'b'], ['1;2', '3']]);
  expect(parseCsv('"a;b;c",d\n1,2')).toEqual([['a;b;c', 'd'], ['1', '2']]);
  expect(parseCsv('only\none')).toEqual([['only'], ['one']]);
});

test('any kind of line end, and blank lines in between still count as lines', () => {
  for (const end of ['\n', '\r\n', '\r']) expect(parseCsv(['\uFEFFa,b', '1,2', '', '  ', ',', '3,'].join(end) + end)).toEqual([['a', 'b'], ['1', '2'], [''], ['  '], ['', ''], ['3', '']]);
  expect(parseCsv('a\n1\n\n\n')).toEqual([['a'], ['1']]);
  expect(parseCsv('')).toEqual([]);
});

test('a quote that is never closed is only a quote', () => {
  expect(parseCsv('a,b\n"pipe,1\n2,3')).toEqual([['a', 'b'], ['"pipe', '1'], ['2', '3']]);
  expect(parseCsv('a,b\n1/2" pipe,"x"y')).toEqual([['a', 'b'], ['1/2" pipe', 'xy']]);
  expect(parseCsv(`a\n${'"a""\n'.repeat(50_000)}`).length).toBeGreaterThan(1);
});
