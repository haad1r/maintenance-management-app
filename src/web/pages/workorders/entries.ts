import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, messageOf, refresh } from '../../api';
import { useToast } from '../../ui/toast';

export interface EntryDialogProps<T> {
  workorderId: string;
  /** Left out when adding. */
  entry?: T | undefined;
  onClose(): void;
}

/** Saves and removes one entry under Time & Cost Tracking. */
export function useEntry(workorderId: string, kind: 'time' | 'parts' | 'other', id: string | undefined, onClose: () => void) {
  const client = useQueryClient();
  const toast = useToast();
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState('');
  const path = `/workorders/${workorderId}/${kind}${id ? `/${id}` : ''}`;
  /** Also after a refusal, since someone else may have changed it. */
  const again = () => {
    void refresh(client, 'workorder');
    if (kind === 'parts') void refresh(client, 'part');
  };
  return {
    async send<R>(body: object, done: string | ((answer: R) => string)): Promise<void> {
      try {
        const answer = await api<R>(path, { method: id ? 'PATCH' : 'POST', body });
        toast(typeof done === 'string' ? done : done(answer));
      } finally {
        again();
      }
    },
    removal: (done: string) => ({
      pending: removing,
      error,
      run: async () => {
        setRemoving(true);
        setError('');
        try {
          await api(path, { method: 'DELETE' });
          toast(done);
          onClose();
        } catch (err) {
          setError(messageOf(err));
          setRemoving(false);
        } finally {
          again();
        }
      },
    }),
  };
}
