import { Tag, Trash2 } from 'lucide-react';
import { RadioGroup } from 'radix-ui';
import { useState } from 'react';
import { type RouteObject, useNavigate, useParams } from 'react-router';
import { CATEGORY_ICONS, type Category, createCategory } from '@shared/contracts/category';
import type { FileRef } from '@shared/contracts/common';
import { api } from '../../api';
import { categoryIcons } from '../../ui/categoryIcons';
import { cx } from '../../ui/cx';
import { DeleteDialog } from '../../ui/detail/DeleteDialog';
import { CreatedBy, Detail, Loaded } from '../../ui/detail/Detail';
import { type Kind, useMay, useSaved } from '../../ui/detail/record';
import { WorkOrderHistory } from '../../ui/detail/WorkOrderHistory';
import { colourClass, IconTile } from '../../ui/display';
import { ColourPicker } from '../../ui/form/fields';
import { RecordForm } from '../../ui/form/RecordForm';
import { TitleInput } from '../../ui/form/TitleInput';
import { useRecordForm } from '../../ui/form/useRecordForm';
import { type ListConfig, ListPage } from '../../ui/listpage/ListPage';
import { useKeepList } from '../../ui/listpage/state';
import { FilePicker } from '../../ui/pickers/FilePicker';

const kind: Kind = { entity: 'category', name: 'Category', path: '/tags', resource: 'categories' };

const config: ListConfig<Category> = {
  title: 'Categories',
  noun: 'categories',
  path: kind.path,
  resource: kind.resource,
  icon: Tag,
  create: { label: 'New Category', needs: 'category.create' },
  plain: true,
  filters: [],
  sorts: [{ value: 'name', label: 'Name' }],
  row: (c) => <><IconTile icon={categoryIcons[c.icon]} colour={c.colour} src={c.pictureUrl} /><span className="min-w-0 flex-1 truncate">{c.name}</span></>,
};

function CategoryDetail({ record }: { record: Category }) {
  const may = useMay();
  const [deleting, setDeleting] = useState(false);
  return (
    <Detail
      title={record.name}
      editPath={may('category', 'edit', record) ? `/tags/${record.id}/edit` : undefined}
      menu={may('category', 'delete', record) ? [{ label: 'Delete', danger: true, icon: <Trash2 size={16} aria-hidden />, onSelect: () => setDeleting(true) }] : []}
    >
      <CreatedBy record={record} />
      <WorkOrderHistory subject="category" id={record.id} />
      <DeleteDialog kind={kind} record={record} open={deleting} onClose={() => setDeleting(false)} />
    </Detail>
  );
}

/** A category has at most one picture, which the server describes by its address alone. */
const pictureOf = (c?: Category): FileRef[] =>
  c?.pictureId ? [{ id: c.pictureId, name: 'Picture', type: 'image/*', size: 0, url: c.pictureUrl!, thumbnailUrl: c.pictureUrl }] : [];
const valuesOf = (c?: Category) => ({ name: c?.name ?? '', icon: c?.icon ?? 'tag', colour: c?.colour ?? 'blue', picture: pictureOf(c) });

function CategoryForm({ record }: { record?: Category }) {
  const navigate = useNavigate();
  const keep = useKeepList();
  const form = useRecordForm({
    start: valuesOf(record),
    version: record?.version,
    labels: { name: 'Name', icon: 'Icon', colour: 'Color', picture: 'Picture' },
    toInput: ({ picture, ...rest }) => ({ ...rest, pictureId: picture[0]?.id ?? null }),
    schema: createCategory,
    save: (body) => api<Category>(record ? `/categories/${record.id}` : '/categories', { method: record ? 'PATCH' : 'POST', body }),
    latest: async () => {
      const c = await api<Category>(`/categories/${record!.id}`);
      return { values: valuesOf(c), version: c.version };
    },
    onSaved: useSaved(kind, !record),
  });
  const { values: v, set, errors: e } = form;
  return (
    <RecordForm form={form} title={record ? 'Edit Category' : 'New Category'} action={record ? 'Update' : 'Create'} back={!!record} onCancel={() => void navigate(keep(record ? `/tags/${record.id}` : '/tags'))}>
      <TitleInput label="Name" placeholder="Enter Category Name" autoFocus={!record} value={v.name} onChange={(x) => set('name', x)} error={e.name} />
      <div className="flex flex-col gap-2">
        <span className="font-semibold">Icon</span>
        <RadioGroup.Root aria-label="Icon" value={v.icon} onValueChange={(x) => set('icon', x as Category['icon'])} className="flex flex-wrap gap-2">
          {CATEGORY_ICONS.map((name) => {
            const Icon = categoryIcons[name];
            return (
              <RadioGroup.Item key={name} value={name} aria-label={name.replace(/-2$/, '').replaceAll('-', ' ')} className={cx('flex size-10 items-center justify-center rounded border', name === v.icon ? cx('border-2 border-current', colourClass(v.colour)) : 'border-line text-muted hover:bg-hover')}>
                <Icon size={18} aria-hidden />
              </RadioGroup.Item>
            );
          })}
        </RadioGroup.Root>
      </div>
      <ColourPicker label="Color" value={v.colour} onChange={(x) => set('colour', x)} />
      <div className="flex flex-col gap-2">
        <FilePicker label="Picture" kind="pictures" value={v.picture} error={e.pictureId}
          onChange={(x) => set('picture', (old) => (typeof x === 'function' ? x(old) : x).slice(-1))} />
        <p className="text-muted">A picture is shown in place of the icon.</p>
      </div>
    </RecordForm>
  );
}

function One({ edit = false }: { edit?: boolean }) {
  const id = useParams().id!;
  return <Loaded<Category> key={id} editing={edit} kind={kind} id={id} icon={Tag}>{(record) => (edit ? <CategoryForm record={record} /> : <CategoryDetail record={record} />)}</Loaded>;
}

export const categoryRoutes: RouteObject = {
  path: kind.path,
  element: <ListPage key={kind.path} config={config} />,
  children: [{ path: 'create', element: <CategoryForm /> }, { path: ':id', element: <One /> }, { path: ':id/edit', element: <One edit /> }],
};
