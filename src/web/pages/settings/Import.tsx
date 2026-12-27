import { useQueryClient } from '@tanstack/react-query';
import { CircleCheck, FileUp, TriangleAlert } from 'lucide-react';
import { useRef, useState } from 'react';
import { parseCsv } from '@shared/csv';
import { IMPORT_KINDS, type ImportKind, type ImportResult, IMPORTS, matchColumns, MOST_ROWS } from '@shared/imports';
import { api, messageOf } from '../../api';
import { Button, RadioGroup, Select } from '../../ui/controls';

const MOST_BYTES = 25 * 1024 * 1024;
const DATES = ['startDate', 'dueDate', 'createdAt', 'completedAt'];
const SAMPLES = 3;

/** Spreadsheets save in several ways. What is not proper UTF-8 is read as Western Windows text. */
export function decode(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data);
  const [a, b] = bytes;
  if (a === 0xff && b === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (a === 0xfe && b === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

interface Loaded {
  name: string;
  headings: string[];
  /** With the empty ones, so that the server counts lines as a spreadsheet does. */
  rows: string[][];
  filled: number;
}

async function read(file: File): Promise<Loaded> {
  if (file.size > MOST_BYTES) throw new Error('This file is larger than 25 MB. Split it into smaller files and import them one by one.');
  if (/\.(xlsx?|ods|numbers)$/i.test(file.name)) throw new Error('This is a spreadsheet file. Open it and save it as CSV first.');
  const [headings, ...rows] = parseCsv(decode(await file.arrayBuffer()));
  if (!headings || !rows.length) throw new Error('This file has no rows below its headings.');
  if (rows.length > MOST_ROWS) throw new Error(`This file has ${rows.length.toLocaleString('en-US')} rows. Import up to ${MOST_ROWS.toLocaleString('en-US')} at a time.`);
  return { name: file.name, headings, rows, filled: rows.filter((r) => r.some((c) => c.trim())).length };
}

function Result({ result, saved }: { result: ImportResult; saved: boolean }) {
  const { created, updated, unchanged, notes, problems, warnings } = result;
  const good = !problems;
  const counted = [`${created} new`, `${updated} updated`, `${unchanged} unchanged`].join(', ');
  return (
    <section aria-label="Result" className="flex flex-col gap-3">
      <p role="status" className="flex items-center gap-2 font-semibold">
        {good ? <CircleCheck size={20} className="text-c-green" aria-hidden /> : <TriangleAlert size={20} className="text-danger" aria-hidden />}
        {saved && good ? `Imported: ${counted}.` : good ? `Ready to import: ${counted}.` : `${problems} ${problems === 1 ? 'problem' : 'problems'} to solve first. Nothing has been imported.`}
        {warnings > 0 && <span className="font-normal text-muted">{warnings} {warnings === 1 ? 'warning' : 'warnings'}.</span>}
      </p>
      {notes.length > 0 && (
        <div className="max-h-80 overflow-y-auto max-md:overflow-x-auto rounded border border-line" tabIndex={0} role="region" aria-label="Notes">
          <table aria-label="Notes" className="w-full text-left max-md:min-w-[480px]">
            <thead><tr className="text-muted *:border-b *:border-line *:px-4 *:py-2 *:font-medium"><th scope="col" className="w-24">Line</th><th scope="col" className="w-32">Kind</th><th scope="col">What</th></tr></thead>
            <tbody>{notes.map((n, i) => <tr key={i} className="*:border-b *:border-line *:px-4 *:py-2"><td className="tabular-nums">{n.line}</td><td className={n.kind === 'problem' ? 'font-medium text-danger' : 'text-muted'}>{n.kind === 'problem' ? 'Problem' : 'Warning'}</td><td className="wrap-anywhere">{n.text}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      {problems + warnings > notes.length && <p className="text-muted">Showing the first {notes.length}.</p>}
    </section>
  );
}

/** Brings lists over from another system, one file at a time. */
export function Import() {
  const client = useQueryClient();
  const picker = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<ImportKind>('users');
  const [file, setFile] = useState<Loaded | null>(null);
  const [columns, setColumns] = useState<Record<string, number>>({});
  const [order, setOrder] = useState<'month' | 'day'>('month');
  const [error, setError] = useState('');
  const [pending, setPending] = useState<'check' | 'import' | null>(null);
  const [result, setResult] = useState<{ value: ImportResult; saved: boolean } | null>(null);
  const { fields } = IMPORTS[kind];

  /** What was checked no longer holds. */
  const changed = () => {
    setResult(null);
    setError('');
  };
  const choose = async (chosen: File | undefined) => {
    if (!chosen) return;
    changed();
    try {
      const loaded = await read(chosen);
      setFile(loaded);
      setColumns(matchColumns(kind, loaded.headings));
    } catch (err) {
      setFile(null);
      setError(err instanceof Error ? err.message : 'This file could not be read.');
    }
  };
  const setKindTo = (next: ImportKind) => {
    changed();
    setKind(next);
    if (file) setColumns(matchColumns(next, file.headings));
  };
  const setColumn = (key: string, to: string) => {
    changed();
    const { [key]: _, ...rest } = columns;
    setColumns(to === 'none' ? rest : { ...rest, [key]: Number(to) });
  };
  const send = async (what: 'check' | 'import') => {
    setPending(what);
    setError('');
    try {
      const value = await api<ImportResult>(what === 'check' ? '/imports/check' : '/imports', { method: 'POST', body: { kind, rows: file!.rows, columns, dayFirst: order === 'day' } });
      const saved = what === 'import' && !value.problems;
      setResult({ value, saved });
      // Anything on any page may now be out of date.
      if (saved) void client.invalidateQueries();
    } catch (err) {
      setError(messageOf(err));
    }
    setPending(null);
  };
  const missing = fields.filter((f) => f.required && !(f.key in columns)).map((f) => f.label);
  const ready = result && !result.saved && !result.value.problems;
  const samplesOf = (at: number) => file!.rows.slice(0, 200).map((r) => r[at] ?? '').filter((s) => s.trim()).slice(0, SAMPLES);
  return (
    <div className="flex h-full flex-col gap-6 overflow-y-auto p-4 pb-12">
      <div className="flex flex-col gap-2">
        <h1 className="text-[32px] leading-10 font-bold">Import</h1>
        <p className="max-w-3xl text-muted">Bring lists over from another system as CSV files. Import them in the order shown, because later lists name what is in earlier ones. Importing a file again updates what it made before.</p>
      </div>
      <div className="flex max-w-3xl items-end gap-4 max-md:flex-wrap">
        <div className="w-64 max-md:w-full"><Select<ImportKind> label="List" value={kind} disabled={pending !== null} onChange={setKindTo} options={IMPORT_KINDS.map((value, n) => ({ value, label: `${n + 1}. ${IMPORTS[value].label}` }))} /></div>
        <input ref={picker} type="file" accept=".csv,.tsv,.txt,text/csv" aria-label="CSV file" className="sr-only" tabIndex={-1} onChange={(e) => {
          void choose(e.target.files?.[0]);
          // So that the same file can be chosen again after it was changed.
          e.target.value = '';
        }} />
        <Button variant="outline" disabled={pending !== null} icon={<FileUp size={17} aria-hidden />} onClick={() => picker.current!.click()}>{file ? 'Choose Another File' : 'Choose File'}</Button>
        {file && <p className="min-w-0 pb-2.5 wrap-anywhere text-muted">{file.name}, {file.filled.toLocaleString('en-US')} {file.filled === 1 ? 'row' : 'rows'}</p>}
      </div>
      {kind === 'users' && <p className="max-w-3xl text-muted">People are added without being sent an email. They can sign in once they set a password.</p>}
      {error && <p role="alert" className="text-danger">{error}</p>}
      {file && (
        <>
          <div className="max-w-5xl rounded border border-line max-md:shrink-0 max-md:overflow-x-auto">
            <table aria-label="Columns" className="w-full max-md:min-w-[720px] table-fixed border-separate border-spacing-0 text-left [&_tbody_tr:last-child_td]:border-b-0">
              <thead><tr className="text-muted *:border-b *:border-line *:px-4 *:py-3 *:font-medium"><th scope="col" className="w-56">Here</th><th scope="col" className="w-72">Column in the file</th><th scope="col">For example</th></tr></thead>
              <tbody>
                {fields.map((f) => (
                  <tr key={f.key} className="*:border-b *:border-line *:px-4 *:py-2">
                    <td>{f.label}{f.required && <span className="text-muted"> (Required)</span>}</td>
                    <td><Select label={f.label} hideLabel disabled={pending !== null} value={f.key in columns ? String(columns[f.key]) : 'none'} onChange={(x) => setColumn(f.key, x)} options={[{ value: 'none', label: 'Leave out' }, ...file.headings.map((h, i) => ({ value: String(i), label: h.trim() || `Column ${i + 1}` }))]} /></td>
                    <td className="truncate text-muted">{f.key in columns && samplesOf(columns[f.key]!).join(' · ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {DATES.some((d) => d in columns) && (
            <div className="flex flex-col gap-1.5">
              <span className="font-semibold">Dates such as 04/05/2026 are</span>
              <RadioGroup label="Order of dates" value={order} disabled={pending !== null} onChange={(x) => {
                changed();
                setOrder(x);
              }} options={[{ value: 'month', label: 'April 5 (month first)' }, { value: 'day', label: 'May 4 (day first)' }]} />
            </div>
          )}
          {missing.length > 0 && <p className="text-muted">Choose a column for {missing.join(' and ')} to go on.</p>}
          {result && <Result result={result.value} saved={result.saved} />}
          <div className="flex gap-3">
            <Button variant={ready ? 'outline' : 'primary'} disabled={missing.length > 0 || pending === 'import'} pending={pending === 'check'} onClick={() => void send('check')}>Check File</Button>
            {ready && <Button pending={pending === 'import'} disabled={pending === 'check'} onClick={() => void send('import')}>Import</Button>}
          </div>
        </>
      )}
    </div>
  );
}
