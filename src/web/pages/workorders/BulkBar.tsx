import { useQueryClient } from '@tanstack/react-query';
import { CalendarDays, ChevronDown, CircleAlert, RefreshCw, Trash2, User } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { z } from 'zod';
import { type BulkResult, type createWorkOrder, PRIORITIES, WORKORDER_STATUSES, type WorkOrderStatus } from '@shared/contracts/workorder';
import { api, messageOf, refresh, useMe } from '../../api';
import { Button, DateTimeField } from '../../ui/controls';
import { Dialog, Menu } from '../../ui/overlays';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { idsOf, type PickItem, peopleSource } from '../../ui/pickers/sources';
import { useToast } from '../../ui/toast';
import { PRIORITY, STATUS } from '../../ui/workorder';

type Change = Pick<z.input<typeof createWorkOrder>, 'priority' | 'assigneeIds' | 'teamIds' | 'dueDate' | 'dueTime'> & { status?: WorkOrderStatus };
const AT_ONCE = 100;
const count = (n: number) => `${n} work order${n === 1 ? '' : 's'}`;

/** What can be done with the ticked rows. Rows that could not be changed stay ticked. */
export function BulkBar({ ids, onChange }: { ids: string[]; onChange(ids: string[]): void }) {
  const client = useQueryClient();
  const toast = useToast();
  const { permissions } = useMe();
  const [asking, setAsking] = useState<'assign' | 'due' | 'delete' | null>(null);
  const [pending, setPending] = useState(false);
  const [people, setPeople] = useState<PickItem[]>([]);
  const [due, setDue] = useState<{ date: string | null; time: string | null }>({ date: null, time: null });
  const canEdit = permissions.includes('workorder.edit_any') || permissions.includes('workorder.edit_own');
  const canDelete = permissions.includes('workorder.delete_any') || permissions.includes('workorder.delete_own');

  const run = async (what: { change: Change } | { delete: true }) => {
    setPending(true);
    let left = ids;
    let changed = 0;
    try {
      const failed: string[] = [];
      for (let i = 0; i < ids.length; i += AT_ONCE) {
        const { results } = await api<{ results: BulkResult[] }>('/workorders/bulk', { method: 'POST', body: { ids: ids.slice(i, i + AT_ONCE), ...what } });
        const done = results.filter((r) => r.ok).map((r) => r.id);
        changed += done.length;
        left = left.filter((id) => !done.includes(id));
        for (const r of results) if (!r.ok) failed.push(r.message ?? 'Something went wrong.');
      }
      const verb = 'delete' in what ? 'deleted' : 'updated';
      const reasons = [...new Set(failed)].join(' ');
      toast(failed.length ? `${count(changed)} ${verb}. ${failed.length} could not be changed: ${reasons}` : `${count(changed)} ${verb}`, failed.length ? 'error' : undefined);
      setAsking(null);
    } catch (err) {
      toast(changed ? `${count(changed)} changed, then: ${messageOf(err)}` : messageOf(err), 'error');
    } finally {
      setPending(false);
      onChange(left);
      refresh(client, 'workorder');
    }
  };

  const action = (label: string, icon: ReactNode, onClick?: () => void) => <Button variant="text" size="sm" icon={icon} disabled={pending} onClick={onClick}>{label}</Button>;
  const ask = (title: string, body: ReactNode, change: Change, ready: boolean) => (
    <Dialog open onClose={() => setAsking(null)} title={title} footer={
      <>
        <Button variant="text" onClick={() => setAsking(null)}>Cancel</Button>
        <Button pending={pending} disabled={!ready} onClick={() => void run({ change })}>Update {count(ids.length)}</Button>
      </>
    }>{body}</Dialog>
  );
  return (
    <section aria-label="Selected work orders" className="flex h-[41px] items-center gap-1 border-b border-line bg-tint px-4 max-md:h-auto max-md:shrink-0 max-md:flex-wrap max-md:px-2 max-md:py-1">
      <span role="status" className="mr-3 font-medium">{ids.length} selected</span>
      {permissions.includes('workorder.change_status') && (
        <Menu label="Change Status" align="start" trigger={<Button variant="text" size="sm" disabled={pending} icon={<RefreshCw size={15} aria-hidden />}>Change Status<ChevronDown size={14} aria-hidden /></Button>}
          items={WORKORDER_STATUSES.map((s) => {
            const { label, icon: Icon, text } = STATUS[s];
            return { label, icon: <Icon size={15} className={text} aria-hidden />, onSelect: () => void run({ change: { status: s } }) };
          })} />
      )}
      {canEdit && (
        <>
          <Menu label="Change Priority" align="start" trigger={<Button variant="text" size="sm" disabled={pending} icon={<CircleAlert size={15} aria-hidden />}>Change Priority<ChevronDown size={14} aria-hidden /></Button>}
            items={PRIORITIES.map((p) => ({ label: PRIORITY[p].label, onSelect: () => void run({ change: { priority: p } }) }))} />
          {action('Assign', <User size={15} aria-hidden />, () => setAsking('assign'))}
          {action('Due Date', <CalendarDays size={15} aria-hidden />, () => setAsking('due'))}
        </>
      )}
      {canDelete && action('Delete', <Trash2 size={15} aria-hidden />, () => setAsking('delete'))}
      <Button variant="text" size="sm" className="ml-auto" onClick={() => onChange([])}>Clear Selection</Button>

      {asking === 'assign' && ask('Assign Work Orders', (
        <div className="flex flex-col gap-3">
          <p>This replaces whoever is assigned now. Leave it empty to assign nobody.</p>
          <RecordPicker label="Assigned To" source={peopleSource} multiple value={people} onChange={setPeople} />
        </div>
      ), { assigneeIds: idsOf(people.filter((p) => p.kind !== 'team')), teamIds: idsOf(people.filter((p) => p.kind === 'team')) }, true)}
      {asking === 'due' && ask('Change Due Date', <DateTimeField label="Due Date" date={due.date} time={due.time} onChange={(date, time) => setDue({ date, time })} />, { dueDate: due.date, dueTime: due.time }, due.date !== null)}
      <Dialog open={asking === 'delete'} onClose={() => setAsking(null)} title={`Delete ${count(ids.length)}?`} description="This removes them and their comments for everyone." footer={
        <>
          <Button variant="text" onClick={() => setAsking(null)}>Cancel</Button>
          <Button variant="danger" pending={pending} onClick={() => void run({ delete: true })}>Delete</Button>
        </>
      } />
    </section>
  );
}
