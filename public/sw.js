/*
 * Purpose: service worker. Makes the site installable and carries the update flow: a new version waits until the page says so.
 * Added: v1.0.0 (waiting-update flow in v1.1.0)
 * Notes: VERSION must equal public/app.json (checked by the gate). No caching yet: every request goes to the network unchanged;
 *   the offline shell arrives in v1.5. A new worker does NOT take over by itself: core/update.js shows "A new version is ready"
 *   and, when the person taps Reload, posts {type: 'skip-waiting'}. A first install has no old worker, so it activates at once.
 */
const VERSION = '1.1.1';

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
// A fetch listener that does nothing, so every request is handled by the browser as usual.
self.addEventListener('fetch', () => {});
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'skip-waiting') self.skipWaiting();
  // Lets a page ask which version is running.
  if (event.data === 'version' && event.source) event.source.postMessage({ version: VERSION });
});
