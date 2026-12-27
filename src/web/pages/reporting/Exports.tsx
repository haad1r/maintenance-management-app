import { ChevronDown, ChevronUp, FileSpreadsheet, Printer, Upload } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { type ExportRows, type ExportSettings, exportSearch } from '@shared/contracts/export';
import type { Cell } from '@shared/csv';
import { exportDef, type ExportColumn, INCLUDES, type Include, PROCEDURE_FORMATS, type ProcedureFormat } from '@shared/exports';
import { messageOf } from '../../api';
import { useFormat, useMoney } from '../../format';
import { Button, Checkbox, RadioGroup, Select } from '../../ui/controls';
import { cx } from '../../ui/cx';
import { EmptyState, ErrorState, Skeleton } from '../../ui/display';
import { FilterBar } from '../../ui/listpage/FilterBar';
import { Dialog } from '../../ui/overlays';
import { useToast } from '../../ui/toast';
import { BuildReport } from './BuildReport';
import { ReportPage } from './common';
import { fetchRows, useExportSettings, useKinds, useRows } from './exportState';
import { RangePicker } from './RangePicker';
import { ScheduleDialog, Schedules } from './Schedules';
import { download } from './state';

/** One value as it is read on a page rather than in a spreadsheet. */
export function useCellText(): (column: ExportColumn, cell: Cell) => string {
  const money = useMoney();
  const { day, time } = useFormat();
  return (column, cell) => {
    if (cell === null) return '';
    if (typeof cell === 'number') return column.cost ? money(Math.round(cell * 100)) : String(cell);
    const date = /^(\d{4}-\d\d-\d\d)(?: (\d\d:\d\d))?$/.exec(cell);
    return date ? `${day(date[1]!)}${date[2] ? `, ${time(date[2])}` : ''}` : cell;
  };
}

