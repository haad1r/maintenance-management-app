import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { PushState } from '@shared/contracts/push';
import { api, ApiError, messageOf, useMe } from '../../api';
import { isOnHere, pushSupport, switchOff, switchOn } from '../../push';
import { Button } from '../../ui/controls';
import { useToast } from '../../ui/toast';

const KEY = ['push'];
export const usePush = () => useQuery({ queryKey: KEY, queryFn: () => api<PushState>('/push') });

const WHY = {
  insecure: 'Notices on this device need an address that starts with https://.',
  'install-first': 'On an iPhone or iPad, first add this app to the home screen: open it in Safari, tap Share, then Add to Home Screen. Open it from there and come back to this page.',
  none: 'This browser cannot show notices while the app is closed.',
};

/** Switches notices on and off for the phone or computer in front of the reader. */
export function PhoneNotices() {
  const me = useMe();
  const client = useQueryClient();
  const toast = useToast();
  const { data } = usePush();
  const [on, setOn] = useState<boolean | null>(null);
  const [pending, setPending] = useState(false);
  const support = pushSupport();
  useEffect(() => {
    if (support === 'ready') void isOnHere(me.user.id).then(setOn, () => setOn(false));
  }, [support, me.user.id]);
  if (!data?.publicKey) return null;

  const run = async () => {
    setPending(true);
    try {
      const state = on ? await switchOff() : await switchOn(me.user.id, data.publicKey!);
      if (state) {
        client.setQueryData(KEY, state);
        setOn(!on);
        toast(on ? 'This device gets no more notices' : 'This device now gets notices');
      } else toast('Notices are not allowed. Allow them for this website in your browser’s settings.', 'error');
    } catch (err) {
      toast(err instanceof ApiError ? messageOf(err) : 'The browser could not switch notices on. Try again later.', 'error');
    }
    setPending(false);
  };
  return (
    <section aria-label="Notices on this device" className="flex max-w-3xl flex-wrap items-center gap-4 rounded border border-line p-4">
      <BellRing size={20} className="shrink-0 text-primary" aria-hidden />
      <div className="min-w-0 flex-1 basis-56">
        <h2 className="font-semibold">Notices on this device</h2>
        <p className="text-muted">{support !== 'ready' ? WHY[support] : on ? 'This device tells you what is new, also while the app is closed. That ends when you sign out.' : 'Be told on this phone or computer, also while the app is closed.'}</p>
      </div>
      {support === 'ready' && on !== null && <Button variant="outline" pending={pending} onClick={() => void run()}>{on ? 'Switch Off' : 'Switch On'}</Button>}
    </section>
  );
}
