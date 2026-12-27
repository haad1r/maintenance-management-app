import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useMemo, useRef, useState } from 'react';
import type { FileRef } from '@shared/contracts/common';
import { DATE_FORMATS, updateOrg } from '@shared/contracts/org';
import { api, ApiError, type Me, messageOf, refresh } from '../../api';
import { Button, Input, Select } from '../../ui/controls';
import { ErrorState, Skeleton } from '../../ui/display';
import { DiscardDialog, SaveNotices } from '../../ui/form/RecordForm';
import { useRecordForm } from '../../ui/form/useRecordForm';
import { Dialog } from '../../ui/overlays';
import { FilePicker, UploadContext } from '../../ui/pickers/FilePicker';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { choices } from '../../ui/pickers/sources';
import { useToast } from '../../ui/toast';
import { Logo } from '../../shell/Logo';

type Org = Me['organization'];
type Visibility = Org['defaultVisibility'];

const fromOrg = (org: Org) => ({
  name: org.name,
  address: org.address,
  /** Null until a different logo is chosen or the present one is removed. */
  logo: null as FileRef[] | null,
});

function EditOrg({ org, onClose }: { org: Org; onClose(): void }) {
  const client = useQueryClient();
  const toast = useToast();
  /** The version after the name and address were saved, in case the logo then was not. */
  const saved = useRef(0);
  const form = useRecordForm({
    start: fromOrg(org),
    version: org.version,
    labels: { name: 'Organization name', address: 'Address' },
    toInput: ({ name, address }) => ({ name, address }),
    schema: updateOrg.omit({ version: true }),
    save: async (body) => {
      const version = Math.max((body as { version: number }).version, saved.current);
      saved.current = (await api<Org>('/org', { method: 'PATCH', body: { ...body, version } })).version;
      if (form.values.logo) await api('/org/logo', { method: 'PUT', body: { fileId: form.values.logo[0]?.id ?? null } });
    },
    latest: async () => {
      const now = await api<Org>('/org');
      return { values: fromOrg(now), version: now.version };
    },
    onSaved: () => {
      refresh(client, 'organization');
      toast('Settings saved');
      onClose();
    },
  });
  const { values, set, errors } = form;
  const shown: FileRef[] = values.logo ?? (org.logoUrl ? [{ id: 'current', name: 'Current logo', type: 'image/*', size: 0, url: org.logoUrl, thumbnailUrl: org.logoUrl }] : []);
  return (
    <Dialog open onClose={onClose} title="Edit Profile" footer={
      <>
        <Button variant="text" onClick={onClose}>Cancel</Button>
        <Button pending={form.pending} disabled={form.uploading} onClick={() => void form.submit()}>Save</Button>
      </>
    }>
      <div className="flex flex-col gap-4">
        <SaveNotices form={form} />
        <Input label="Organization name" value={values.name} onChange={(v) => set('name', v)} error={errors.name} />
        <Input label="Address" value={values.address} onChange={(v) => set('address', v)} error={errors.address} />
        <UploadContext value={form.trackUpload}>
          <FilePicker label="Logo" kind="pictures" value={shown} error={errors.fileId} onChange={(x) => set('logo', (old) => (typeof x === 'function' ? x(old ?? shown) : x).slice(-1))} />
        </UploadContext>
      </div>
      <DiscardDialog form={form} />
    </Dialog>
  );
}

const offsetOf = (timeZone: string) =>
  (new Intl.DateTimeFormat('en', { timeZone, timeZoneName: 'longOffset' }).formatToParts().find((p) => p.type === 'timeZoneName')?.value ?? '').replace('GMT', '') || '+00:00';

const Line = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="grid items-center gap-x-3 gap-y-1 max-md:pb-2 md:grid-cols-[280px_minmax(0,583px)]"><span aria-hidden>{label}</span>{children}</div>
);

export function General() {
  const client = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const { data: org, error, refetch } = useQuery({ queryKey: ['org'], queryFn: () => api<Org>('/org') });
  const people = useQuery({ queryKey: ['people', 'count'], queryFn: () => api<{ total: number }>(`/people?limit=1&filter=${encodeURIComponent(JSON.stringify([{ field: 'status', op: 'in', values: ['active'] }]))}`) });
  const currencies = useMemo(() => {
    const names = new Intl.DisplayNames('en', { type: 'currency' });
    return choices(Intl.supportedValuesOf('currency').map((c) => ({ value: c, label: `${c} (${names.of(c)})` })));
  }, []);
  const zones = useMemo(() => choices(Intl.supportedValuesOf('timeZone').map((z) => ({ value: z, label: `${z} : ${offsetOf(z)}` }))), []);
  if (!org) return error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />;

  const save = async (change: Partial<Org>) => {
    try {
      client.setQueryData(['org'], await api<Org>('/org', { method: 'PATCH', body: { version: org.version, ...change } }));
      toast('Settings saved');
    } catch (err) {
      const [reason] = err instanceof ApiError ? Object.values(err.fields) : [];
      toast(reason ?? messageOf(err), 'error');
    }
    refresh(client, 'organization');
  };
  const currency = `${org.currency} (${new Intl.DisplayNames('en', { type: 'currency' }).of(org.currency)})`;
  const card = 'rounded border border-line bg-white p-6';
  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-4">
      <h1 className="pb-6 text-[32px] leading-10 font-bold">General</h1>
      <section aria-label="Organization" className={`${card} flex items-start gap-8 max-md:flex-col max-md:gap-4`}>
        <Logo name={org.name} src={org.logoUrl} size={96} />
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-semibold wrap-anywhere">{org.name}</h2>
          {org.address && <p className="wrap-anywhere">{org.address}</p>}
          {people.data && <p>{people.data.total} {people.data.total === 1 ? 'Member' : 'Members'}</p>}
        </div>
        <Button variant="text" onClick={() => setEditing(true)}>Edit Profile</Button>
      </section>
      <section aria-label="Preferences" className={`${card} flex flex-col gap-2`}>
        <h2 className="pb-2 text-xl font-semibold">Preferences</h2>
        <Line label="Currency"><RecordPicker hideLabel required label="Currency" source={currencies} value={[{ id: org.currency, name: currency }]} onChange={([c]) => c && void save({ currency: c.id })} /></Line>
        <Line label="Date Format"><Select hideLabel label="Date Format" value={org.dateFormat} onChange={(dateFormat) => void save({ dateFormat })} options={DATE_FORMATS.map((f) => ({ value: f, label: `${f} – 11:59 PM` }))} /></Line>
        <Line label="Time Zone"><RecordPicker hideLabel required label="Time Zone" source={zones} value={[{ id: org.timeZone, name: `${org.timeZone} : ${offsetOf(org.timeZone)}` }]} onChange={([z]) => z && void save({ timeZone: z.id })} /></Line>
        <Line label="Work Order Visibility">
          <Select<Visibility> hideLabel label="Work Order Visibility" value={org.defaultVisibility} onChange={(defaultVisibility) => void save({ defaultVisibility })}
            options={[{ value: 'full', label: 'Everyone sees all work orders' }, { value: 'limited', label: 'People see only their own and their teams’ work orders' }]} />
        </Line>
      </section>
      {editing && <EditOrg org={org} onClose={() => setEditing(false)} />}
    </div>
  );
}
