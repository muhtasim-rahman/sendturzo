/*
 * Purpose: the remembered-device token of this browser: read it (and forget it when it has run out), save it, drop it.
 * Added: v1.2.0
 * Notes: lives in localStorage through store.js (rule R3). The token proves nothing on its own: the Worker checks it on every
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

export const saveDevice = (token, exp) => prefs.set(KEY, { token, exp });
export const dropDevice = () => prefs.remove(KEY);
