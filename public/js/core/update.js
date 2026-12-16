/*
 * Purpose: register the service worker and tell the page when a new version is waiting, so the person can reload on purpose.
 * Added: v1.1.0
 * Notes: a first install shows nothing. When an update installs while a worker already controls the page, `onReady(apply)` is
 *   called; `apply()` tells the waiting worker to take over and the page reloads once it has. An open upload is never
 *   interrupted by itself (v1.3 only calls apply on the person's tap).
 */
import { log } from './log.js';

export function registerWorker({ onReady } = {}) {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker
    .register('/sw.js')
    .then((registration) => {
      const announce = (worker) => {
        if (!navigator.serviceWorker.controller || !onReady) return;
        onReady(() => {
          navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
          worker.postMessage({ type: 'skip-waiting' });
        });
      };
      if (registration.waiting) announce(registration.waiting);
      registration.addEventListener('updatefound', () => {
        const worker = registration.installing;
        if (!worker) return;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed') announce(worker);
        });
      });
    })
    .catch(() => log('warn', 'sw_register_failed', { reason: 'register' }));
}
