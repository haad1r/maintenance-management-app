import { Bookmark, ListChecks, MapPin, Network, Tag, User, Users } from 'lucide-react';
import { type RouteObject, useParams } from 'react-router';
import type { Template } from '@shared/contracts/template';
import { Loaded, OnDay } from '../../ui/detail/Detail';
import { IconTile } from '../../ui/display';
import { type ListConfig, ListPage } from '../../ui/listpage/ListPage';
import { assetSource, categorySource, locationSource, personSource, procedureSource, savedChoices, teamSource } from '../../ui/pickers/sources';
import { PRIORITY, WORK_TYPE } from '../../ui/workorder';
import { kind, TemplateDetail } from './TemplateDetail';
import { EditTemplate, NewTemplate } from './TemplateEditor';

const tile = (t: Template, size = 48) => <IconTile icon={Bookmark} src={t.pictures[0]?.thumbnailUrl} size={size} />;
const config: ListConfig<Template> = {
  title: 'Work Order Templates',
  noun: 'work order templates',
  path: kind.path,
  resource: kind.resource,
  icon: Bookmark,
  create: { label: 'New Work Order Template', needs: 'template.create' },
  filters: [
    { field: 'relevantTeam', label: 'Relevant Teams', icon: Users, shown: true, source: teamSource },
    { field: 'location', label: 'Location', icon: MapPin, shown: true, source: locationSource },
    { field: 'asset', label: 'Asset', icon: Network, shown: true, source: assetSource },
    { field: 'assetTypes', label: 'Asset Types', icon: Network, shown: true, source: savedChoices('asset_types') },
    { field: 'category', label: 'Category', icon: Tag, shown: true, source: categorySource },
    { field: 'procedure', label: 'Procedure', icon: ListChecks, shown: true, source: procedureSource },
    { field: 'creator', label: 'Created By', icon: User, source: personSource },
  ],
  sorts: [{ value: 'name', label: 'Title' }, { value: 'createdAt', label: 'Created On' }, { value: 'updatedAt', label: 'Last Updated' }],
  row: (t) => (
    <>
      {tile(t)}
      <span className="ml-1 flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate">{t.name}</span>
        {t.procedure && <span className="flex items-center gap-1 text-[13px] text-muted"><ListChecks size={14} className="shrink-0 text-accent" aria-hidden /><span className="truncate">{t.procedure.name}</span></span>}
        {t.location && <span className="flex items-center gap-1 text-[13px] text-muted"><MapPin size={14} className="shrink-0 text-accent" aria-hidden /><span className="truncate">At {t.location.name}</span></span>}
      </span>
    </>
  ),
  columns: [
    { key: 'name', label: 'Title', sort: 'name', render: (t) => <>{tile(t, 28)}<span className="truncate">{t.name}</span></> },
    { key: 'workType', label: 'Work Type', width: 120, render: (t) => WORK_TYPE[t.workType] },
    { key: 'priority', label: 'Priority', width: 110, render: (t) => PRIORITY[t.priority].label },
    { key: 'procedure', label: 'Procedure', width: 200, render: (t) => t.procedure?.name },
    { key: 'location', label: 'Location', width: 200, render: (t) => t.location?.name },
    { key: 'asset', label: 'Asset', width: 200, render: (t) => t.asset?.name },
    { key: 'relevantTeams', label: 'Relevant Teams', width: 200, render: (t) => t.relevantTeams.map((r) => r.name).join(', ') },
    { key: 'updatedAt', label: 'Last Updated', sort: 'updatedAt', render: (t) => <OnDay at={t.updatedAt} /> },
  ],
};

function One() {
  const id = useParams().id!;
  return <Loaded<Template> key={id} kind={kind} id={id} icon={Bookmark}>{(record) => <TemplateDetail record={record} />}</Loaded>;
}

export const templateRoutes: RouteObject[] = [
  { path: kind.path, element: <ListPage config={config} />, children: [{ path: ':id', element: <One /> }] },
  // The editor fills the page.
  { path: `${kind.path}/create`, element: <NewTemplate /> },
  { path: `${kind.path}/:id/edit`, element: <EditTemplate /> },
];
