import { useQueryClient } from '@tanstack/react-query';
import { type LucideIcon, Trash2 } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import type { Automation, AutomationRun } from '@shared/contracts/automation';
import { valueText } from '@shared/meters';
import { api, messageOf, refresh, useCan } from '../../api';
import { useFormat } from '../../format';
import { Toggle } from '../../ui/controls';
import { DeleteDialog } from '../../ui/detail/DeleteDialog';
import { CreatedBy, Detail, LongText, refLinks, Section } from '../../ui/detail/Detail';
import { recordQuery, useMay } from '../../ui/detail/record';
import { ErrorState, Skeleton } from '../../ui/display';
import { LoadMore } from '../../ui/LoadMore';
import { useToast } from '../../ui/toast';
import { usePages } from '../../ui/usePages';
import { ACTION, actionText, automationKind, CONDITION, conditionText, limitText, OUTCOME, TriggerIcon } from './common';

const Line = ({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) => (
  <li className="flex gap-3"><Icon size={17} className="mt-0.5 shrink-0 text-primary" aria-hidden /><div className="min-w-0 flex-1 wrap-anywhere">{children}</div></li>
);

export function AutomationDetail({ record: a }: { record: Automation }) {
  const may = useMay();
  const client = useQueryClient();
  const toast = useToast();
  const { time } = useFormat();
  const [deleting, setDeleting] = useState(false);
  const [switching, setSwitching] = useState(false);
  const mayEdit = may('automation', 'edit', a);
  const change = async (enabled: boolean) => {
    setSwitching(true);
    try {
      client.setQueryData(recordQuery(automationKind, a.id).queryKey, await api<Automation>(`/automations/${a.id}/enabled`, { method: 'POST', body: { enabled } }));
      void refresh(client, 'automation');
    } catch (err) {
      toast(messageOf(err), 'error');
    } finally {
      setSwitching(false);
    }
  };
  return (
    <Detail
      title={a.name}
      actions={<span className="flex items-center gap-2"><Toggle label="Enabled" checked={a.enabled} disabled={!mayEdit || switching} onChange={(on) => void change(on)} /><span aria-hidden>{a.enabled ? 'On' : 'Off'}</span></span>}
      editPath={mayEdit ? `/automations/${a.id}/edit` : undefined}
      menu={may('automation', 'delete', a) ? [{ label: 'Delete', danger: true, icon: <Trash2 size={16} aria-hidden />, onSelect: () => setDeleting(true) }] : []}
    >
      <LongText title="Description" text={a.description} />
      <Section title={a.triggers.length > 1 ? 'When Any of These Happens' : 'When'}>
        <ul className="flex flex-col gap-3">
          {a.triggers.map((t, n) => {
            const meter = a.meters.find((m) => m.id === t.meterId);
            return <Line key={n} icon={TriggerIcon}>{meter && <span className="inline-flex">{refLinks('/meters', [meter])}</span>}{meter?.asset && <> of {meter.asset.name}</>} {limitText(t, meter?.unit ?? '')}</Line>;
          })}
        </ul>
      </Section>
      {(a.conditions.length > 0 || a.throttleHours !== null) && (
        <Section title="Only If">
          <ul className="flex flex-col gap-3">
            {a.conditions.map((c, n) => <Line key={n} icon={CONDITION[c.kind].icon}>{conditionText(c, time)}</Line>)}
            {a.throttleHours !== null && <Line icon={CONDITION.hours.icon}>At least {a.throttleHours} {a.throttleHours === 1 ? 'hour' : 'hours'} since it last ran</Line>}
          </ul>
        </Section>
      )}
      <Section title="Then">
        <ul className="flex flex-col gap-4">
          {a.actions.map((x, n) => {
            const { what, more } = actionText(x, a);
            return <Line key={n} icon={ACTION[x.kind].icon}><p>{what}</p>{more.map((m, i) => <p key={i} className="whitespace-pre-line text-muted">{m}</p>)}</Line>;
          })}
        </ul>
      </Section>
      <Runs automation={a} />
      <CreatedBy record={a} />
      <DeleteDialog kind={automationKind} record={a} open={deleting} onClose={() => setDeleting(false)} />
    </Detail>
  );
}

function Result({ result: { kind, ok, message, ref } }: { result: AutomationRun['results'][number] }) {
  const seesOrders = useCan('workorder.view');
  const { label, failed } = ACTION[kind];
  const path = ref?.type === 'request' ? '/requests' : '/workorders';
  return (
    <li className={ok ? undefined : 'text-danger'}>
      {ok ? label : failed}
      {ref && (ref.type === 'request' || seesOrders) && <> <Link to={`${path}/${ref.id}`} className="text-accent underline">#{ref.number}</Link></>}
      {message && <>. {message}</>}
    </li>
  );
}

function Runs({ automation }: { automation: Automation }) {
  const { dateTime } = useFormat();
  const list = usePages<AutomationRun>(['automations', 'runs', automation.id], `/automations/${automation.id}/runs`, {}, 20);
  if (list.error) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  if (!list.data) return <Skeleton rows={2} />;
  return (
    <Section title="History">
      {!list.items.length ? <p className="text-muted">No reading has set this off yet.</p> : (
        <ul>
          {list.items.map((r) => (
            <li key={r.id} className="flex gap-3 border-t border-line py-3 max-md:flex-col max-md:gap-1 first:border-t-0 first:pt-0">
              <div className="flex min-w-0 flex-1 flex-col gap-1 wrap-anywhere">
                <p><span className={`font-semibold ${OUTCOME[r.outcome].text}`}>{OUTCOME[r.outcome].label}</span> after {r.meter.name} read {valueText(r.value, r.meter.unit)}</p>
                {r.reason && <p className="text-muted">{r.reason}</p>}
                {r.results.length > 0 && <ul className="text-[13px]">{r.results.map((x, n) => <Result key={n} result={x} />)}</ul>}
              </div>
              <span className="shrink-0 text-[13px] text-muted">{dateTime(r.at)}</span>
            </li>
          ))}
        </ul>
      )}
      <LoadMore list={list} />
    </Section>
  );
}
