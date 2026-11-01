// Service worker for the installable apps. It only keeps the app shell (pages, scripts, styles, icons) so
// the apps open quickly and show a friendly page when there is no connection. Business data (/api, /pay,
// /uploads) always comes from the server and is never cached.
const VERSION = 'cg-v24-bakewise-font';
const SHELL = ['/', '/dashboard', '/shop', '/portal', '/offline.html', '/app.js', '/app.css', '/shop.js', '/shop.css', '/portal.js', '/site.css',
  '/icons/staff-192.png', '/icons/shop-192.png', '/icons/portal-192.png', '/brand/bakewise-mark.svg', '/brand/fonts/bricolage-grotesque.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (/^\/(api|workflows|privacy|preferences\.html|privacy\.html|pay|uploads|health|healthz|webhooks|integration|\.well-known)(\/|$)/.test(url.pathname)) return;
  // Network first, so pages and scripts always match the server after an update; the cached copy
  // (or the offline page) only when there is no connection.
  e.respondWith(fetch(req).then(res => { put(req, res.clone()); return res; })
    .catch(() => caches.match(req, { ignoreSearch: req.mode === 'navigate' })
      .then(r => r || (req.mode === 'navigate' ? caches.match('/offline.html') : Response.error()))));
});
function put(req, res) {
  if (res.ok && res.type === 'basic'&&!/no-store|private/i.test(res.headers.get('Cache-Control')||'')) caches.open(VERSION).then(c => c.put(req, res)).catch(() => {});
}
