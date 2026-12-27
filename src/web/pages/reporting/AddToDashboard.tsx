import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { createDashboard, type Dashboard, type DashboardRow, type NewCard, newCard } from '@shared/contracts/dashboard';
import { api } from '../../api';
import { Button, Checkbox, Input, Select } from '../../ui/controls';
import { FormDialog } from '../../ui/form/FormDialog';
import { useDialogForm } from '../../ui/form/useDialogForm';
import { useToast } from '../../ui/toast';

export const useDashboards = () => useQuery({ queryKey: ['dashboards', 'list'], queryFn: () => api<{ items: DashboardRow[] }>('/dashboards') });

const NEW = 'new';
function AddDialog({ card, own, onClose, onAdded }: { card: NewCard; own: DashboardRow[]; onClose(): void; onAdded?: ((d: Dashboard) => void) | undefined }) {
  const client = useQueryClient();
  const toast = useToast();
  const form = useDialogForm({
    start: { to: own[0]?.id ?? NEW, name: card.title, title: '', shared: false },
    toInput: (v) => ({ to: v.to, name: v.name, title: v.to === NEW ? v.title : 'x', shared: v.shared }),
    schema: createDashboard.omit({ cards: true }).extend({ to: createDashboard.shape.title, name: createDashboard.shape.title }),
    send: async ({ to, name, title, shared }) => {
      const body = newCard.parse({ ...card, title: name });
      const d = to === NEW ? await api<Dashboard>('/dashboards', { body: { title, shared, cards: [body] } }) : await api<Dashboard>(`/dashboards/${to}/cards`, { body });
      toast(`Added to ${d.title}.`);
      void client.invalidateQueries({ queryKey: ['dashboards'] });
      onAdded?.(d);
    },
    onDone: onClose,
  });
  const { values: v, errors, set } = form;
  return (
    <FormDialog title="Add to Dashboard" action="Add" form={form} onClose={onClose}>
      <Input label="Title on the dashboard" value={v.name} onChange={(x) => set('name', x)} error={errors.name} />
      <Select label="Dashboard" value={v.to} onChange={(x) => set('to', x)} options={[...own.map((d) => ({ value: d.id, label: d.title })), { value: NEW, label: 'New dashboard' }]} />
      {v.to === NEW && (
        <>
          <Input label="Name of the new dashboard" value={v.title} onChange={(x) => set('title', x)} error={errors.title} />
          <Checkbox label="Everyone here can look at it" checked={v.shared} onChange={(x) => set('shared', x)} />
        </>
      )}
    </FormDialog>
  );
}

/** Keeps a report on a dashboard, with the days and filters it has now. */
export function AddToDashboard({ card, big = false, disabled = false, onAdded }: { card: NewCard; big?: boolean; disabled?: boolean; onAdded?: (d: Dashboard) => void }) {
  const [open, setOpen] = useState(false);
  const { data } = useDashboards();
  return (
    <>
      <Button variant={big ? 'primary' : 'text'} size={big ? 'md' : 'sm'} icon={<Plus size={15} aria-hidden />} disabled={disabled || !data} onClick={() => setOpen(true)}>Add to Dashboard</Button>
      {open && data && <AddDialog card={card} own={data.items.filter((d) => d.mayEdit)} onClose={() => setOpen(false)} onAdded={onAdded} />}
    </>
  );
}
