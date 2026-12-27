import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { Template } from '@shared/contracts/template';
import { TEMPLATE_FIELDS, type TemplateField } from '@shared/template';
import { Badge, Person } from '../../ui/display';
import { DeleteDialog } from '../../ui/detail/DeleteDialog';
import { CreatedBy, Detail, Facts, Files, LongText, Pictures, refLinks, Section, teamList } from '../../ui/detail/Detail';
import { type Kind, useMay } from '../../ui/detail/record';
import { PRIORITY, PriorityMark, WORK_TYPE } from '../../ui/workorder';
import { durationText } from '../workorders/duration';
import { FIELD_NAMES } from '../workorders/fields';

export const kind: Kind = { entity: 'template', name: 'Work Order Template', path: '/workorderblueprints', resource: 'templates' };
const names = (fields: TemplateField[]) => TEMPLATE_FIELDS.filter((f) => fields.includes(f)).map((f) => FIELD_NAMES[f]).join(', ');

export function TemplateDetail({ record: t }: { record: Template }) {
  const may = useMay();
  const [deleting, setDeleting] = useState(false);
  return (
    <Detail
      title={t.name}
      editPath={may('template', 'edit', t) ? `${kind.path}/${t.id}/edit` : undefined}
      menu={may('template', 'delete', t) ? [{ label: 'Delete', danger: true, icon: <Trash2 size={16} aria-hidden />, onSelect: () => setDeleting(true) }] : []}
      newWorkOrder={{ template: t }}
    >
      <LongText title="Description" text={t.description} />
      <Pictures pictures={t.pictures} />
      <Facts items={[['Work Type', WORK_TYPE[t.workType]], ['Priority', t.priority !== 'none' && <Badge icon={<PriorityMark priority={t.priority} />}>{PRIORITY[t.priority].label}</Badge>], ['Estimated Time', durationText(t.estimatedMinutes)], ['Procedure', t.procedure && refLinks('/procedures', [t.procedure])]]} />
      <Facts items={[['Location', t.location && refLinks('/locations', [t.location])], ['Asset', t.asset && refLinks('/assets', [t.asset])]]} />
      {(t.assignees.length > 0 || t.teams.length > 0) && (
        <Section title="Assigned To">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">{t.assignees.map((p) => <Person key={p.id} person={p} />)}{teamList(t.teams)}</div>
        </Section>
      )}
      <Facts items={[['Categories', refLinks('/tags', t.categories)], ['Vendors', refLinks('/vendors', t.vendors)], ['Parts', t.parts.length > 0 && <ul>{t.parts.map((p) => <li key={p.part.id}>{p.quantity} × {refLinks('/parts', [p.part])}{p.location && <span className="text-muted"> from {p.location.name}</span>}</li>)}</ul>]]} />
      <Files files={t.files} />
      <Facts items={[['Hidden Fields', names(t.hidden)], ['Required Fields', names(t.required)], ['Relevant Teams', t.relevantTeams.length > 0 && teamList(t.relevantTeams)]]} />
      <CreatedBy record={t} />
      <DeleteDialog kind={kind} record={t} open={deleting} onClose={() => setDeleting(false)} description="Work orders already made from it stay as they are." />
    </Detail>
  );
}
