import { CalendarDays, MessageCircle, Share2, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { describe } from '@shared/recurrence';
import type { WorkOrder } from '@shared/contracts/workorder';
import { useCan } from '../../api';
import { useFormat } from '../../format';
import { Button } from '../../ui/controls';
import { cx } from '../../ui/cx';
import { DeleteDialog } from '../../ui/detail/DeleteDialog';
import { CreatedBy, Detail, Facts, Files, LongText, Pictures, refLinks, Section } from '../../ui/detail/Detail';
import { useMay } from '../../ui/detail/record';
import { useKeepList } from '../../ui/listpage/state';
import { Avatar, Badge, Person } from '../../ui/display';
import { CategoryChip, PRIORITY, PriorityMark, StatusText, WORK_TYPE } from '../../ui/workorder';
import { AssetStatusBadge } from '../assets/status';
import { COMMENT_BOX } from './Composer';
import { Costs } from './Costs';
import { durationText } from './duration';
import { Feed } from './Feed';
import { ProcedureForm } from './ProcedureForm';
import { ShareDialog } from './ShareDialog';
import { kind, StatusButtons } from './status';
import { SubWorkOrders } from './SubWorkOrders';

function deletes({ subs, recurrence, next }: WorkOrder): string {
  const also = subs.length ? `, its ${subs.length} sub-work ${subs.length === 1 ? 'order' : 'orders'}` : '';
  return `This removes the work order${also} and ${subs.length ? 'their' : 'its'} comments for everyone.${recurrence && !next ? ' It will stop repeating.' : ''}`;
}

export function WorkOrderDetail({ record: wo }: { record: WorkOrder }) {
  const may = useMay();
  const keep = useKeepList();
  const { day, time } = useFormat();
  const canChangeStatus = useCan('workorder.change_status');
  const seesRequests = useCan('request.view');
  const seesTemplates = useCan('template.view');
  const seesAutomations = useCan('automation.view');
  const seesQuotes = useCan('quote.view');
  const seesCustomers = useCan('customer.view');
  const seesPlans = useCan('plan.view');
  const [deleting, setDeleting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const comments = useRef<HTMLDivElement>(null);
  const openedByPage = (useLocation().state as { auto?: boolean } | null)?.auto === true;
  const moment = (date: string | null, clock: string | null) => date && `${day(date)}${clock ? `, ${time(clock)}` : ''}`;
  const due = moment(wo.dueDate, wo.dueTime);
  const toComments = () => {
    comments.current?.scrollIntoView({ block: 'start' });
    document.getElementById(COMMENT_BOX)?.focus();
  };
  return (
    <Detail
      title={wo.title}
      subtitle={
        <>
          {wo.parent && <p className="pt-0.5 text-[13px] text-muted">Part of <Link to={keep(`/workorders/${wo.parent.id}`)} className="text-accent hover:underline">#{wo.parent.number} {wo.parent.title}</Link></p>}
          {wo.correctiveOf && <p className="pt-0.5 text-[13px] text-muted">Corrective work for <Link to={keep(`/workorders/${wo.correctiveOf.id}`)} className="text-accent hover:underline">#{wo.correctiveOf.number} {wo.correctiveOf.title}</Link></p>}
          {due && <p className={cx('flex items-center gap-1.5 pt-0.5 text-[13px]', wo.overdue ? 'text-danger' : 'text-muted')}><CalendarDays size={13} aria-hidden />Due by {due}{wo.overdue && ' (overdue)'}</p>}
        </>
      }
      actions={<Button variant="outline" size="sm" icon={<MessageCircle size={16} aria-hidden />} onClick={toComments}>Comments</Button>}
      editPath={may('workorder', 'edit', wo) ? `/workorders/${wo.id}/edit` : undefined}
      menu={may('workorder', 'delete', wo) ? [{ label: 'Delete', danger: true, icon: <Trash2 size={16} aria-hidden />, onSelect: () => setDeleting(true) }] : []}
    >
      <div className="-mt-4"><Section title="Status">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {canChangeStatus ? <StatusButtons wo={wo} onRefused={() => setAttempts((n) => n + 1)} /> : <StatusText status={wo.status} />}
          {may('workorder', 'edit', wo) ? <Button variant="text" size="sm" icon={<Share2 size={16} aria-hidden />} onClick={() => setSharing(true)}>{wo.shared ? 'Shared Externally' : 'Share Externally'}</Button> : wo.shared && <span className="flex items-center gap-1.5 text-muted"><Share2 size={16} aria-hidden />Shared Externally</span>}
        </div>
      </Section></div>
      <Facts items={[['Due Date', due], ['Work Order ID', `#${wo.number}`], ['Start Date', moment(wo.startDate, wo.startTime)], ['Priority', wo.priority !== 'none' && <Badge icon={<PriorityMark priority={wo.priority} />}>{PRIORITY[wo.priority].label}</Badge>]]} />
      <LongText title="Description" text={wo.description} />
      <SubWorkOrders wo={wo} />
      <Pictures pictures={wo.pictures} />
      {wo.procedure && <ProcedureForm wo={wo} attempts={attempts} />}
      {(wo.assignees.length > 0 || wo.teams.length > 0) && (
        <Section title="Assigned To">
          <ul className="flex flex-wrap gap-x-6 gap-y-3">
            {wo.assignees.map((p) => <li key={p.id}><Person person={p} /></li>)}
            {wo.teams.map((t) => <li key={t.id} className="inline-flex items-center gap-1.5"><Avatar name={t.name} src={null} colour={t.colour} size={20} />{t.name}</li>)}
          </ul>
        </Section>
      )}
      <Facts items={[['Estimated Time', durationText(wo.estimatedMinutes)], ['Work Type', WORK_TYPE[wo.workType]], ['Recurrence', wo.recurrence && describe(wo.recurrence)], ['Next Work Order', wo.next && <Link to={keep(`/workorders/${wo.next.id}`)} className="text-accent hover:underline">#{wo.next.number}</Link>]]} />
      <Facts items={[
        ['Location', wo.location && refLinks('/locations', [wo.location])],
        ['Asset', wo.asset && <span className="flex items-center gap-3">{refLinks('/assets', [wo.asset])}<AssetStatusBadge status={{ status: wo.asset.status, downtimeType: null, reason: null }} /></span>],
      ]} />
      {wo.categories.length > 0 && <Section title="Categories"><div className="flex flex-wrap gap-2">{wo.categories.map((c) => (c.deleted ? <CategoryChip key={c.id} category={c} /> : <Link key={c.id} to={`/tags/${c.id}`}><CategoryChip category={c} /></Link>))}</div></Section>}
      <Facts items={[['From Request', wo.request && (seesRequests ? <Link to={`/requests/${wo.request.id}`} className="text-accent hover:underline">#{wo.request.number}</Link> : `#${wo.request.number}`)], ['Requested By', wo.request?.by], ['Template', wo.template && (seesTemplates ? refLinks('/workorderblueprints', [wo.template]) : wo.template.name)], ['Made By Automation', wo.automation && (seesAutomations ? refLinks('/automations', [wo.automation]) : wo.automation.name)], ['Maintenance Plan', wo.plan && (seesPlans ? refLinks('/plans', [wo.plan]) : wo.plan.name)]]} />
      <Facts items={[['Quote', wo.quote && (seesQuotes ? <Link to={`/quotes/${wo.quote.id}`} className="text-accent hover:underline">#{wo.quote.number}</Link> : `#${wo.quote.number}`)], ['Customer', wo.customer && (seesCustomers ? refLinks('/customers', [wo.customer]) : wo.customer.name)], ['Vendors', refLinks('/vendors', wo.vendors)]]} />
      <Files files={wo.files} />
      <Costs wo={wo} />
      <CreatedBy record={wo} />
      <div ref={comments}><Feed wo={wo} counts={!openedByPage} /></div>
      {sharing && <ShareDialog workorderId={wo.id} onClose={() => setSharing(false)} />}
      <DeleteDialog kind={kind} record={{ id: wo.id, name: wo.title }} open={deleting} onClose={() => setDeleting(false)} description={deletes(wo)} />
    </Detail>
  );
}
