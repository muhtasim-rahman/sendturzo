/*
 * Purpose: remember an unfinished send on this device (in IndexedDB) so a reload, a closed tab or a crash does not lose it.
 * Added: v1.3.0
 * Notes: per link code it keeps the send token, the name and message typed, and for each unfinished file its name, size, last-modified time, the
 *   Worker's file key and the Drive upload address. The upload address is a secret for the length of the upload: it stays on this device only (the
 *   Worker never stores it) and is removed when the send ends. On Chromium the file's own handle is kept too, so after a reload the page can ask
 *   permission and read the file again; elsewhere the sender chooses the same files again and they are matched by name, size and time
 *   (files.js sameFile). Records older than the send token's life are dropped. The storage itself is core/store.js (rule R3); where IndexedDB is not
 *   available every call quietly does nothing and the send simply cannot be resumed after a reload. `saveSend` gives null when the record could not
 *   be saved (the page then tries again without the file handles). Nothing here is sent anywhere.
 */
import { createIdb } from '../core/store.js';

const MAX_AGE_MS = 3 * 24 * 3600 * 1000;
const table = createIdb('sendturzo', 'sends', 'code');

/** @param {{code: string, token: string, name: string, message: string, files: object[]}} record */
export const saveSend = (record) => table.put({ ...record, savedAt: Date.now() });
export const clearSend = (code) => table.remove(code);

/** The remembered send for this link, or null (also null, and removed, when it is too old). */
export async function loadSend(code, now = Date.now()) {
  const record = await table.get(code);
  if (!record) return null;
  if (!record.savedAt || now - record.savedAt > MAX_AGE_MS || !Array.isArray(record.files)) {
    await clearSend(code);
    return null;
  }
  return record;
}
