import { Download, Info, Printer } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { type Measure, measure, REPORTS, type ReportDef } from '@shared/reports';
import { useMe } from '../../api';
import { Button } from '../../ui/controls';
import { cx } from '../../ui/cx';
import { useListState } from '../../ui/listpage/state';
import { Menu, Popover } from '../../ui/overlays';
import { FILTERS } from '../workorders/config';

/** Whether this person may see a figure. */
export function useMaySee(): (m: Measure) => boolean {
  const { permissions } = useMe();
  return (m) => permissions.includes(measure(m).source === 'requests' ? 'request.view' : 'workorder.view') && (measure(m).unit !== 'money' || permissions.includes('cost.view'));
}
/** The built-in reports this person may see. */
export function useReports(): ReportDef[] {
  const may = useMaySee();
  return REPORTS.filter((r) => r.measures.every(may));
}

export const useReportFilters = () => useListState({ key: 'reports', filters: FILTERS, sorts: [], defaultSort: '', views: ['report'] });

/** A page that scrolls as a whole, below its title. */
export function ReportPage({ title, beside, action, filters, children }: { title: string; beside?: ReactNode; action?: ReactNode; filters?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-full flex-col max-md:block max-md:overflow-y-auto print:block print:h-auto">
      <header className="flex flex-col gap-5 p-4 max-md:gap-3 max-md:p-3">
        <div className="flex flex-wrap items-center gap-4">
          <h1 className="text-[32px] leading-10 font-bold wrap-anywhere">{title}</h1>
          {beside}
          <div className="ml-auto flex items-center gap-4 max-md:ml-0 max-md:flex-wrap max-md:gap-2 print:hidden">{action}</div>
        </div>
        {filters && <div className="print:hidden">{filters}</div>}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 max-md:overflow-visible max-md:px-3 print:overflow-visible">{children}</div>
    </div>
  );
}

export function Hint({ title, text }: { title: string; text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover label={`About ${title}`} open={open} onOpenChange={setOpen} trigger={<button type="button" aria-label={`About ${title}`} className="rounded-full print:hidden"><Info size={16} className="text-muted" aria-hidden /></button>}>
      <p className="p-4">{text}</p>
    </Popover>
  );
}

export function Card({ title, hint, action, children, className }: { title: ReactNode; hint?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('flex min-w-0 break-inside-avoid flex-col gap-5 rounded border border-line bg-white p-6 max-md:p-4', className)}>
      <div className="flex min-h-8 items-center gap-2">
        <h2 className="min-w-0 font-semibold wrap-anywhere">{title}</h2>
        {hint}
        <div className="ml-auto flex shrink-0 items-center gap-1 print:hidden">{action}</div>
      </div>
      {children}
    </section>
  );
}

export const Ignored = ({ fields }: { fields: string[] }) =>
  fields.length ? <p className="text-[13px] text-muted">Requests do not have these, so they are not filtered by them: {fields.map((f) => FILTERS.find((d) => d.field === f)?.label ?? f).join(', ')}.</p> : null;

/** What is on the page, as a spreadsheet or on paper. */
export const ExportMenu = ({ onCsv, disabled = false }: { onCsv(): void; disabled?: boolean }) => (
  <Menu label="Export" trigger={<Button variant="outline" disabled={disabled}>Export</Button>} items={[
    { label: 'Spreadsheet (CSV)', icon: <Download size={16} aria-hidden />, onSelect: onCsv },
    // The menu has to be gone before the page is drawn on paper.
    { label: 'Print or Save as PDF', icon: <Printer size={16} aria-hidden />, onSelect: () => setTimeout(() => window.print(), 100) },
  ]} />
);
