import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2, WandSparkles } from 'lucide-react';
import { useState } from 'react';
import type { SavedFilter } from '@shared/contracts/savedfilter';
import type { Page } from '@shared/filters';
import { api, messageOf } from '../../api';
import { Button, IconButton, Input } from '../controls';
import { Popover } from '../overlays';
import { useToast } from '../toast';
import type { ListState } from './state';

/** Each person's own named filters for one page. */
export function SavedFilters({ page, state }: { page: string; state: ListState }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [pending, setPending] = useState(false);
  const toast = useToast();
  const client = useQueryClient();
  const queryKey = ['saved-filters', page];
  const { data } = useQuery({ queryKey, queryFn: () => api<Page<SavedFilter>>(`/saved-filters?page=${page}`), enabled: open });
  const run = async (action: () => Promise<unknown>, done: string) => {
    setPending(true);
    try {
      await action();
      await client.invalidateQueries({ queryKey });
      setName('');
      toast(done);
    } catch (err) {
      toast(messageOf(err), 'error');
    } finally {
      setPending(false);
    }
  };
  return (
    <Popover label="My Filters" align="end" open={open} onOpenChange={setOpen} trigger={
      <button type="button" className="inline-flex h-8 max-md:h-10 items-center whitespace-nowrap gap-2.5 rounded border border-line bg-white px-2.5 hover:bg-hover">
        <WandSparkles size={14} className="text-primary" aria-hidden />My Filters
      </button>
    }>
      <ul className="max-h-64 overflow-y-auto py-1">
        {data?.items.map((f) => (
          <li key={f.id} className="flex items-center pr-2 hover:bg-hover">
            <button type="button" className="min-w-0 flex-1 truncate px-4 py-2 max-md:min-h-11 text-left" onClick={() => {
              state.setFilters(f.filters, f.sort);
              setOpen(false);
            }}>{f.name}</button>
            <IconButton label={`Delete ${f.name}`} onClick={() => void run(() => api(`/saved-filters/${f.id}`, { method: 'DELETE' }), 'Filter deleted')}><Trash2 size={15} aria-hidden /></IconButton>
          </li>
        ))}
      </ul>
      {data && !data.items.length && <p className="px-4 pb-3 text-muted">No saved filters yet.</p>}
      {state.filters.length > 0 && (
        <form className="flex flex-col gap-3 border-t border-line p-4" onSubmit={(e) => {
          e.preventDefault();
          if (!pending && name.trim()) void run(() => api('/saved-filters', { body: { name, page, filters: state.filters, sort: state.sort } }), 'Filter saved');
        }}>
          <Input label="Name" value={name} onChange={setName} maxLength={80} />
          <Button type="submit" size="sm" pending={pending} disabled={!name.trim()}>Save Current Filters</Button>
        </form>
      )}
    </Popover>
  );
}
