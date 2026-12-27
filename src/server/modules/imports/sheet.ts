import { IMPORTS, type ImportKind, type ImportNote, type ImportResult } from '../../../shared/imports';
import { centsOf, listOf, momentOf, plain, type Moment } from './values';

const MOST_NOTES = 200;

/** What was found out about a file while reading it. */
export class Sheet {
  readonly lines: Line[];
  counts = { created: 0, updated: 0, unchanged: 0 };
  private problemNotes: ImportNote[] = [];
  private warningNotes: ImportNote[] = [];

  constructor(
    readonly kind: ImportKind,
    rows: string[][],
    readonly columns: Record<string, number>,
    readonly dayFirst: boolean,
    readonly timeZone: string,
  ) {
    // The headings are line 1.
    this.lines = rows.map((cells, n) => new Line(this, n + 2, cells)).filter((l) => !l.isEmpty);
  }

  get problems() {
    return this.problemNotes.length;
  }
  note(line: number, kind: ImportNote['kind'], text: string) {
    (kind === 'problem' ? this.problemNotes : this.warningNotes).push({ line, kind, text });
  }
  result(): ImportResult {
    const byLine = (a: ImportNote, b: ImportNote) => a.line - b.line;
    return {
      ...(this.problems ? { created: 0, updated: 0, unchanged: 0 } : this.counts),
      notes: [...this.problemNotes.sort(byLine), ...this.warningNotes.sort(byLine)].slice(0, MOST_NOTES),
      problems: this.problemNotes.length,
      warnings: this.warningNotes.length,
    };
  }
}

/** One row. Reading an empty cell gives undefined, which changes nothing. */
export class Line {
  constructor(
    private sheet: Sheet,
    /** As a spreadsheet counts. */
    readonly at: number,
    private cells: string[],
  ) {}

  get isEmpty() {
    return Object.values(this.sheet.columns).every((at) => !this.cells[at]?.trim());
  }
  problem(text: string) {
    this.sheet.note(this.at, 'problem', text);
  }
  warn(text: string) {
    this.sheet.note(this.at, 'warning', text);
  }
  label(key: string): string {
    return IMPORTS[this.sheet.kind].fields.find((f) => f.key === key)!.label;
  }

  get(key: string): string | undefined {
    const at = this.sheet.columns[key];
    // The database cannot hold this character, and nobody can see it.
    return (at === undefined ? '' : (this.cells[at] ?? '')).replaceAll('\u0000', '').trim() || undefined;
  }
  text(key: string, most = 200): string | undefined {
    const value = this.get(key);
    if (value && value.length > most) this.problem(`${this.label(key)} is longer than ${most.toLocaleString('en-US')} characters.`);
    return value;
  }
  required(key: string, most = 200): string {
    const value = this.text(key, most);
    if (!value) this.problem(`${this.label(key)} is empty.`);
    return value ?? '';
  }
  private read<T>(key: string, as: (text: string) => T | null, what: string): T | undefined {
    const text = this.get(key);
    if (text === undefined) return undefined;
    const value = as(text);
    if (value === null) this.problem(`${this.label(key)} “${text.slice(0, 60)}” is not ${what}.`);
    return value ?? undefined;
  }
  number(key: string, as: (text: string) => number | null, what: string): number | undefined {
    return this.read(key, as, what);
  }
  cents(key: string): number | undefined {
    return this.read(key, centsOf, 'an amount such as 12.50');
  }
  moment(key: string): Moment | undefined {
    return this.read(key, (t) => momentOf(t, this.sheet.dayFirst, this.sheet.timeZone), `a date such as ${this.sheet.dayFirst ? '25/04/2026' : '04/25/2026'} or 2026-04-25`);
  }
  /** One of a few words, such as a status. */
  choice<T extends string>(key: string, words: Record<string, T>): T | undefined {
    return this.read(key, (t) => words[plain(t).replace(/[_-]/g, ' ')] ?? null, `known. Use one of these: ${[...new Set(Object.keys(words))].join(', ')}`);
  }
  types(key = 'types'): string[] | undefined {
    const value = this.get(key);
    if (value === undefined) return undefined;
    const types = listOf(value);
    if (types.length > 30 || types.some((t) => t.length > 60)) this.problem(`${this.label(key)} can hold up to 30, of up to 60 characters each.`);
    return types;
  }
}
