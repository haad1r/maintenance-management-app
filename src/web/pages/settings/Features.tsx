import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { updateOrg } from '@shared/contracts/org';
import { amountToCents, centsToAmount } from '@shared/money';
import type { ApprovalRule } from '@shared/purchasing';
import { api, type Me, messageOf, refresh } from '../../api';
import { Button, IconButton, Input, Select, Toggle } from '../../ui/controls';
import { ErrorState, Skeleton } from '../../ui/display';
import { DiscardDialog, SaveNotices } from '../../ui/form/RecordForm';
import { useRecordForm } from '../../ui/form/useRecordForm';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { idsOf, personSource, type PickItem } from '../../ui/pickers/sources';
import { useToast } from '../../ui/toast';

type Org = Me['organization'] & { approvalRules: ApprovalRule[] };
interface RuleRow {
  key: string;
  from: string;
  to: string;
  how: 'automatic' | 'people';
  people: PickItem[];
}

/** The rules hold only ids, so the names come from the list of people. */
async function rowsOf(rules: ApprovalRule[]): Promise<RuleRow[]> {
  const ids = [...new Set(rules.flatMap((r) => (r.approve === 'automatic' ? [] : r.approve.userIds)))];
  const people = new Map(await Promise.all(ids.map(async (id) => [id, await personSource.get(id)] as const)));
  return rules.map((r, n) => ({ key: String(n), from: centsToAmount(r.minCents), to: centsToAmount(r.maxCents), how: r.approve === 'automatic' ? 'automatic' : 'people', people: r.approve === 'automatic' ? [] : r.approve.userIds.map((id) => people.get(id)!) }));
}
const loadOrg = async () => {
  const org = await api<Org>('/org');
  return { org, rows: await rowsOf(org.approvalRules) };
};

function Rules({ start, version }: { start: RuleRow[]; version: number }) {
  const client = useQueryClient();
  const toast = useToast();
  const form = useRecordForm({
    start: { approvalRules: start },
    version,
    labels: { approvalRules: 'Approval Rules' },
    toInput: ({ approvalRules }) => ({
      approvalRules: approvalRules.map((r) => ({ minCents: amountToCents(r.from) ?? 0, maxCents: amountToCents(r.to), approve: r.how === 'automatic' ? 'automatic' : { userIds: idsOf(r.people) } })),
    }),
    schema: updateOrg.pick({ approvalRules: true }),
    save: (body) => api<Org>('/org', { method: 'PATCH', body }),
    latest: async () => {
      const { org, rows } = await loadOrg();
      return { values: { approvalRules: rows }, version: org.version };
    },
    onSaved: () => {
      void refresh(client, 'organization');
      toast('Rules saved');
    },
  });
  const { values: { approvalRules: rows }, set, errors: e } = form;
  const change = (key: string, part: Partial<RuleRow>) => set('approvalRules', (old) => old.map((r) => (r.key === key ? { ...r, ...part } : r)));
  return (
    <div className="flex flex-col gap-4 border-t border-line pt-5">
      <div>
        <h3 className="font-semibold">Approval Rules</h3>
        <p className="text-muted">The first rule that fits the total decides. Everything else, and every order with an item that has no price, goes to Administrators.</p>
      </div>
      <SaveNotices form={form} />
      {e.approvalRules && <p role="alert" className="text-danger">{e.approvalRules}</p>}
      {rows.map((r, n) => {
        const error = (field: string) => e[`approvalRules.${n}.${field}`];
        return (
          <div key={r.key} role="group" aria-label={`Rule ${n + 1}`} className="flex items-start gap-3 rounded border border-line p-4 max-md:flex-wrap">
            <div className="w-32 shrink-0 max-md:w-[calc(50%-6px)]"><Input label="From" inputMode="decimal" placeholder="0.00" value={r.from} onChange={(from) => change(r.key, { from })} error={error('minCents')} /></div>
            <div className="w-32 shrink-0 max-md:w-[calc(50%-6px)]"><Input label="Up To" inputMode="decimal" placeholder="No limit" value={r.to} onChange={(to) => change(r.key, { to })} error={error('maxCents')} /></div>
            <div className="w-52 shrink-0 max-md:w-full"><Select<RuleRow['how']> label="Approval" value={r.how} onChange={(how) => change(r.key, { how })} options={[{ value: 'automatic', label: 'Automatic' }, { value: 'people', label: 'By chosen people' }]} /></div>
            <div className="min-w-0 flex-1 max-md:basis-full max-md:empty:hidden">{r.how === 'people' && <RecordPicker label="People" source={personSource} multiple value={r.people} onChange={(people) => change(r.key, { people })} error={error('approve.userIds') ?? error('approve')} />}</div>
            <IconButton label={`Remove rule ${n + 1}`} className="mt-7 max-md:mt-0 max-md:ml-auto" onClick={() => set('approvalRules', (old) => old.filter((x) => x.key !== r.key))}><X size={16} aria-hidden /></IconButton>
          </div>
        );
      })}
      <div className="flex gap-2">
        <Button variant="text" icon={<Plus size={16} aria-hidden />} onClick={() => set('approvalRules', (old) => [...old, { key: crypto.randomUUID(), from: '', to: '', how: 'automatic', people: [] }])}>Add Rule</Button>
        <Button pending={form.pending} onClick={() => void form.submit()}>Save Rules</Button>
      </div>
      <DiscardDialog form={form} />
    </div>
  );
}

/** Parts of the app that an organization can do without. */
export function Features() {
  const client = useQueryClient();
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const { data, error, refetch } = useQuery({ queryKey: ['org', 'features'], queryFn: loadOrg });
  if (!data) return error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />;
  const { org, rows } = data;
  const turn = async (purchaseOrdersEnabled: boolean) => {
    setPending(true);
    try {
      await api('/org', { method: 'PATCH', body: { version: org.version, purchaseOrdersEnabled } });
      toast(purchaseOrdersEnabled ? 'Purchase orders are on' : 'Purchase orders are off');
    } catch (err) {
      toast(messageOf(err), 'error');
    } finally {
      await refresh(client, 'organization');
      setPending(false);
    }
  };
  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-4">
      <h1 className="pb-6 text-[32px] leading-10 font-bold">Features</h1>
      <section aria-label="Purchase Orders" className="flex flex-col gap-5 rounded border border-line bg-white p-6 max-md:p-4">
        <div className="flex items-start justify-between gap-6">
          <div>
            <h2 className="text-xl font-semibold">Purchase Orders</h2>
            <p className="max-w-2xl text-muted">Order parts and other items, have orders approved, and add what comes in to the stock. Switching this off hides the orders and keeps them.</p>
          </div>
          <Toggle label="Purchase Orders" checked={!!org.purchaseOrdersEnabled} disabled={pending} onChange={(on) => void turn(on)} />
        </div>
        {org.purchaseOrdersEnabled && <Rules key={org.version} start={rows} version={org.version} />}
      </section>
    </div>
  );
}
