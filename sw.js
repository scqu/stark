// Stark – Service Worker
// Cacht alle App-Dateien für den Offline-Betrieb. Eine neue Version
// (version.js UND SW_VERSION hier erhöhen) wird nur übernommen, wenn man in
// den Einstellungen „Nach Updates suchen“ antippt; dann lädt die App neu.

// Muss identisch mit self.APP_VERSION in version.js sein.
// (Steht zusätzlich hier, weil Browser nur Änderungen an sw.js selbst zuverlässig erkennen.)
const SW_VERSION = '1.6.1';

importScripts('./version.js');
const VERSION = self.APP_VERSION || SW_VERSION;
if (self.APP_VERSION !== SW_VERSION) {
  console.warn(`[Stark] Versionen unterschiedlich: version.js=${self.APP_VERSION}, sw.js=${SW_VERSION}`);
}

const CACHE_PREFIX = 'stark-';
const CACHE_NAME = CACHE_PREFIX + VERSION;

// Alle Dateien der App (relativ zum Ordner von sw.js, funktioniert also auch unter /stark/).
// Die großen 512er-Icons fehlen bewusst: Sie braucht das System nur einmal beim Hinzufügen
// zum Home-Bildschirm (das iPhone nutzt apple-touch-icon.png), nicht bei jedem Update.
const ASSETS = [
  './',
  './index.html',
  './version.js',
  './manifest.json',
  './suggestions-done.json',
  './css/app.css',
  './js/app.js',
  './js/core.js',
  './js/db.js',
  './js/ui.js',
  './js/sortable.js',
  './js/backup.js',
  './js/suggestions.js',
  './js/workout.js',
  './js/records.js',
  './js/stats.js',
  './js/views/common.js',
  './js/views/start.js',
  './js/views/exercises.js',
  './js/views/plans.js',
  './js/views/history.js',
  './js/views/settings.js',
  './js/views/workout.js',
  './js/views/set-editor.js',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // cache: 'no-cache' fragt bei jeder Datei nach, ob sie sich geändert hat (der HTTP-Cache
    // von GitHub Pages hält bis zu 10 Minuten). Unveränderte Dateien kommen dann als kurze
    // „nicht geändert“-Antwort aus dem Browser-Cache statt komplett neu aus dem Netz.
    await cache.addAll(ASSETS.map(url => new Request(url, { cache: 'no-cache' })));
    // Erste Installation sofort aktivieren; Updates warten auf die manuelle Übernahme.
    if (!self.registration.active) await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter(k => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
      .map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') { self.skipWaiting(); return; }
  if (event.data && event.data.type === 'GET_VERSION' && event.ports[0]) {
    event.ports[0].postMessage({ version: VERSION });
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const scope = new URL(self.registration.scope);
  if (!url.pathname.startsWith(scope.pathname)) return;

  // suggestions-done.json: immer zuerst frisch aus dem Netz, offline aus dem Cache
  if (url.pathname.endsWith('/suggestions-done.json')) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const res = await fetch(req, { cache: 'no-store' });
        if (res.ok) cache.put('./suggestions-done.json', res.clone());
        return res;
      } catch {
        return (await cache.match('./suggestions-done.json')) || new Response('{"done":[]}', { headers: { 'Content-Type': 'application/json' } });
      }
    })());
    return;
  }

  // Seitenaufrufe: immer die gecachte index.html (Hash-Routing)
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match('./index.html');
      if (cached) return cached;
      try { return await fetch(req); }
      catch { return new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }); }
    })());
    return;
  }

  // Alles andere: Cache zuerst, sonst Netz
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(req, { ignoreSearch: true });
    if (cached) return cached;
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    } catch {
      return new Response('', { status: 504 });
    }
  })());
});
