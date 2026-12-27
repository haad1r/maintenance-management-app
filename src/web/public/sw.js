// Shows notices while the app is closed, and a page for when there is no connection.
// Nothing is stored: every page, file and answer comes from the server, so an update is never hidden by an old copy.

const OFFLINE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>No connection</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font:16px/1.5 system-ui,sans-serif;color:#1f2937;background:#fff;text-align:center}main{padding:24px;max-width:22rem}h1{font-size:22px}button{font:inherit;font-weight:600;color:#fff;background:#007d3c;border:0;border-radius:4px;padding:10px 20px}</style></head>
<body><main><h1>No connection</h1><p>The app cannot be reached. Check your internet connection. What you saved before is safe.</p><button onclick="location.reload()">Try Again</button></main></body></html>`;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  // Only whole pages. Files that were opened in a tab say themselves what went wrong.
  if (event.request.mode !== 'navigate' || new URL(event.request.url).pathname.startsWith('/api/')) return;
  event.respondWith(fetch(event.request).catch(() => new Response(OFFLINE, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8' } })));
});

/** Only pages of this app. */
const pathOf = (path) => {
  const url = new URL(typeof path === 'string' ? path : '/', self.location.origin);
  return url.origin === self.location.origin ? url.pathname + url.search : '/';
};

self.addEventListener('push', (event) => {
  let message = {};
  try {
    message = event.data.json();
  } catch {
    // Something must be shown for every message, or the browser shows words of its own.
  }
  event.waitUntil(
    self.registration.showNotification(message.title || 'There is something new', {
      body: message.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      ...(message.tag ? { tag: message.tag, renotify: true } : {}),
      data: { path: pathOf(message.path) },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = pathOf(event.notification.data && event.notification.data.path);
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // A window that is open already may hold something half written, so the app itself goes there and can ask first.
      const [client] = open;
      if (!client) return self.clients.openWindow(path);
      await client.focus();
      // A page without the app around it, such as one for printing, does not answer.
      const heard = await new Promise((tell) => {
        const line = new MessageChannel();
        line.port1.onmessage = () => tell(true);
        setTimeout(() => tell(false), 1500);
        client.postMessage({ type: 'open', path }, [line.port2]);
      });
      if (!heard) await self.clients.openWindow(path);
    })(),
  );
});
