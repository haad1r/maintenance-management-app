import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { type Asset, type AssetStatus, type AssetStatusEvent, type CRITICALITIES, setAssetStatus } from '@shared/contracts/asset';
import { api, messageOf, refresh, useCan } from '../../api';
import { useFormat } from '../../format';
import { Button, RadioGroup, Select, TextArea } from '../../ui/controls';
import { type Kind, recordQuery } from '../../ui/detail/record';
import { Badge, ErrorState, Person, Skeleton } from '../../ui/display';
import { SuggestInput } from '../../ui/form/fields';
import { LoadMore } from '../../ui/LoadMore';
import { Dialog } from '../../ui/overlays';
import { useToast } from '../../ui/toast';
import { usePages } from '../../ui/usePages';

export const ASSET_STATUS: Record<AssetStatus['status'], string> = { online: 'Online', offline: 'Offline', do_not_track: 'Do Not Track' };
export const CRITICALITY: Record<(typeof CRITICALITIES)[number], string> = { critical: 'Critical', important: 'Important', normal: 'Normal' };
export const DOWNTIME: Record<'planned' | 'unplanned', string> = { planned: 'Planned', unplanned: 'Unplanned' };
const colourOf = (s: Pick<AssetStatus, 'status' | 'downtimeType'>) =>
  s.status === 'online' ? 'var(--color-ok)' : s.status === 'do_not_track' ? 'var(--color-faint)' : s.downtimeType === 'unplanned' ? 'var(--color-danger)' : 'var(--color-accent)';

const Dot = ({ status }: { status: Pick<AssetStatus, 'status' | 'downtimeType'> }) => <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: colourOf(status) }} />;
export const AssetStatusBadge = ({ status }: { status: AssetStatus }) => <Badge icon={<Dot status={status} />}>{ASSET_STATUS[status.status]}</Badge>;

const useStatusEvents = (id: string, limit: number) => usePages<AssetStatusEvent>(['assets', 'status', id, limit], `/assets/${id}/status`, {}, limit);

function OfflineDialog({ onSave, onClose }: { onSave(body: object): Promise<void>; onClose(): void }) {
  const [values, setValues] = useState({ status: 'offline', downtimeType: '' as '' | 'planned' | 'unplanned', reason: '', note: '' });
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const save = async () => {
    const checked = setAssetStatus.safeParse({ ...values, downtimeType: values.downtimeType || null });
    if (!checked.success) return setError(checked.error.issues[0]!.message);
    setPending(true);
    try {
      await onSave(checked.data);
      onClose();
    } catch (err) {
      setError(messageOf(err));
      setPending(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title="Set to Offline" footer={
      <>
        <Button variant="text" onClick={onClose}>Cancel</Button>
        <Button pending={pending} onClick={() => void save()}>Update Status</Button>
      </>
    }>
      <div className="flex flex-col gap-2">
        <span className="font-semibold">Downtime Type <span className="font-normal text-muted">(Required)</span></span>
        <RadioGroup<'' | 'planned' | 'unplanned'> label="Downtime Type" value={values.downtimeType} onChange={(downtimeType) => (setError(''), setValues((v) => ({ ...v, downtimeType })))} options={[{ value: 'planned', label: 'Planned' }, { value: 'unplanned', label: 'Unplanned' }]} />
      </div>
      <SuggestInput kind="downtime_reasons" label="Reason" value={values.reason} onChange={(reason) => setValues((v) => ({ ...v, reason }))} />
      <TextArea label="Note" value={values.note} maxLength={2000} onChange={(note) => setValues((v) => ({ ...v, note }))} />
      {error && <p role="alert" className="text-danger">{error}</p>}
    </Dialog>
  );
}

/** Shows an asset's status and, for those who may, changes it. */
export function StatusControl({ asset, kind }: { asset: Asset; kind: Kind }) {
  const client = useQueryClient();
  const toast = useToast();
  const { dateTime } = useFormat();
  const canChange = useCan('asset.change_status');
  const [asking, setAsking] = useState(false);
  const latest = useStatusEvents(asset.id, 1).items[0];
  const save = async (body: object) => {
    const saved = await api<Asset>(`/assets/${asset.id}/status`, { method: 'POST', body });
    client.setQueryData(recordQuery(kind, asset.id).queryKey, saved);
    refresh(client, 'asset');
    toast('Status updated');
  };
  return (
    <div className="flex flex-col items-start gap-3">
      {canChange ? (
        <div className="w-48">
          <Select hideLabel label="Status" value={asset.status.status}
            options={(['online', 'offline', 'do_not_track'] as const).map((s) => ({ value: s, label: ASSET_STATUS[s], icon: <Dot status={{ status: s, downtimeType: asset.status.downtimeType }} /> }))}
            onChange={(s) => void (s === 'offline' ? setAsking(true) : save({ status: s }).catch((err: unknown) => toast(messageOf(err), 'error')))} />
        </div>
      ) : <AssetStatusBadge status={asset.status} />}
      {asset.status.status === 'offline' && <p>{[asset.status.downtimeType && DOWNTIME[asset.status.downtimeType], asset.status.reason].filter(Boolean).join(': ')}</p>}
      {latest && <p className="flex flex-wrap items-center gap-1 text-[13px] text-muted">Last updated: {latest.by && <span className="inline-flex text-ink"><Person person={latest.by} size={16} />,</span>} {dateTime(latest.at)}</p>}
      {asking && <OfflineDialog onSave={save} onClose={() => setAsking(false)} />}
    </div>
  );
}

export function StatusHistory({ assetId }: { assetId: string }) {
  const { dateTime } = useFormat();
  const list = useStatusEvents(assetId, 25);
  if (list.error) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  if (!list.data) return <Skeleton />;
  if (!list.items.length) return <p className="px-2 py-6 text-muted">The status has not changed yet.</p>;
  return (
    <>
      <ul>
        {list.items.map((e) => (
          <li key={e.id} className="flex flex-col gap-1 border-b border-line px-2 py-4">
            <span className="flex items-center justify-between gap-4 max-md:flex-wrap max-md:gap-y-1">
              <span className="flex items-center gap-2"><AssetStatusBadge status={e} />{e.downtimeType && <span>{DOWNTIME[e.downtimeType]}</span>}{e.reason && <span className="text-muted">{e.reason}</span>}</span>
              <span className="text-[13px] text-muted">{dateTime(e.at)}</span>
            </span>
            {e.note && <p className="whitespace-pre-line wrap-anywhere">{e.note}</p>}
            {e.by && <span className="text-[13px] text-muted"><Person person={e.by} size={16} /></span>}
          </li>
        ))}
      </ul>
      <LoadMore list={list} />
    </>
  );
}
