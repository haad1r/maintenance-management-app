import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Link2 } from 'lucide-react';
import { useState } from 'react';
import { type Share, sharePath } from '@shared/contracts/share';
import { api, ApiError, messageOf, refresh } from '../../api';
import { Button, Checkbox, Input } from '../../ui/controls';
import { ErrorState, Skeleton } from '../../ui/display';
import { Dialog } from '../../ui/overlays';
import { useToast } from '../../ui/toast';

function Settings({ workorderId, share, onChanged }: { workorderId: string; share: Share | null; onChanged(share: Share | null): void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [canUpdate, setCanUpdate] = useState(share?.canUpdate ?? true);
  const [expiresOn, setExpiresOn] = useState(share?.expiresOn ?? '');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const isChanged = !share || share.canUpdate !== canUpdate || (share.expiresOn ?? '') !== expiresOn;
  const address = share && window.location.origin + sharePath(share.token);
  const run = async (action: () => Promise<Share | null>, done: string) => {
    setPending(true);
    setError('');
    try {
      onChanged(await action());
      toast(done);
      void refresh(client, 'workorder');
    } catch (err) {
      const about = err instanceof ApiError ? err.fields?.expiresOn : undefined;
      if (about) setError(about);
      else toast(messageOf(err), 'error');
    } finally {
      setPending(false);
    }
  };
  const save = () => run(async () => (await api<{ share: Share }>(`/workorders/${workorderId}/share`, { method: 'PUT', body: { canUpdate, expiresOn: expiresOn || null } })).share, share ? 'Saved' : 'Link created');
  const stop = () => run(() => api(`/workorders/${workorderId}/share`, { method: 'DELETE' }).then(() => null), 'The link does not work any more');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address!);
      toast('Link copied');
    } catch {
      toast('The link could not be copied. Select it and copy it yourself.', 'error');
    }
  };
  return (
    <>
      {address && (
        <div className="flex flex-col gap-3">
          {share.expired && <p className="rounded bg-warn-tint p-3">This link has run out. Choose a later last day to make it work again.</p>}
          <Input label="Link" readOnly value={address} onChange={() => {}} onFocus={(e) => e.target.select()} />
          <div className="flex gap-2">
            <Button variant="outline" size="sm" icon={<Link2 size={15} aria-hidden />} onClick={() => void copy()}>Copy Link</Button>
            <a href={address} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 px-3 font-semibold text-accent hover:underline"><ExternalLink size={15} aria-hidden />Open</a>
          </div>
        </div>
      )}
      <Checkbox label="They can also comment, add pictures, and set the work to In Progress or On Hold" checked={canUpdate} onChange={setCanUpdate} />
      <Input type="date" label="Last day" hint="Leave empty for a link that keeps working until you stop it." max="9999-12-31" value={expiresOn} onChange={setExpiresOn} error={error || undefined} />
      <div className="flex items-center justify-end gap-3 pt-2">
        {share && <Button variant="text" className="mr-auto text-danger" pending={pending} onClick={() => void stop()}>Stop Sharing</Button>}
        <Button pending={pending} disabled={!isChanged} onClick={() => void save()}>{share ? 'Save' : 'Create Link'}</Button>
      </div>
    </>
  );
}

/** Shows this one work order to someone without an account, such as a contractor. */
export function ShareDialog({ workorderId, onClose }: { workorderId: string; onClose(): void }) {
  const client = useQueryClient();
  const key = ['workorders', 'share', workorderId];
  const { data, error, refetch } = useQuery({ queryKey: key, queryFn: () => api<{ share: Share | null }>(`/workorders/${workorderId}/share`) });
  return (
    <Dialog open onClose={onClose} title="Share Externally" description="Anyone with the link can see this work order without signing in: its description, place, dates, pictures, files and procedure. They do not see the history, or comments that you do not send out.">
      {!data ? (error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton rows={2} />) : (
        <Settings key={data.share?.token ?? ''} workorderId={workorderId} share={data.share} onChanged={(share) => client.setQueryData(key, { share })} />
      )}
    </Dialog>
  );
}
