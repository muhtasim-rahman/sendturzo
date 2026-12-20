/*
 * Purpose: the remembered-device token of this browser: read it (and forget it when it has run out), save it, drop it.
 * Added: v1.2.0 (change event in v1.2.1)
 * Notes: saving or dropping the token fires `st-device` on the window, so the page can switch the right-click and F12 deterrent
 *   (core/shell.js) the moment this browser stops or starts being a remembered admin device. The token lives in localStorage through store.js (rule R3). The token proves nothing on its own: the Worker checks it on every
 *   resume, and even then only hands back a Google-stage proof, the PIN is still asked. Dropping it only forgets it HERE; the
 *   admin removes the device on the server from the panel ("Your devices") or with "Sign out of all devices".
 */
import { prefs } from '../core/store.js';

const KEY = 'dev';
const usable = (entry) => Boolean(entry && typeof entry.token === 'string' && Number.isInteger(entry.exp) && entry.exp * 1000 > Date.now());

/** @returns {{token: string, exp: number} | null} */
export function getDevice() {
  const entry = prefs.get(KEY);
  if (usable(entry)) return entry;
  if (entry !== null) prefs.remove(KEY);
  return null;
}

const changed = () => {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') window.dispatchEvent(new Event('st-device'));
};

export function saveDevice(token, exp) {
  const ok = prefs.set(KEY, { token, exp });
  changed();
  return ok;
}

export function dropDevice() {
  prefs.remove(KEY);
  changed();
}
