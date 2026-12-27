import { QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { Permission, RolePreset } from '@shared/permissions';

export class ApiError extends Error {
  constructor(readonly code: string, message: string, readonly fields: Record<string, string> = {}) {
    super(message);
    this.name = 'ApiError';
  }
}

type Body = object | FormData;

type Init = { method?: string; body?: Body; signal?: AbortSignal };

/** Asks the person to sign in again. Answers whether they did. */
type SignInAgain = () => Promise<boolean>;
let signInAgain: SignInAgain | null = null;
let timesRenewed = 0;
export function whenSessionEnds(ask: SignInAgain) {
  signInAgain = ask;
  return () => {
    if (signInAgain === ask) signInAgain = null;
  };
}

/** Sends something, and once more after signing in again if the session had ended. Nothing typed is lost. */
export async function withSession<T>(send: () => Promise<T>): Promise<T> {
  const before = timesRenewed;
  try {
    return await send();
  } catch (err) {
    if (!(err instanceof ApiError) || err.code !== 'unauthenticated') throw err;
    // Another request may have renewed the session while this one was on its way.
    if (timesRenewed === before) {
      if (!(await signInAgain?.())) throw err;
      timesRenewed++;
    }
    return send();
  }
}

/** Calls the server. Paths are relative to /api/v1 unless they start with /api, which also never asks to sign in again. */
export const api = <T>(path: string, init: Init = {}): Promise<T> => (path.startsWith('/api/') ? request<T>(path, init) : withSession(() => request<T>(path, init)));

/** When someone last moved, typed or touched something. */
let lastThere = Date.now();
if (typeof window !== 'undefined') for (const type of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) window.addEventListener(type, () => void (lastThere = Date.now()), { passive: true, capture: true });

/** Where people are signed out after a while: tells the server about someone who only types, and notices when the time is up. */
export function useIdleWatch(minutes: number | null | undefined) {
  useEffect(() => {
    if (!minutes) return;
    let asking = false;
    const timer = setInterval(() => {
      const idle = Date.now() - lastThere;
      if (asking || (idle > 60_000 && idle < minutes * 60_000)) return;
      asking = true;
      api('/me').catch(() => {}).finally(() => (asking = false));
    }, 30_000);
    return () => clearInterval(timer);
  }, [minutes]);
}

async function request<T>(path: string, init: Init): Promise<T> {
  const isForm = init.body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(path.startsWith('/api/') ? path : `/api/v1${path}`, {
      method: init.method ?? (init.body ? 'POST' : 'GET'),
      ...(init.signal ? { signal: init.signal } : {}),
      ...(init.body ? { body: isForm ? (init.body as FormData) : JSON.stringify(init.body) } : {}),
      headers: { ...(init.body && !isForm ? { 'content-type': 'application/json' } : {}), ...(Date.now() - lastThere < 60_000 ? { 'x-hic-active': '1' } : {}) },
    });
  } catch (err) {
    if (init.signal?.aborted) throw err;
    throw new ApiError('offline', 'The app could not be reached. Check your connection and try again.');
  }
  const json = await res.json().catch(() => null);
  if (res.ok) return json as T;
  const error = json?.error;
  throw new ApiError(error?.code ?? 'internal', error?.message ?? 'Something went wrong. Please try again.', error?.fields);
}

export const messageOf = (err: unknown) => (err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');

export const createQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 10_000,
        retry: (count, err) => count < 2 && err instanceof ApiError && (err.code === 'offline' || err.code === 'internal'),
      },
    },
  });

export interface Me {
  user: { id: string; name: string; email: string; image: string | null };
  organization: {
    id: string;
    name: string;
    address: string;
    timeZone: string;
    dateFormat: string;
    currency: string;
    defaultVisibility: 'full' | 'limited';
    logoUrl: string | null;
    colour?: string | null;
    emailFooter?: string;
    idleMinutes?: number | null;
    purchaseOrdersEnabled?: boolean;
    version: number;
  };
  role: { id: string; name: string; preset: RolePreset | null };
  membershipId: string;
  permissions: Permission[];
  visibility: 'full' | 'limited';
  /** A rule sent them an order, so they see those whatever their role. */
  approvesOrders?: boolean;
}

export const useMeQuery = () => useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/me'), staleTime: 60_000 });

/** Only for pages inside the shell, which waits until this has loaded. */
export function useMe(): Me {
  const { data } = useMeQuery();
  if (!data) throw new Error('useMe was used outside the signed-in pages');
  return data;
}

export const useCan = (p: Permission) => useMe().permissions.includes(p);

