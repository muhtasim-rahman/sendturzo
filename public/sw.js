/*
 * Purpose: service worker. Makes the site installable and carries the update flow: a new version waits until the page says so.
 * Added: v1.0.0 (waiting-update flow in v1.1.0)
 * Notes: VERSION must equal public/app.json (checked by the gate). v1.4.1: shows the Worker's notifications (an admin's own
 *   device only) and opens the panel when one is tapped. No caching yet: every request goes to the network unchanged;
 *   the offline shell arrives in v1.5. A new worker does NOT take over by itself: core/update.js shows "A new version is ready"
 *   and, when the person taps Reload, posts {type: 'skip-waiting'}. A first install has no old worker, so it activates at once.
 */
const VERSION = '1.4.1';

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
// A fetch listener that does nothing, so every request is handled by the browser as usual.
self.addEventListener('fetch', () => {});
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'skip-waiting') self.skipWaiting();
  // Lets a page ask which version is running.
  if (event.data === 'version' && event.source) event.source.postMessage({ version: VERSION });
});

// v1.4.1: notifications. The text comes from the Worker, encrypted for this browser; only a page of /admin is ever opened.
const adminPage = (url) => (typeof url === 'string' && /^\/admin(\/[a-z]+)?$/.test(url) ? url : '/admin');

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  event.waitUntil(
    self.registration.showNotification(String(data.title || 'SendTurzo').slice(0, 80), {
      body: String(data.body || '').slice(0, 200),
      icon: '/icons/icon-192.png',
      tag: String(data.tag || 'sendturzo').slice(0, 64),
      data: { url: adminPage(data.url) },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = adminPage(event.notification.data && event.notification.data.url);
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      // An open panel is only brought to the front, so unsaved work in it stays.
      const panel = windows.find((client) => new URL(client.url).pathname.startsWith('/admin'));
      return panel ? panel.focus() : self.clients.openWindow(url);
    }),
  );
});
