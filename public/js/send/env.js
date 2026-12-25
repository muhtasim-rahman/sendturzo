/*
 * Purpose: what the sender's page takes from the browser: waiting that can be cancelled, waiting for the connection, the few device
 *   details sent with a send, and remembering an accepted passcode for a day.
 * Added: v1.3.1 (moved out of pages/send.js)
 * Notes: the passcode itself is never stored, only the proof the Worker handed out, under `pw` in core/store.js.
 */
import { prefs } from '../core/store.js';

const abortError = () => new DOMException('aborted', 'AbortError');
export const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(abortError());
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
export const waitOnline = () => (navigator.onLine !== false ? Promise.resolve() : new Promise((resolve) => { window.addEventListener('online', resolve, { once: true }); setTimeout(resolve, 60000); }));

/** What the page may tell the Worker about this device (worker/src/sends.js keeps only these fields, cut short). */
export const deviceInfo = () => ({ pl: navigator.userAgentData?.platform || navigator.platform || '', sw: screen.width, sh: screen.height, ln: [...(navigator.languages || [])], tz: Intl.DateTimeFormat().resolvedOptions().timeZone || '', cn: navigator.connection?.effectiveType || '' });

/** v1.3.2: a random id for this browser, made once. The Worker only ever keeps a keyed hash of it. */
export function deviceId() {
  const old = prefs.get('did');
  if (/^[A-Za-z0-9_-]{16,64}$/.test(old || '')) return old;
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  const made = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_');
  prefs.set('did', made);
  return made;
}

export function recallPass(code) {
  const mine = (prefs.get('pw') || {})[code];
  return mine && mine.e > Math.floor(Date.now() / 1000) ? String(mine.t) : '';
}

export function rememberPass(code, token, exp) {
  const now = Math.floor(Date.now() / 1000);
  const all = Object.fromEntries(Object.entries(prefs.get('pw') || {}).filter(([, v]) => v && v.e > now));
  if (token) all[code] = { t: token, e: exp };
  else delete all[code];
  prefs.set('pw', all);
}
