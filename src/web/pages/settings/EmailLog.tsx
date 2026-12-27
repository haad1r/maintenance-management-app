import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Mail } from 'lucide-react';
import type { EmailLogEntry } from '@shared/contracts/people';
import { api, messageOf } from '../../api';
import { useFormat } from '../../format';
import { Button } from '../../ui/controls';
import { EmptyState, ErrorState, Skeleton } from '../../ui/display';
import { LoadMore } from '../../ui/LoadMore';
import { useToast } from '../../ui/toast';
import { usePages } from '../../ui/usePages';

const STATUS: Record<EmailLogEntry['status'], string> = { kept: 'Not sent', waiting: 'Waiting', sent: 'Sent', failed: 'Failed', held: 'Held back' };

function Status({ email: m }: { email: EmailLogEntry }) {
  const { dateTime } = useFormat();
  const note = {
    kept: 'No email account was connected',
    waiting: m.attempts && m.nextAt ? `Trying again ${dateTime(m.nextAt)}` : 'It goes out in a moment',
    sent: m.sentAt ? dateTime(m.sentAt) : '',
    failed: '',
    held: '',
  }[m.status];
  return (
    <>
      <span className={m.status === 'failed' ? 'font-medium text-danger' : 'font-medium'}>{STATUS[m.status]}</span>
      {note && <span className="block text-muted">{note}</span>}
      {m.error && <span className="block wrap-anywhere text-muted">{m.error}</span>}
    </>
  );
}

function SendAgain({ email }: { email: EmailLogEntry }) {
  const toast = useToast();
  const queries = useQueryClient();
  const again = useMutation({
    mutationFn: () => api(`/emails/${email.id}/again`, { method: 'POST' }),
    onSuccess: () => {
      toast('The email is sent again');
      void queries.invalidateQueries({ queryKey: ['emails'] });
    },
    onError: (err) => toast(messageOf(err), 'error'),
  });
  return <Button variant="outline" size="sm" pending={again.isPending} onClick={() => again.mutate()} aria-label={`Send Again to ${email.to}: ${email.subject}`}>Send Again</Button>;
}

export function EmailLog() {
  const { dateTime } = useFormat();
  const list = usePages<EmailLogEntry>(['emails'], '/emails', {}, 50);
  const sending = (list.data?.pages[0] as { sending?: boolean } | undefined)?.sending ?? false;
  const head = 'h-12 border-b border-line px-4 font-medium text-muted';
  return (
    <div role="region" aria-label="Emails" tabIndex={0} className="flex h-full flex-col gap-4 overflow-y-auto p-4">
      <h1 className="text-[32px] leading-10 font-bold">Email Log</h1>
      <p className="max-w-3xl text-muted">
        Every email the app has prepared. {list.data && !sending && 'No email account is connected, so nothing is sent. What is written until then is not sent later either. '}
        Private messages and links that let their reader in are not shown here.
      </p>
      {!list.data ? (list.error ? <ErrorState error={list.error} onRetry={() => void list.refetch()} /> : <Skeleton />) : !list.items.length ? <EmptyState icon={Mail} title="No emails yet." /> : (
        <>
          <div tabIndex={0} className="rounded border border-line max-md:shrink-0 max-md:overflow-x-auto">
            <table aria-label="Emails" className="w-full max-md:min-w-[940px] table-fixed border-separate border-spacing-0 text-left [&_tbody_tr:last-child_td]:border-b-0">
              <thead><tr><th scope="col" className={`${head} w-[190px]`}>Prepared</th><th scope="col" className={`${head} w-[240px]`}>To</th><th scope="col" className={head}>Message</th><th scope="col" className={`${head} w-[240px]`}>Status</th></tr></thead>
              <tbody>
                {list.items.map((m) => (
                  <tr key={m.id} className="*:border-b *:border-line *:px-4 *:py-3 *:align-top">
                    <td>{dateTime(m.createdAt)}</td>
                    <td className="wrap-anywhere">{m.to}</td>
                    <td className="wrap-anywhere"><span className="font-medium">{m.subject}</span><span className="block whitespace-pre-line text-muted">{m.text ?? 'Private, so not shown here'}</span></td>
                    <td>
                      <Status email={m} />
                      {sending && (m.status === 'failed' || m.status === 'held') && <div className="mt-2"><SendAgain email={m} /></div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <LoadMore list={list} />
        </>
      )}
    </div>
  );
}
