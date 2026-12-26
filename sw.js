// Network first: a new version on GitHub appears on the next open. The cache is only for offline use.
const CACHE = 'learning-loop-v5';
const SHELL = ['./', 'index.html', 'styles.css', 'icon.svg', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest', 'js/app.js', 'js/analyze.js', 'js/repo.js', 'js/llm.js', 'js/lessons.js', 'js/store.js', 'js/world.js', 'lib/jszip.min.js', 'lib/three.module.js', 'lib/three.core.js', 'lib/OrbitControls.js'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' })
    .then(r => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); } return r; })
    .catch(() => caches.match(e.request)));
});
