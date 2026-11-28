// agent-plane service worker: app-shell cache + push notifications.
const CACHE = 'agent-plane-v2';

self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.pathname.startsWith('/ws') || url.pathname.startsWith('/api') || url.pathname.startsWith('/pair') || url.pathname.startsWith('/uploads')) return;
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request).then((r) => r || caches.match('/')))
  );
});

// ---- Push ----
self.addEventListener('push', (e) => {
  let p = {};
  try { p = e.data ? e.data.json() : {}; } catch { p = { title: 'agent-plane', body: e.data ? e.data.text() : '' }; }
  const options = {
    body: p.body || '',
    tag: p.tag,
    renotify: !!p.renotify,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    data: { url: p.url || '/', ...(p.data || {}) },
    actions: Array.isArray(p.actions) ? p.actions.slice(0, 2) : [],
    requireInteraction: Array.isArray(p.actions) && p.actions.length > 0,
  };
  e.waitUntil(self.registration.showNotification(p.title || 'agent-plane', options));
});

async function openUrl(url) {
  const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const target = new URL(url, self.location.origin).href;
  for (const c of all) {
    if (new URL(c.url).origin === self.location.origin) {
      await c.focus();
      if ('navigate' in c) return c.navigate(target).catch(() => c.postMessage({ type: 'open', url }));
      c.postMessage({ type: 'open', url });
      return;
    }
  }
  return self.clients.openWindow(target);
}

async function respond(n, decision) {
  const d = n.data || {};
  let title = decision === 'deny' ? 'Denied' : 'Allowed';
  try {
    const r = await fetch('/api/push/respond', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ threadId: d.threadId, approvalId: d.approvalId, decision, actionToken: d.actionToken }),
    });
    if (r.status === 409) title = 'Already handled';
    else if (!r.ok) title = 'Could not reach your Mac';
  } catch {
    title = 'Could not reach your Mac';
  }
  await self.registration.showNotification(title, {
    body: n.body, tag: n.tag, icon: '/icon-192.png', badge: '/icon-192.png', data: { url: d.url || '/' },
  });
}

self.addEventListener('notificationclick', (e) => {
  const n = e.notification;
  n.close();
  if (e.action === 'allow' || e.action === 'deny') { e.waitUntil(respond(n, e.action)); return; }
  e.waitUntil(openUrl((n.data && n.data.url) || '/'));
});