/** Which cached lists each kind of change affects. Keys start with the collection name. */
const AFFECTS: Record<string, string[]> = {
  workorder: ['workorders', 'requests', 'plans', 'quotes'],
  request: ['requests', 'workorders'],
  asset: ['assets', 'customers', 'workorders', 'requests', 'vendors', 'templates', 'parts', 'meters', 'automations', 'plans'],
  // Work orders say whether their parts are there.
  part: ['parts', 'assets', 'vendors', 'workorders', 'templates', 'purchaseorders'],
  // Being asked to approve one opens the section.
  purchaseorder: ['purchaseorders', 'me'],
  location: ['locations', 'customers', 'assets', 'workorders', 'requests', 'vendors', 'templates', 'parts', 'meters', 'plans'],
  // Procedures show what a meter measures in.
  meter: ['meters', 'procedures', 'workorders', 'choices', 'automations', 'plans'],
  automation: ['automations', 'workorders', 'requests'],
  plan: ['plans', 'workorders'],
  category: ['categories', 'workorders', 'procedures', 'templates', 'plans'],
  procedure: ['procedures', 'workorders', 'templates', 'plans'],
  template: ['templates', 'workorders', 'automations'],
  vendor: ['vendors', 'locations', 'assets', 'workorders', 'templates', 'parts', 'purchaseorders', 'plans'],
  customer: ['customers', 'locations', 'assets', 'workorders', 'portals', 'quotes'],
  quote: ['quotes', 'workorders'],
  rotation: ['rotations', 'workorders'],
  apikey: ['api-keys'],
  webhook: ['webhooks'],
  team: ['teams', 'people', 'workorders', 'assets', 'locations', 'templates', 'conversations', 'parts', 'automations', 'plans'],
  membership: ['people', 'rotations', 'teams', 'me', 'roles', 'workorders', 'requests', 'templates', 'conversations', 'purchaseorders', 'automations', 'plans'],
  conversation: ['conversations'],
  notification: ['notifications'],
  portal: ['portals', 'customers'],
  invite: ['invites', 'emails'],
  role: ['roles', 'people', 'me'],
  // Who sees which work orders, and what counts as overdue, are settings of the organization.
  organization: ['me', 'org', 'workorders', 'conversations', 'purchaseorders'],
};

/** Fetches again whatever a change to this kind of record affects. */
export async function refresh(client: QueryClient, subjectType: string): Promise<void> {
  // Reports and exports can count anything but messages.
  const counted = !['conversation', 'notification', 'portal', 'invite', 'role', 'rotation', 'apikey', 'webhook'].includes(subjectType);
  await Promise.all([...(AFFECTS[subjectType] ?? []), ...(counted ? ['reports'] : [])].map((key) => client.invalidateQueries({ queryKey: [key] })));
}

/** After reading messages only the unread numbers can differ. */
export async function refreshUnreadMessages(client: QueryClient): Promise<void> {
  await client.invalidateQueries({ queryKey: ['conversations'], predicate: (q) => !['messages', 'thread'].includes(q.queryKey[1] as string) });
}

/** One refresh of each kind at a time, and once more for whatever happened during it. Starting over each time would never finish. */
function inTurn(run: (kind: string) => Promise<void>) {
  const again = new Map<string, boolean>();
  return async (kind: string) => {
    if (again.has(kind)) return void again.set(kind, true);
    do {
      again.set(kind, false);
      await run(kind);
    } while (again.get(kind));
    again.delete(kind);
  };
}

/** Keeps open screens current. Anything missed while disconnected is fetched on reconnecting. */
export function useLiveUpdates() {
  const client = useQueryClient();
  useEffect(() => {
    let source: EventSource;
    let timer: ReturnType<typeof setTimeout>;
    let connectedBefore = false;
    let wait = 2_000;
    const update = inTurn((kind) => (kind === 'read' ? refreshUnreadMessages(client) : refresh(client, kind)));
    const connect = () => {
      source = new EventSource('/api/v1/events');
      source.onopen = () => {
        if (connectedBefore) void client.invalidateQueries();
        connectedBefore = true;
        wait = 2_000;
      };
      source.onmessage = (e) => {
        const { type, subjectType } = JSON.parse(e.data) as { type: string; subjectType: string };
        void update(type === 'read' ? type : subjectType);
      };
      // Browsers reconnect by themselves after a lost connection, but not after a refusal, such as an ended session.
      source.onerror = () => {
        if (source.readyState !== 2) return;
        timer = setTimeout(connect, wait);
        wait = Math.min(wait * 2, 30_000);
      };
    };
    connect();
    return () => {
      clearTimeout(timer);
      source.close();
    };
  }, [client]);
}
