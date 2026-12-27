import '@testing-library/jest-dom/vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, configure, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';
import { afterEach, vi } from 'vitest';
import { ROLE_PRESETS, type Permission, type RolePreset } from '../../src/shared/permissions';
import { createQueryClient } from '../../src/web/api';
import { ToastProvider } from '../../src/web/ui/toast';

// Screens draw slowly while every test file runs at once.
configure({ asyncUtilTimeout: 4000 });

// jsdom lacks a few browser features that menus and lists rely on.
Element.prototype.scrollIntoView ??= () => {};
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => {};
Element.prototype.releasePointerCapture ??= () => {};
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
class FakeEventSource {
  static last: FakeEventSource | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = 1;
  constructor(readonly url: string) {
    FakeEventSource.last = this;
  }
  close() {}
}
globalThis.EventSource = FakeEventSource as unknown as typeof EventSource;
/** Delivers a live event to the page, as the server would. */
export const liveSource = () => FakeEventSource.last;
/** What a browser does when the server answers with an error: it gives up for good. */
export const loseLive = () => {
  FakeEventSource.last!.readyState = 2;
  FakeEventSource.last!.onerror?.();
};
export const sendLive = (e: object) => FakeEventSource.last?.onmessage?.({ data: JSON.stringify(e) });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

export interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: any;
}
type Handler = (call: Call) => unknown;
/** A failure in the server's own format. */
export class Fail {
  constructor(readonly status: number, readonly code: string, readonly message = code, readonly fields?: Record<string, string>) {}
}

export const meAs = (preset: RolePreset, permissions: Permission[] = ROLE_PRESETS[preset].permissions) => ({
  user: { id: 'u1', name: 'Sam Sample', email: 'sam@example.com', image: null },
  organization: { id: 'o1', name: 'Harbor Islamic Center', timeZone: 'America/New_York', dateFormat: 'MM/DD/YYYY', currency: 'USD', logoUrl: null },
  role: { id: 'r1', name: ROLE_PRESETS[preset].name, preset },
  membershipId: 'm1',
  permissions,
  visibility: 'full',
});

/** Answers requests from `handlers`, keyed like `GET /assets/:id`, and records every call. */
export function stubServer(handlers: Record<string, Handler | object>): Call[] {
  const calls: Call[] = [];
  const all: Record<string, Handler | object> = { 'GET /me': meAs('administrator'), 'GET /workorders/unread-count': { count: 0 }, 'GET /conversations/unread-count': { count: 0 }, 'GET /notifications/unread-count': { count: 0 }, ...handlers };
  const answerFor = async (input: string, init: RequestInit = {}) => {
    const url = new URL(input, 'http://localhost');
    const method = init.method ?? 'GET';
    if (!url.pathname.startsWith('/api/')) throw new Error(`This is not an address of the server: ${url.pathname}`);
    const path = url.pathname.replace('/api/v1', '');
    const call: Call = { method, path, query: url.searchParams, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body };
    calls.push(call);
    const key = Object.keys(all).find((k) => {
      const [m, pattern] = k.split(' ') as [string, string];
      return m === method && new RegExp(`^${pattern.replace(/:\w+/g, '[^/]+')}$`).test(path);
    });
    const exact = all[`${method} ${path}`] ?? (key ? all[key] : undefined);
    const answer = exact === undefined ? new Fail(404, 'not_found', `No stub for ${method} ${path}`) : await (typeof exact === 'function' ? exact(call) : exact);
    if (answer instanceof Fail) {
      const { status, code, message, fields } = answer;
      return new Response(JSON.stringify({ error: { code, message, fields } }), { status, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  vi.stubGlobal('fetch', answerFor);
  // Uploads use the older request type because it reports progress.
  vi.stubGlobal('XMLHttpRequest', class {
    upload: { onprogress?: (e: object) => void } = {};
    status = 0;
    responseText = '';
    onload?: () => void;
    onabort?: () => void;
    private target = '';
    open(_method: string, url: string) {
      this.target = url;
    }
    abort() {
      this.onabort?.();
    }
    async send(body: FormData) {
      this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 2 });
      const res = await answerFor(this.target, { method: 'POST', body });
      this.status = res.status;
      this.responseText = await res.text();
      this.onload?.();
    }
  });
  return calls;
}

export function renderRoutes(routes: RouteObject[], path = '/') {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const view = render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { ...view, router, user: userEvent.setup() };
}
