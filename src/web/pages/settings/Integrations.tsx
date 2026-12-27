import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, EllipsisVertical, KeyRound, Plus, Webhook as WebhookIcon } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { type ApiKey, createApiKey, createWebhook, type NewApiKey, type Webhook, type WebhookDelivery } from '@shared/contracts/integration';
import type { Page } from '@shared/filters';
import { WEBHOOK_EVENT_NAMES, WEBHOOK_EVENTS, type WebhookEvent } from '@shared/webhooks';
import { api, messageOf, refresh } from '../../api';
import { useFormat } from '../../format';
import { Button, Checkbox, IconButton, Input, Select, Toggle } from '../../ui/controls';
import { EmptyState, ErrorState, Skeleton } from '../../ui/display';
import { FormDialog } from '../../ui/form/FormDialog';
import { useDialogForm } from '../../ui/form/useDialogForm';
import { LinkTabs } from '../../ui/LinkTabs';
import { Dialog, Menu } from '../../ui/overlays';
import { useToast } from '../../ui/toast';

const head = 'h-12 border-b border-line px-4 font-medium text-muted';
const tableClass = 'w-full max-md:min-w-[900px] table-fixed border-separate border-spacing-0 text-left [&_tbody_tr:last-child_td]:border-b-0';
const rowClass = '*:border-b *:border-line *:px-4 *:py-3';

function Frame({ intro, action, children }: { intro: string; action: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-4">
      <div className="flex items-center justify-between max-md:flex-wrap max-md:gap-3"><h1 className="text-[32px] leading-10 font-bold">Integrations</h1>{action}</div>
      <LinkTabs label="Integrations" tabs={[{ to: '/settings/integrations/keys', label: 'API Keys' }, { to: '/settings/integrations/webhooks', label: 'Webhooks' }]} />
      <p className="max-w-3xl text-muted">{intro}</p>
      {children}
    </div>
  );
}

/** Text to take elsewhere, such as a key. */
function Secret({ label, text }: { label: string; text: string }) {
  const toast = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied');
    } catch {
      toast('This could not be copied. Select the text and copy it yourself.', 'error');
    }
  };
  return (
    <div className="flex items-center gap-2 rounded border border-line bg-canvas py-1 pr-1 pl-3">
      <code aria-label={label} className="min-w-0 flex-1 select-all wrap-anywhere">{text}</code>
      <IconButton label={`Copy ${label}`} onClick={() => void copy()}><Copy size={16} aria-hidden /></IconButton>
    </div>
  );
}

