import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { NotificationSetting, NotificationType } from '@shared/contracts/notification';
import { api, messageOf } from '../../api';
import { Checkbox } from '../../ui/controls';
import { ErrorState, Skeleton } from '../../ui/display';
import { useToast } from '../../ui/toast';
import { PhoneNotices, usePush } from './PhoneNotices';

const WHEN: Record<NotificationType, string> = {
  assigned: 'Work is assigned to me',
  mentioned: 'Someone mentions me',
  commented: 'Comments on my work orders',
  status_changed: 'The status of my work orders changes',
  due_soon: 'My work is due soon',
  overdue: 'My work is overdue',
  request_new: 'New requests',
  request_approved: 'My requests are approved',
  request_declined: 'My requests are declined',
  message: 'New messages',
  low_stock: 'Parts I look after are running low',
  order_approval: 'A purchase order waits for my approval',
  order_approved: 'My purchase order is approved',
  order_rejected: 'My purchase order is rejected',
  quote_approved: 'A customer approves my quote',
  quote_denied: 'A customer denies my quote',
  automation: 'An automation sends me a message',
};
/** Apart from the notices themselves, whose live updates would undo a change that is still being saved. */
const KEY = ['notification-settings'];

export function NotificationSettings() {
  const client = useQueryClient();
  const toast = useToast();
  const push = usePush();
  const onPhone = (push.data?.devices ?? 0) > 0;
  const { data, error, refetch } = useQuery({ queryKey: KEY, queryFn: () => api<{ items: NotificationSetting[] }>('/notifications/settings') });
  const change = async (next: NotificationSetting) => {
    const show = (s: NotificationSetting) => client.setQueryData<{ items: NotificationSetting[] }>(KEY, (old) => old && { items: old.items.map((i) => (i.type === s.type ? s : i)) });
    const before = data!.items.find((i) => i.type === next.type)!;
    show(next);
    try {
      await api('/notifications/settings', { method: 'PUT', body: next });
    } catch (err) {
      show(before);
      toast(messageOf(err), 'error');
    }
  };
  const head = 'h-12 border-b border-line px-4 font-medium text-muted';
  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-4">
      <h1 className="text-[32px] leading-10 font-bold">Notifications</h1>
      <p className="max-w-3xl text-muted">Choose what you are told about, behind the bell, by email and on your phone. Emails are only prepared, not sent, until an email account is connected.</p>
      <PhoneNotices />
      {!data ? (error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />) : (
        <div className="max-w-3xl rounded border border-line">
          <table aria-label="Notifications" className="w-full border-separate border-spacing-0 text-left [&_tbody_tr:last-child>*]:border-b-0">
            <thead><tr><th scope="col" className={head}>When</th><th scope="col" className={`${head} w-28`}>In the app</th><th scope="col" className={`${head} w-28`}>By email</th>{onPhone && <th scope="col" className={`${head} w-28`}>On my phone</th>}</tr></thead>
            <tbody>
              {data.items.map((s) => (
                <tr key={s.type} className="*:border-b *:border-line *:px-4 *:py-3">
                  <th scope="row" className="font-normal">{WHEN[s.type]}</th>
                  <td><Checkbox hideLabel label={`${WHEN[s.type]}, in the app`} checked={s.app} onChange={(app) => void change({ ...s, app })} /></td>
                  <td><Checkbox hideLabel label={`${WHEN[s.type]}, by email`} checked={s.email} onChange={(email) => void change({ ...s, email })} /></td>
                  {onPhone && <td><Checkbox hideLabel label={`${WHEN[s.type]}, on my phone`} checked={s.push} onChange={(on) => void change({ ...s, push: on })} /></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
