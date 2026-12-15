// Classic service worker for imported art and the requesting page's temporary preloads.
// Keep these three lines in sync with public/js/assetCache.js (that module documents why this file is not a module).
const IMPORTED_ASSET_CACHE = 'sp-imported-assets-v1';
const IMPORTED_ASSET_CACHE_PREFIX = 'sp-imported-assets-';
const IMPORTED_ASSET_PATH = /^\/(?:assets|fonts|media)\/~[0-9a-f]{16}\//;
const SESSION_PREFIX = 'sp-session-art-v1-';
const SESSION_PATH = /^\/(?:assets|fonts|media)\/[^/]/;

// Client IDs are assigned by the browser, never supplied by a page. Recover orphaned caches after a crash
// without touching another live tab or the permanent import cache. Snapshot names before enumerating clients.
async function pruneSessions() {
  const names = (await caches.keys()).filter(name => name.startsWith(SESSION_PREFIX));
  if (!names.length) return;
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const live = new Set(clients.map(client => SESSION_PREFIX + client.id));
  await Promise.all(names.filter(name => !live.has(name)).map(name => caches.delete(name)));
}

self.addEventListener('message', event => {
  if (event.source?.type !== 'window' || !event.source.id) return;
  const name = SESSION_PREFIX + event.source.id;
  if (event.data === 'sp-session-open') {
    event.ports[0]?.postMessage(name);
    event.waitUntil(pruneSessions().catch(() => {}));
  } else if (event.data === 'sp-session-close') {
    event.waitUntil(caches.delete(name));
  }
});

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name.startsWith(IMPORTED_ASSET_CACHE_PREFIX) && name !== IMPORTED_ASSET_CACHE)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
    await pruneSessions().catch(() => {});
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate') {
    event.waitUntil(pruneSessions().catch(() => {}));
    return;
  }
  if (request.headers.has('range')) return;
  // A cache-only probe (resourceCheck.js) must reach the browser HTTP cache. respondWith, even with 504, hides
  // that cache. Leaving the event unanswered lets a hit return and a miss reject, with no network. Cache Storage
  // is already decided by the page's caches.match before this probe.
  if (request.cache === 'only-if-cached') return;
  let url;
  try { url = new URL(request.url); } catch { return; }
  if (url.origin !== self.location.origin) return;
  const imported = IMPORTED_ASSET_PATH.test(url.pathname);
  const session = event.clientId && !url.search && SESSION_PATH.test(url.pathname)
    && (request.cache === 'default' || request.cache === 'force-cache');
  if (!imported && !session) return;
  event.respondWith((async () => {
    try {
      // Exact keys only. Never create a temporary cache for a page merely because it loaded an image.
      if (imported) {
        const hit = await caches.match(url.origin + url.pathname, { cacheName: IMPORTED_ASSET_CACHE });
        if (hit) return hit;
      }
      if (session) {
        const hit = await caches.match(request, { cacheName: SESSION_PREFIX + event.clientId });
        if (hit) return hit;
      }
    } catch { /* Storage is optional; a real request must still reach the origin. */ }
    // Do not cache the network response. The browser's own HTTP cache still applies to this fetch.
    return fetch(request);
  })());
});