function ConfirmDialog({ title, description, action, run, onClose }: { title: string; description: string; action: string; run(): Promise<void>; onClose(): void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    setPending(true);
    setError('');
    try {
      await run();
      onClose();
    } catch (err) {
      setError(messageOf(err));
      setPending(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title={title} description={description} footer={
      <><Button variant="text" onClick={onClose}>Cancel</Button><Button variant="danger" pending={pending} onClick={() => void go()}>{action}</Button></>
    }>
      {error && <p role="alert" className="text-danger">{error}</p>}
    </Dialog>
  );
}

const EXPIRY = { never: 'Never', 30: 'After 30 days', 90: 'After 90 days', 365: 'After 1 year' };
type Expiry = 'never' | '30' | '90' | '365';

function KeyDialog({ onMade, onClose }: { onMade(secret: string): void; onClose(): void }) {
  const client = useQueryClient();
  const form = useDialogForm({
    start: { name: '', readOnly: true, expiry: 'never' as Expiry },
    toInput: ({ name, readOnly, expiry }) => ({ name, readOnly, expiresInDays: expiry === 'never' ? null : Number(expiry) }),
    schema: createApiKey,
    send: async (body) => {
      const { secret } = await api<NewApiKey>('/api-keys', { method: 'POST', body });
      void refresh(client, 'apikey');
      onMade(secret);
    },
    onDone: () => {},
  });
  const { values: v, errors: e, set } = form;
  return (
    <FormDialog title="New API Key" description="Whoever has the key can do what you can do, so give each program its own." action="Create" form={form} onClose={onClose}>
      <Input label="Name" required maxLength={80} placeholder="What it is for" value={v.name} onChange={(x) => set('name', x)} error={e.name} />
      <Checkbox label="Can only read" checked={v.readOnly} onChange={(x) => set('readOnly', x)} />
      <Select<Expiry> label="Expires" value={v.expiry} onChange={(x) => set('expiry', x)} options={(['never', '30', '90', '365'] as const).map((value) => ({ value, label: EXPIRY[value] }))} error={e.expiresInDays} />
    </FormDialog>
  );
}

export function ApiKeys() {
  const client = useQueryClient();
  const toast = useToast();
  const { dayOf, dateTime } = useFormat();
  const { data, error, refetch } = useQuery({ queryKey: ['api-keys'], queryFn: () => api<Page<ApiKey>>('/api-keys') });
  const [making, setMaking] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const create = <Button icon={<Plus size={17} aria-hidden />} onClick={() => setMaking(true)}>New API Key</Button>;
  return (
    <Frame intro="A key lets another program read or change what is here, such as a sensor that records meter readings. It does what the person who made it may do." action={data && data.total > 0 && create}>
      {!data ? (error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />) : !data.total ? <EmptyState icon={KeyRound} title="No API keys yet.">{create}</EmptyState> : (
        <div className="rounded border border-line max-md:shrink-0 max-md:overflow-x-auto">
          <table aria-label="API keys" className={tableClass}>
            <thead><tr><th scope="col" className={head}>Name</th><th scope="col" className={`${head} w-36`}>Key</th><th scope="col" className={`${head} w-36`}>Access</th><th scope="col" className={head}>Created</th><th scope="col" className={head}>Last Used</th><th scope="col" className={`${head} w-36`}>Expires</th><th scope="col" className={`${head} w-28`}><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {data.items.map((k) => (
                <tr key={k.id} className={rowClass}>
                  <td className="font-medium wrap-anywhere">{k.name}</td>
                  <td><code>{k.prefix}…</code></td>
                  <td>{k.readOnly ? 'Read only' : 'Read and change'}</td>
                  <td className="text-muted">{dayOf(k.createdAt)} by {k.createdBy.name}{!k.createdBy.active && ' (deactivated, so it no longer works)'}</td>
                  <td className="text-muted">{k.lastUsedAt ? dateTime(k.lastUsedAt) : 'Never'}</td>
                  <td className={k.expired ? 'text-danger' : 'text-muted'}>{k.expired ? 'Expired' : k.expiresAt ? dayOf(k.expiresAt) : 'Never'}</td>
                  <td><Button variant="danger-text" size="sm" aria-label={`Revoke ${k.name}`} onClick={() => setRevoking(k)}>Revoke</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {making && <KeyDialog onMade={(s) => {
        setMaking(false);
        setSecret(s);
      }} onClose={() => setMaking(false)} />}
      {secret && (
        <Dialog open onClose={() => setSecret(null)} title="Copy your API key" description="Keep it somewhere safe now. It cannot be shown again." footer={<Button onClick={() => setSecret(null)}>Done</Button>}>
          <Secret label="API key" text={secret} />
        </Dialog>
      )}
      {revoking && <ConfirmDialog title={`Revoke ${revoking.name}?`} description="Programs that use this key stop working at once. This cannot be undone." action="Revoke" onClose={() => setRevoking(null)} run={async () => {
        await api(`/api-keys/${revoking.id}`, { method: 'DELETE' });
        await refresh(client, 'apikey');
        toast('API key revoked');
      }} />}
    </Frame>
  );
}

function WebhookDialog({ webhook, onClose }: { webhook: Webhook | null; onClose(): void }) {
  const client = useQueryClient();
  const toast = useToast();
  const form = useDialogForm({
    start: { name: webhook?.name ?? '', url: webhook?.url ?? '', events: webhook?.events ?? ([] as WebhookEvent[]) },
    toInput: (v) => ({ ...v, active: webhook?.active ?? true }),
    schema: createWebhook,
    send: async (body) => {
      await api(webhook ? `/webhooks/${webhook.id}` : '/webhooks', { method: webhook ? 'PATCH' : 'POST', body: { ...body, ...(webhook ? { version: webhook.version } : {}) } });
      await refresh(client, 'webhook');
      toast(webhook ? 'Webhook updated' : 'Webhook created');
    },
    onDone: onClose,
  });
  const { values: v, errors: e, set } = form;
  return (
    <FormDialog wide title={webhook ? 'Edit Webhook' : 'New Webhook'} action={webhook ? 'Update' : 'Create'} form={form} onClose={onClose}>
      <Input label="Name" required maxLength={80} value={v.name} onChange={(x) => set('name', x)} error={e.name} />
      <Input label="Address" required type="url" placeholder="https://" maxLength={2000} hint="It must be on the internet. Addresses inside a private network are refused." value={v.url} onChange={(x) => set('url', x)} error={e.url} />
      <fieldset className="flex flex-col gap-3">
        <legend className="pb-2 font-semibold">Tell it about <span className="font-normal text-muted">(Required)</span></legend>
        {e.events && <p role="alert" className="text-danger">{e.events}</p>}
        <div className="grid grid-cols-2 gap-x-6 gap-y-2.5 max-md:grid-cols-1">
          {WEBHOOK_EVENT_NAMES.map((name) => <Checkbox key={name} label={WEBHOOK_EVENTS[name]} checked={v.events.includes(name)} onChange={(on) => set('events', on ? [...v.events, name] : v.events.filter((x) => x !== name))} />)}
        </div>
      </fieldset>
    </FormDialog>
  );
}

const DELIVERY = { waiting: 'Waiting', sent: 'Sent', failed: 'Failed' };

function LogDialog({ webhook, onClose }: { webhook: Webhook; onClose(): void }) {
  const toast = useToast();
  const { dateTime } = useFormat();
  const url = `/webhooks/${webhook.id}/deliveries`;
  // Messages go out in the background, so this looks again while it is open.
  const { data, error, refetch } = useQuery({ queryKey: ['webhooks', webhook.id, 'deliveries'], queryFn: () => api<Page<WebhookDelivery>>(url), refetchInterval: 5000 });
  const again = async (d: WebhookDelivery) => {
    try {
      await api(`${url}/${d.id}/again`, { method: 'POST' });
      toast('It will be sent again in a few seconds');
    } catch (err) {
      toast(messageOf(err), 'error');
    }
    void refetch();
  };
  const small = 'border-b border-line px-3 py-2 font-medium text-muted';
  return (
    <Dialog open wide onClose={onClose} title={`Messages to ${webhook.name}`} description="The latest, from the last 30 days." footer={<Button onClick={onClose}>Close</Button>}>
      {!data ? (error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton rows={3} />) : !data.items.length ? <p className="text-muted">Nothing has been sent yet.</p> : (
        <div className="max-h-[50vh] overflow-y-auto max-md:overflow-x-auto" tabIndex={0} role="region" aria-label="Messages">
          <table aria-label="Messages" className="w-full text-left max-md:min-w-[480px]">
            <thead><tr><th scope="col" className={small}>Event</th><th scope="col" className={small}>When</th><th scope="col" className={small}>Result</th><th scope="col" className={small}><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {data.items.map((d) => (
                <tr key={d.id} className="align-top *:border-b *:border-line *:px-3 *:py-2">
                  <td>{d.event === 'test' ? 'Test' : WEBHOOK_EVENTS[d.event]}</td>
                  <td className="text-muted">{dateTime(d.createdAt)}</td>
                  <td>
                    <span className={d.status === 'failed' ? 'font-medium text-danger' : ''}>{DELIVERY[d.status]}</span>
                    {d.attempts > 0 && <span className="text-muted">, {d.attempts} {d.attempts === 1 ? 'attempt' : 'attempts'}</span>}
                    {d.error && <span className="block text-[13px] wrap-anywhere text-muted">{d.error}{d.nextAt && ` Next attempt ${dateTime(d.nextAt)}.`}</span>}
                  </td>
                  <td>{d.status !== 'waiting' && <Button variant="text" size="sm" onClick={() => void again(d)}>Send Again</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Dialog>
  );
}

export function Webhooks() {
  const client = useQueryClient();
  const toast = useToast();
  const { data, error, refetch } = useQuery({ queryKey: ['webhooks'], queryFn: () => api<Page<Webhook>>('/webhooks') });
  const [open, setOpen] = useState<{ what: 'edit' | 'secret' | 'log' | 'delete'; webhook: Webhook } | 'new' | null>(null);
  const [pending, setPending] = useState(false);
  const close = () => setOpen(null);
  const run = async (path: string, init: { method: string; body?: object }, done: string) => {
    setPending(true);
    try {
      await api(`/webhooks/${path}`, init);
      toast(done);
    } catch (err) {
      toast(messageOf(err), 'error');
    }
    setPending(false);
    void refresh(client, 'webhook');
  };
  const create = <Button icon={<Plus size={17} aria-hidden />} onClick={() => setOpen('new')}>New Webhook</Button>;
  const is = (what: string) => (open !== null && open !== 'new' && open.what === what ? open.webhook : null);
  const [editing, secret, log, removing] = [is('edit'), is('secret'), is('log'), is('delete')];
  return (
    <Frame intro="A webhook tells another program about things as they happen, by sending a message to its address." action={data && data.total > 0 && create}>
      {!data ? (error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />) : !data.total ? <EmptyState icon={WebhookIcon} title="No webhooks yet.">{create}</EmptyState> : (
        <div className="rounded border border-line max-md:shrink-0 max-md:overflow-x-auto">
          <table aria-label="Webhooks" className={tableClass}>
            <thead><tr><th scope="col" className={head}>Name</th><th scope="col" className={head}>Address</th><th scope="col" className={`${head} w-32`}>Events</th><th scope="col" className={`${head} w-44`}>Last Message</th><th scope="col" className={`${head} w-24`}>On</th><th scope="col" className={`${head} w-16`}><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {data.items.map((w) => (
                <tr key={w.id} className={rowClass}>
                  <td className="font-medium wrap-anywhere">{w.name}</td>
                  <td className="truncate text-muted" title={w.url}>{w.url}</td>
                  <td title={w.events.map((x) => WEBHOOK_EVENTS[x]).join(', ')}>{w.events.length} {w.events.length === 1 ? 'event' : 'events'}</td>
                  <td className={w.lastStatus === 'failed' ? 'text-danger' : 'text-muted'}>{w.lastStatus ? DELIVERY[w.lastStatus] : 'None yet'}</td>
                  <td><Toggle label={`${w.name} is on`} checked={w.active} disabled={pending} onChange={(active) => void run(w.id, { method: 'PATCH', body: { version: w.version, active } }, active ? 'The webhook is on' : 'The webhook is paused')} /></td>
                  <td>
                    <Menu label={`Actions for ${w.name}`} trigger={<IconButton label={`Actions for ${w.name}`}><EllipsisVertical size={18} aria-hidden /></IconButton>} items={[
                      { label: 'Edit', onSelect: () => setOpen({ what: 'edit', webhook: w }) },
                      ...(w.active ? [{ label: 'Send Test', onSelect: () => void run(`${w.id}/test`, { method: 'POST' }, 'A test is on its way. See the log for how it went.') }] : []),
                      { label: 'View Log', onSelect: () => setOpen({ what: 'log', webhook: w }) },
                      { label: 'Signing Secret', onSelect: () => setOpen({ what: 'secret', webhook: w }) },
                      { label: 'Delete', danger: true, onSelect: () => setOpen({ what: 'delete', webhook: w }) },
                    ]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(open === 'new' || editing) && <WebhookDialog webhook={editing} onClose={close} />}
      {secret && (
        <Dialog open onClose={close} title="Signing Secret" description="Each message is signed with it, so the receiver can tell that it came from here. Keep it private." footer={<Button onClick={close}>Done</Button>}>
          <Secret label="signing secret" text={secret.secret} />
        </Dialog>
      )}
      {log && <LogDialog webhook={log} onClose={close} />}
      {removing && <ConfirmDialog title={`Delete ${removing.name}?`} description="Its log goes too, and messages still waiting are not sent." action="Delete" onClose={close} run={async () => {
        await api(`/webhooks/${removing.id}`, { method: 'DELETE' });
        await refresh(client, 'webhook');
        toast('Webhook deleted');
      }} />}
    </Frame>
  );
}