export function RowsTable({ data, label }: { data: ExportRows; label: string }) {
  const text = useCellText();
  return (
    <div className="max-h-[60vh] overflow-auto rounded border border-line print:max-h-none print:overflow-visible print:border-0" role="region" aria-label={label} tabIndex={0}>
      <table className="w-full text-left text-[13px]">
        <thead><tr className="border-b border-line bg-row">{data.columns.map((c) => <th key={c.key} scope="col" className="px-3 py-2 font-medium whitespace-nowrap">{c.label}</th>)}</tr></thead>
        <tbody>{data.rows.map((r, i) => <tr key={i} className="break-inside-avoid border-b border-line last:border-b-0">{r.map((cell, n) => <td key={data.columns[n]!.key} className="max-w-80 min-w-24 px-3 py-2 align-top wrap-anywhere whitespace-pre-line">{text(data.columns[n]!, cell)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

const PREVIEW = 20;
function Preview({ settings, title, onClose }: { settings: ExportSettings; title: string; onClose(): void }) {
  const { data, error, refetch } = useRows(settings, PREVIEW);
  return (
    <Dialog open wide onClose={onClose} title={`Preview: ${title}`} footer={<Button onClick={onClose}>Close</Button>}>
      {!data ? (error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />) : !data.total ? <EmptyState icon={FileSpreadsheet} title="Nothing matches these choices" /> : (
        <>
          <p className="text-muted">{data.total > PREVIEW ? `The first ${PREVIEW} of ${data.total.toLocaleString('en-US')} rows` : `${data.total} ${data.total === 1 ? 'row' : 'rows'}`}</p>
          <RowsTable data={data} label={title} />
        </>
      )}
    </Dialog>
  );
}

function Columns({ offered, chosen, onChange }: { offered: ExportColumn[]; chosen: string[]; onChange(keys: string[]): void }) {
  const [open, setOpen] = useState(false);
  const all = chosen.length === offered.length;
  return (
    <section>
      <h3><button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-2 font-semibold">Columns{!all && <span className="font-normal text-muted">({chosen.length} of {offered.length})</span>}{open ? <ChevronUp size={17} aria-hidden /> : <ChevronDown size={17} aria-hidden />}</button></h3>
      {open && (
        <div className="flex flex-col gap-3 pt-3">
          <Checkbox label="All columns" checked={all ? true : chosen.length ? 'indeterminate' : false} onChange={() => onChange(all ? [] : offered.map((c) => c.key))} />
          <div className="grid grid-cols-3 max-md:grid-cols-1 gap-x-6 gap-y-2.5 border-t border-line pt-3">
            {offered.map((c) => <Checkbox key={c.key} label={c.label} checked={chosen.includes(c.key)} onChange={(on) => onChange(on ? [...chosen, c.key] : chosen.filter((k) => k !== c.key))} />)}
          </div>
        </div>
      )}
    </section>
  );
}

export function Exports() {
  const kinds = useKinds();
  const state = useExportSettings(kinds);
  const { settings, offered } = state;
  const def = exportDef(settings.kind);
  const navigate = useNavigate();
  const toast = useToast();
  const { today } = useFormat();
  const [format, setFormat] = useState<'csv' | 'pdf'>('csv');
  const [open, setOpen] = useState<'preview' | 'schedule' | null>(null);
  const [pending, setPending] = useState(false);
  const chosen = settings.columns ?? offered.map((c) => c.key);

  const run = async () => {
    if (format === 'pdf') return void navigate(`/reporting/exports/print?${exportSearch(settings)}`);
    setPending(true);
    try {
      const { columns, rows } = await fetchRows(settings);
      if (rows.length) download(`${def.title} ${today()}`, [columns.map((c) => c.label), ...rows]);
      else toast('Nothing matches these choices, so there is nothing to export.', 'error');
    } catch (err) {
      toast(messageOf(err), 'error');
    } finally {
      setPending(false);
    }
  };
  const toggle = (part: Include, on: boolean) => {
    const next = on ? [...settings.include, part] : settings.include.filter((x) => x !== part);
    if (next.length) state.setInclude(next);
  };
  return (
    <ReportPage title="Export Data" action={<BuildReport />}>
      <div className="flex max-w-[830px] flex-col gap-5 px-2 max-md:px-0">
        <nav aria-label="What to export" className="flex flex-wrap gap-y-1">
          {kinds.map((k) => (
            <button key={k} type="button" aria-current={k === settings.kind ? 'page' : undefined} onClick={() => state.setKind(k)} className={cx('border-b-2 px-4 py-2 font-medium', k === settings.kind ? 'border-primary text-primary' : 'border-line text-muted hover:text-ink')}>{exportDef(k).label}</button>
          ))}
        </nav>
        <section aria-label={`Export ${def.title}`} className="flex flex-col gap-7 rounded border border-line bg-white p-6 max-md:p-4">
          <header className="flex flex-col gap-4 border-b border-line pb-5">
            <h2 className="text-xl font-semibold">Export {def.title}</h2>
            <FilterBar key={settings.kind} defs={state.defs} state={state.filters} savedPage={state.savedPage} />
          </header>
          {def.dated && <div className="flex flex-col items-start gap-2"><h3 className="font-semibold">Date Range</h3><RangePicker value={settings.range} onChange={state.setRange} /></div>}
          <div className="flex flex-col gap-2">
            <h3 className="font-semibold">Export Format</h3>
            <RadioGroup label="Export Format" value={format} onChange={(v) => setFormat(v as typeof format)} options={[{ value: 'csv', label: 'CSV (Excel)', icon: <FileSpreadsheet size={15} aria-hidden /> }, { value: 'pdf', label: 'Print or PDF', icon: <Printer size={15} aria-hidden /> }]} />
          </div>
          {settings.kind === 'workorders' && (
            <>
              <fieldset className="flex flex-col items-start gap-3">
                <legend className="pb-2 font-semibold">{def.dated}</legend>
                {(Object.keys(INCLUDES) as Include[]).map((k) => <Checkbox key={k} label={INCLUDES[k]} checked={settings.include.includes(k)} disabled={settings.include.length === 1 && settings.include[0] === k} onChange={(on) => toggle(k, on)} />)}
              </fieldset>
              <div className="max-w-96"><Select label="Procedure Format" value={settings.procedure} onChange={state.setProcedure} options={(Object.keys(PROCEDURE_FORMATS) as ProcedureFormat[]).map((value) => ({ value, label: PROCEDURE_FORMATS[value] }))} /></div>
            </>
          )}
          <Columns key={`columns ${settings.kind}`} offered={offered} chosen={chosen} onChange={state.setColumns} />
          <footer className="flex items-center justify-end gap-3 max-md:flex-wrap border-t border-line pt-5">
            {!chosen.length && <p role="alert" className="mr-auto text-danger">Choose at least one column.</p>}
            <Button variant="text" disabled={!chosen.length} onClick={() => setOpen('preview')}>Preview</Button>
            <Button variant="text" disabled={!chosen.length} onClick={() => setOpen('schedule')}>Schedule</Button>
            <Button icon={<Upload size={17} aria-hidden />} disabled={!chosen.length} pending={pending} onClick={() => void run()}>Export</Button>
          </footer>
        </section>
        <Schedules />
      </div>
      {open === 'preview' && <Preview settings={settings} title={def.title} onClose={() => setOpen(null)} />}
      {open === 'schedule' && <ScheduleDialog settings={settings} onClose={() => setOpen(null)} />}
    </ReportPage>
  );
}
