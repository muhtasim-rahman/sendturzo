/*
 * Purpose: service worker stub. It makes the site installable and gives the update flow a file to grow into.
 * Added: v1.0.0
 * Notes: VERSION must equal public/app.json (checked by the gate). No caching yet: every request goes to
 *   the network unchanged. The update flow arrives in v1.1, the offline shell in v1.5.
 */
const VERSION = '1.0.0';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
// A fetch listener that does nothing, so every request is handled by the browser as usual.
self.addEventListener('fetch', () => {});
// Lets a page ask which version is running (used by the v1.0.0 PWA spike).
self.addEventListener('message', (event) => {
  if (event.data === 'version' && event.source) event.source.postMessage({ version: VERSION });
});
