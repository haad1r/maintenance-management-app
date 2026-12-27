export type Cell = string | number | null;

// A spreadsheet runs text that begins like this as a formula, so it is marked as text.
const FORMULA = /^[=+\-@\t\r＝＋－＠]/;

function written(cell: Cell): string {
  if (cell === null) return '';
  if (typeof cell === 'number') return String(cell);
  const text = FORMULA.test(cell) ? `'${cell}` : cell;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** Text that Excel opens with every letter intact, hence the mark at the start. */
export const toCsv = (rows: Cell[][]): string => `\uFEFF${rows.map((r) => r.map(written).join(',')).join('\r\n')}\r\n`;

/** The separator is whichever the first line has most of, outside quotes. */
function separatorOf(text: string): string {
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let quoted = false;
  for (const c of text) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === '\n' || c === '\r')) break;
    else if (!quoted && c in counts) counts[c as keyof typeof counts]++;
  }
  return Object.entries(counts).reduce((best, next) => (next[1] > best[1] ? next : best))[0];
}

/** Where the quote that opened before `from` closes, or -1. */
function closing(text: string, from: number): number {
  for (let at = text.indexOf('"', from); at >= 0; at = text.indexOf('"', at + 2)) if (text[at + 1] !== '"') return at;
  return -1;
}

/** Reads a file saved by a spreadsheet or another system. Empty lines in between are kept, so that rows can be counted as a spreadsheet does. */
export function parseCsv(file: string): string[][] {
  const text = file.replace(/^\uFEFF/, '');
  const separator = separatorOf(text);
  const ends = new RegExp(`[${separator}\\r\\n]`, 'g');
  const rows: string[][] = [];
  let row: string[] = [];
  let filled = 0;
  let at = 0;
  // Each one costs a search to the end of the file, so after many of them quotes are no longer trusted.
  let unclosed = 0;
  while (at <= text.length) {
    let cell = '';
    if (text[at] === '"' && unclosed < 100) {
      const end = closing(text, at + 1);
      if (end < 0) unclosed++;
      else {
        cell = text.slice(at + 1, end).replaceAll('""', '"');
        at = end + 1;
      }
    }
    ends.lastIndex = at;
    const stop = ends.exec(text)?.index ?? text.length;
    cell += text.slice(at, stop);
    // Put there by `toCsv`.
    row.push(cell[0] === "'" && FORMULA.test(cell.slice(1)) ? cell.slice(1) : cell);
    at = stop + 1;
    if (text[stop] === separator) continue;
    if (text[stop] === '\r' && text[at] === '\n') at++;
    if (row.some((c) => c.trim())) filled = rows.push(row);
    // Not above the headings.
    else if (rows.length) rows.push(row);
    row = [];
  }
  rows.length = filled;
  return rows;
}
