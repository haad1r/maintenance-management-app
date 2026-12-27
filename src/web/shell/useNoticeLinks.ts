import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { useMe } from '../api';
import { resumePush } from '../push';

/** Opens what a tapped notice is about, and takes up notices again on a device that had them before signing out. */
export function useNoticeLinks() {
  const { user } = useMe();
  const navigate = useNavigate();
  const go = useRef(navigate);
  go.current = navigate;
  useEffect(() => {
    // Without it the app works as before.
    void resumePush(user.id).catch(() => {});
  }, [user.id]);
  useEffect(() => {
    const worker = 'serviceWorker' in navigator ? navigator.serviceWorker : null;
    const open = (e: MessageEvent) => {
      const { type, path } = (e.data ?? {}) as { type?: string; path?: string };
      if (type !== 'open' || !path?.startsWith('/')) return;
      e.ports[0]?.postMessage('heard');
      void go.current(path);
    };
    worker?.addEventListener('message', open);
    worker?.startMessages();
    return () => worker?.removeEventListener('message', open);
  }, []);
}
