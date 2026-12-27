import { useRef } from 'react';
import { useNavigate } from 'react-router';
import { createPart, type Part } from '@shared/contracts/part';
import { amountToCents, centsToAmount } from '@shared/money';
import { api, useCan } from '../../api';
import { Input, TextArea } from '../../ui/controls';
import { useSaved } from '../../ui/detail/record';
import { CodeField, TypesInput } from '../../ui/form/fields';
import { numberOrNull } from '../../ui/form/numbers';
import { RecordForm } from '../../ui/form/RecordForm';
import { TitleInput } from '../../ui/form/TitleInput';
import { useRecordForm } from '../../ui/form/useRecordForm';
import { useKeepList } from '../../ui/listpage/state';
import { FilePicker } from '../../ui/pickers/FilePicker';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { assetSource, idsOf, refItem, teamItem, teamSource, vendorSource } from '../../ui/pickers/sources';
import { partKind } from './common';
import { StockFields, stockInput, stockRows } from './StockFields';

const valuesOf = (p?: Part) => ({
  name: p?.name ?? '',
  pictures: p?.pictures ?? [],
  description: p?.description ?? '',
  code: p?.code ?? '',
  types: p?.types ?? [],
  stock: stockRows(p?.stock ?? []),
  unitCost: centsToAmount(p?.unitCostCents ?? null),
  leadTime: p?.leadTimeDays?.toString() ?? '',
  assets: p?.assets.map(refItem) ?? [],
  teams: p?.teams.map(teamItem) ?? [],
  vendors: p?.vendors.map(refItem) ?? [],
  files: p?.files ?? [],
});

export function PartForm({ record }: { record?: Part }) {
  const navigate = useNavigate();
  const keep = useKeepList();
  const canSeeCosts = useCan('cost.view');
  // A delivery can add a place while this form is open, so places are only sent when someone changed them here.
  const opened = useRef(JSON.stringify(stockRows(record?.stock ?? [])));
  const form = useRecordForm({
    start: valuesOf(record),
    version: record?.version,
    labels: { name: 'Name', pictures: 'Pictures', description: 'Description', code: 'QR Code/Barcode', types: 'Part Types', stock: 'Stock by Location', unitCost: 'Unit Cost', leadTime: 'Lead Time', assets: 'Assets', teams: 'Teams in Charge', vendors: 'Vendors', files: 'Files' },
    inputs: { unitCost: ['unitCostCents'], leadTime: ['leadTimeDays'], assets: ['assetIds'], teams: ['teamIds'], vendors: ['vendorIds'] },
    toInput: ({ stock, unitCost, leadTime, assets, teams, vendors, pictures, files, ...rest }) => ({
      ...rest,
      ...(record && JSON.stringify(stock) === opened.current ? {} : { stock: stockInput(stock) }),
      ...(canSeeCosts ? { unitCostCents: amountToCents(unitCost) } : {}),
      leadTimeDays: numberOrNull(leadTime),
      assetIds: idsOf(assets),
      teamIds: idsOf(teams),
      vendorIds: idsOf(vendors),
      pictures: idsOf(pictures),
      files: idsOf(files),
    }),
    schema: createPart,
    save: (body) => api<Part>(record ? `/parts/${record.id}` : '/parts', { method: record ? 'PATCH' : 'POST', body }),
    latest: async () => {
      const p = await api<Part>(`/parts/${record!.id}`);
      opened.current = JSON.stringify(stockRows(p.stock));
      return { values: valuesOf(p), version: p.version };
    },
    onSaved: useSaved(partKind, !record),
  });
  const { values: v, set, errors: e } = form;
  return (
    <RecordForm form={form} title={record ? 'Edit Part' : 'New Part'} action={record ? 'Update' : 'Create'} back={!!record} onCancel={() => void navigate(keep(record ? `/parts/${record.id}` : '/parts'))}>
      <TitleInput label="Name" placeholder="Enter Part Name" autoFocus={!record} value={v.name} onChange={(x) => set('name', x)} error={e.name} />
      <FilePicker label="Pictures" hideLabel kind="pictures" value={v.pictures} onChange={(x) => set('pictures', x)} error={e.pictures} />
      <TextArea label="Description" placeholder="Add a description" value={v.description} onChange={(x) => set('description', x)} error={e.description} />
      <CodeField value={v.code} onChange={(x) => set('code', x)} error={e.code} />
      <TypesInput label="Part Types" kind="part_types" value={v.types} onChange={(x) => set('types', x)} error={e.types} />
      <StockFields rows={v.stock} onChange={(x) => set('stock', x)} errors={e} />
      {canSeeCosts && <Input label="Unit Cost" inputMode="decimal" placeholder="0.00" value={v.unitCost} onChange={(x) => set('unitCost', x)} error={e.unitCostCents} />}
      <Input label="Lead Time (Days)" inputMode="numeric" value={v.leadTime} onChange={(x) => set('leadTime', x)} error={e.leadTimeDays} />
      <RecordPicker label="Assets" source={assetSource} multiple value={v.assets} onChange={(x) => set('assets', x)} error={e.assetIds} />
      <RecordPicker label="Teams in Charge" source={teamSource} multiple value={v.teams} onChange={(x) => set('teams', x)} error={e.teamIds} />
      <RecordPicker label="Vendors" source={vendorSource} multiple value={v.vendors} onChange={(x) => set('vendors', x)} error={e.vendorIds} />
      <FilePicker label="Files" kind="files" value={v.files} onChange={(x) => set('files', x)} error={e.files} />
    </RecordForm>
  );
}
