import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useMe, whenSessionEnds } from '../api';
import { SignInForm } from '../pages/auth/SignInForm';
import { resumePush } from '../push';
import { Button } from '../ui/controls';
import { Dialog } from '../ui/overlays';

/** Asks for the password when the session has ended, then lets whatever was being sent go on. */
export function SessionKeeper() {
  const me = useMe();
  const client = useQueryClient();
  // Where people are signed out after a while, the next one at this computer may be someone else.
  const shared = !!me.organization.idleMinutes;
  const [asking, setAsking] = useState(false);
  const waiting = useRef<((signedIn: boolean) => void)[]>([]);
  const answer = (signedIn: boolean) => {
    setAsking(false);
    for (const tell of waiting.current.splice(0)) tell(signedIn);
  };
  useEffect(() => {
    const stop = whenSessionEnds(() => new Promise((tell) => {
      waiting.current.push(tell);
      setAsking(true);
    }));
    return () => {
      stop();
      for (const tell of waiting.current.splice(0)) tell(false);
    };
  }, []);
  return (
    <Dialog open={asking} onClose={() => answer(false)} covering={shared} title="Sign in again" description="You were signed out. Nothing you typed has been lost.">
      <SignInForm email={me.user.email} onDone={() => {
        answer(true);
        void client.invalidateQueries();
        // The notices on this device ended with the session.
        void resumePush(me.user.id).catch(() => {});
      }} />
      {shared && <Button variant="text" onClick={() => window.location.assign('/signin')}>Sign in as someone else</Button>}
    </Dialog>
  );
}
