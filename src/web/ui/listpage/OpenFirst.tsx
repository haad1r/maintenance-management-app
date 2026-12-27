import { useContext, useEffect, useRef } from 'react';
import { type To, UNSAFE_DataRouterContext as RouterContext, useLocation, useNavigate } from 'react-router';
import { usePhone } from '../usePhone';

/** Opens the first record of a list by itself, unless another page has been asked for that is not drawn yet. */
export function OpenFirst({ to, state }: { to: To; state?: object }) {
  const router = useContext(RouterContext)?.router;
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const opened = useRef(false);
  // There the list is a page of its own, and opening something would hide it.
  const phone = usePhone();
  useEffect(() => {
    const now = router?.state;
    if (phone || opened.current || (now && (now.location.pathname !== pathname || now.navigation.state !== 'idle'))) return;
    opened.current = true;
    void navigate(to, { replace: true, state });
  });
  return null;
}
