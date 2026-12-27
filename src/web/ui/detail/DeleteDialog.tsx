import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, messageOf, refresh } from '../../api';
import { Button, RadioGroup } from '../controls';
import { useKeepList } from '../listpage/state';
import { Dialog } from '../overlays';
import { useToast } from '../toast';
import type { Kind } from './record';

interface Props {
  kind: Kind;
  record: { id: string; name: string };
  open: boolean;
  onClose(): void;
  /** For records that can hold others: how many are inside, and what they are called. */
  inside?: { count: number; noun: string };
  description?: string;
}
export function DeleteDialog({ kind, record, open, onClose, inside, description }: Props) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const keep = useKeepList();
  const toast = useToast();
  const [children, setChildren] = useState<'reparent' | 'delete'>('reparent');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const asks = !!inside?.count;
  const remove = async () => {
    setPending(true);
    setError('');
    try {
      await api(`/${kind.resource}/${record.id}`, { method: 'DELETE', body: asks ? { children } : {} });
      onClose();
      // Leave first, so the page does not ask for what was just deleted.
      await navigate(keep(kind.path), { replace: true });
      client.removeQueries({ queryKey: [kind.resource, 'one', record.id] });
      refresh(client, kind.entity);
      toast(`${kind.name} deleted`);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setPending(false);
    }
  };
  return (
    <Dialog open={open} onClose={onClose} title={`Delete ${record.name}?`} description={description ?? 'Work orders that already use it keep its name.'} footer={
      <>
        <Button variant="text" onClick={onClose}>Cancel</Button>
        <Button variant="danger" pending={pending} onClick={() => void remove()}>Delete</Button>
      </>
    }>
      {asks && (
        <RadioGroup<'reparent' | 'delete'> label={`What happens to the ${inside!.noun}`} value={children} onChange={setChildren} options={[
          { value: 'reparent', label: `Move its ${inside!.count} ${inside!.noun} up one level` },
          { value: 'delete', label: `Delete its ${inside!.noun} too` },
        ]} />
      )}
      {error && <p role="alert" className="text-danger">{error}</p>}
    </Dialog>
  );
}
