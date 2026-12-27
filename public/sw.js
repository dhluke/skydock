// Minimal pass-through service worker: makes SkyDock installable. Deliberately NO caching, so live portal
// updates and auth checks always hit the network.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});   // no respondWith: the browser handles every request normally
