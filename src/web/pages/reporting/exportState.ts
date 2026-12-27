import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { type ExportRows, type ExportSettings, exportSearch } from '@shared/contracts/export';
import { columnsFor, EXPORT_KINDS, exportDef, type ExportKind, INCLUDES, type Include, MOST_ROWS, PROCEDURE_FORMATS, type ProcedureFormat } from '@shared/exports';
import { type Range, rangeText } from '@shared/reports';
import { api, useCan, useMe } from '../../api';
import { type FilterDef, useListParams, useListState } from '../../ui/listpage/state';
import { assetList } from '../assets';
import { customerList } from '../customers';
import { locationList } from '../locations';
import { meterList } from '../meters';
import { partList } from '../parts';
import { FILTERS as REQUEST_FILTERS } from '../requests';
import { vendorList } from '../vendors';
import { FILTERS as ORDER_FILTERS } from '../workorders/config';
import { readRange } from './state';

/** Lists about the same records have the same filters, and share the saved ones. */
const FILTERS_OF: Record<ExportKind, { defs: FilterDef[]; savedPage?: string | undefined }> = {
  workorders: { defs: ORDER_FILTERS, savedPage: 'workorders' },
  time_costs: { defs: ORDER_FILTERS, savedPage: 'workorders' },
  labour: { defs: ORDER_FILTERS, savedPage: 'workorders' },
  assets: { defs: assetList.filters, savedPage: assetList.savedPage },
  asset_status: { defs: assetList.filters, savedPage: assetList.savedPage },
  locations: { defs: locationList.filters, savedPage: locationList.savedPage },
  parts: { defs: partList.filters, savedPage: partList.savedPage },
  part_moves: { defs: partList.filters, savedPage: partList.savedPage },
  meters: { defs: meterList.filters, savedPage: meterList.savedPage },
  meter_readings: { defs: meterList.filters, savedPage: meterList.savedPage },
  vendors: { defs: vendorList.filters, savedPage: vendorList.savedPage },
  customers: { defs: customerList.filters, savedPage: customerList.savedPage },
  requests: { defs: REQUEST_FILTERS, savedPage: 'requests' },
};

export function useKinds(): ExportKind[] {
  const { permissions } = useMe();
  return EXPORT_KINDS.filter((k) => permissions.includes(exportDef(k).needs));
}

const among = <T extends string>(all: Record<T, unknown>, text: string | null): T[] => (text ?? '').split(',').filter((k): k is T => Object.hasOwn(all, k));

/** What to export lives in the address, so that the link in an email opens the same. */
export function useExportSettings(kinds: ExportKind[]) {
  const [params, change] = useListParams();
  const seesCosts = useCan('cost.view');
  const wanted = params.get('kind') as ExportKind;
  const kind = kinds.includes(wanted) ? wanted : kinds[0]!;
  const { defs, savedPage } = FILTERS_OF[kind];
  const filters = useListState({ key: 'exports', filters: defs, sorts: [], defaultSort: '', views: ['report'] });
  const range: Range = readRange(params.get('range')) ?? { preset: 'this_month' };
  const given = among(INCLUDES, params.get('include'));
  const include = given.length ? given : (Object.keys(INCLUDES) as Include[]);
  const procedure: ProcedureFormat = among(PROCEDURE_FORMATS, params.get('procedure'))[0] ?? 'summary';
  const offered = columnsFor(kind, procedure, seesCosts);
  const columnText = params.get('columns');
  const columns = columnText === null ? null : offered.map((c) => c.key).filter((key) => columnText.split(',').includes(key));
  const settings: ExportSettings = { kind, range, include, procedure, columns, filter: filters.filters };
  const set = (key: string, value: string | null) => change((p) => (value === null ? p.delete(key) : p.set(key, value)));
  return {
    settings,
    offered,
    defs,
    savedPage,
    filters,
    setKind: (next: ExportKind) =>
      change((p) => {
        for (const key of ['filter', 'columns', 'include', 'procedure']) p.delete(key);
        p.set('kind', next);
      }),
    setRange: (r: Range) => set('range', rangeText(r)),
    setInclude: (list: Include[]) => set('include', list.length < 3 ? list.join() : null),
    setProcedure: (p: ProcedureFormat) => set('procedure', p === 'summary' ? null : p),
    setColumns: (keys: string[]) => set('columns', keys.length === offered.length ? null : offered.map((c) => c.key).filter((k) => keys.includes(k)).join()),
  };
}

const rowsUrl = (settings: ExportSettings, limit = MOST_ROWS) => `/exports/rows?${new URLSearchParams({ settings: JSON.stringify(settings), limit: String(limit) })}`;
export const fetchRows = (settings: ExportSettings) => api<ExportRows>(rowsUrl(settings));
export const useRows = (settings: ExportSettings, limit?: number) =>
  useQuery({ queryKey: ['reports', 'export', exportSearch(settings), limit], queryFn: () => api<ExportRows>(rowsUrl(settings, limit)), placeholderData: keepPreviousData });
