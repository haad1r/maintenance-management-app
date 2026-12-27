import { ChevronLeft, Printer } from 'lucide-react';
import { useNavigate } from 'react-router';
import { exportSearch } from '@shared/contracts/export';
import { exportDef } from '@shared/exports';
import { useMe } from '../../api';
import { useFormat } from '../../format';
import { Logo } from '../../shell/Logo';
import { Button } from '../../ui/controls';
import { ErrorState, Skeleton } from '../../ui/display';
import { RowsTable, useCellText } from './Exports';
import { useExportSettings, useKinds, useRows } from './exportState';

/** More than this does not fit beside each other on paper. */
const SIDE_BY_SIDE = 9;

/** An export for paper, without the rest of the app around it. */
export function ExportPrint() {
  const { settings } = useExportSettings(useKinds());
  const { title } = exportDef(settings.kind);
  const { data, error, refetch } = useRows(settings);
  const navigate = useNavigate();
  const { organization } = useMe();
  const { day, today } = useFormat();
  const text = useCellText();
  return (
    <main className="mx-auto flex max-w-[1100px] flex-col gap-6 p-8 max-md:p-4 print:max-w-none print:p-0">
      <div className="flex justify-between print:hidden">
        <Button variant="text" icon={<ChevronLeft size={17} aria-hidden />} onClick={() => void navigate(`/reporting/exports?${exportSearch(settings)}`)}>Back</Button>
        <Button icon={<Printer size={17} aria-hidden />} disabled={!data} onClick={() => window.print()}>Print or Save as PDF</Button>
      </div>
      <header className="flex items-center gap-4 max-md:flex-wrap">
        <Logo name={organization.name} src={organization.logoUrl} size={56} />
        <div className="min-w-0 flex-1"><p className="font-semibold">{organization.name}</p><h1 className="text-2xl font-bold">{title}</h1></div>
        <p className="text-right text-muted">{data?.from && <>{day(data.from)} - {day(data.to)}<br /></>}Printed {day(today())}</p>
      </header>
      {!data ? (error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />) : !data.rows.length ? <p>Nothing matches these choices.</p> : data.columns.length <= SIDE_BY_SIDE ? <RowsTable data={data} label={title} /> : (
        <ul className="flex flex-col">
          {data.rows.map((r, i) => (
            <li key={i} className="break-inside-avoid border-t border-line py-4">
              <dl className="grid grid-cols-3 max-md:grid-cols-1 gap-x-6 gap-y-2 text-[13px]">
                {data.columns.map((c, n) => r[n] !== null && r[n] !== '' && (
                  <div key={c.key} className="min-w-0"><dt className="text-muted">{c.label}</dt><dd className="wrap-anywhere whitespace-pre-line">{text(c, r[n]!)}</dd></div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
