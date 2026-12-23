/*
 * Purpose: everything a sender has typed and chosen, kept on this device so a reload, a closed tab or a killed browser loses nothing.
 * Added: v1.3.1 (takes over from resume-store.js of v1.3.0, same table, so an unfinished v1.3.0 send is still found)
 * Notes: two tables through core/store.js. `sends`: one record per link code (name, message, file list, file handles, send token, resume
 *   addresses). `blobs`: a copy of a file's bytes, for browsers and pickers that give no file handle. Copies are limited to COPY_CAP in
 *   total and to half of the free space. Everything expires after 3 days or when the link closes, whichever comes first. A browser cannot
 *   delete anything while the site is not open, so expired records are removed the next time it is opened. Every call resolves, never throws.
 */
import { createIdb } from '../core/store.js';

export const KEEP_MS = 3 * 24 * 3600 * 1000;
export const COPY_CAP = 5 * 1024 ** 3;

/** When a record made now must be gone: in 3 days, or when the link closes if that is sooner. `linkExpires` is epoch seconds. */
export const expiryFor = (linkExpires, now = Date.now()) => (linkExpires > 0 ? Math.min(now + KEEP_MS, linkExpires * 1000) : now + KEEP_MS);

const expired = (record, now) => !record || !Array.isArray(record.files) || now >= (record.exp || (record.savedAt || 0) + KEEP_MS);

async function freeBytes() {
  try {
    const { quota, usage } = await navigator.storage.estimate();
    return Math.max(0, quota - usage);
  } catch {
    return 0;
  }
}

export function createDraftStore({ sends = createIdb('sendturzo', 'sends', 'code'), blobs = createIdb('sendturzo-files', 'blobs', 'k'), free = freeBytes, now = () => Date.now() } = {}) {
  const key = (code, id) => `${code}/${id}`;
  let used = null; // bytes of copies held, counted once and then kept up to date
  let chain = Promise.resolve(); // copies run one at a time, so the budget is never spent twice

  const held = async () => (used ??= (await blobs.all()).reduce((sum, b) => sum + (b.size || 0), 0));

  async function drop(code, id) {
    const found = await blobs.get(key(code, id));
    if (!found) return;
    await blobs.remove(found.k);
    if (used !== null) used = Math.max(0, used - (found.size || 0));
  }

  async function remove(code) {
    for (const b of await blobs.all()) if (b.k.startsWith(`${code}/`)) await blobs.remove(b.k);
    used = null;
    await sends.remove(code);
  }

  return {
    drop,
    remove,
    save: (record) => sends.put({ ...record, savedAt: now() }),
    async load(code) {
      const record = await sends.get(code);
      if (record && expired(record, now())) {
        await remove(code);
        return null;
      }
      return record;
    },
    /** Remove what has run out, and copies no record points at. */
    async purge() {
      const records = await sends.all();
      const alive = new Set();
      for (const r of records) {
        if (expired(r, now())) await sends.remove(r.code);
        else for (const f of r.files) alive.add(key(r.code, f.id));
      }
      for (const b of await blobs.all()) if (!alive.has(b.k)) await blobs.remove(b.k);
      used = null;
    },
    /** Keep a copy of the file. Resolves false when it does not fit (or the browser refuses). */
    copy(code, id, file) {
      chain = chain.then(async () => {
        if ((await held()) + file.size > COPY_CAP || file.size > (await free()) / 2) return false;
        if ((await blobs.put({ k: key(code, id), size: file.size, blob: file })) === null) return false;
        used += file.size;
        return true;
      }).catch(() => false);
      return chain;
    },
    file: async (code, id) => (await blobs.get(key(code, id)))?.blob || null,
  };
}
