/*
 * Purpose: keeping the sender's work on the device: what is saved, when, and the background copy of each file's bytes.
 * Added: v1.3.2 (this was part of pages/send.js since v1.3.1)
 * Notes: the record holds name, message, every file of the current send (also the ones already through, marked `done`, so the list and the
 *   success screen survive a reload), what waits for the next send, and the last result. A file picked with a handle is copied too while it
 *   is no larger than HANDLE_COPY_MAX, so a reload carries on without asking for permission. `store` is draft-store.js.
 */
import { expiryFor } from './draft-store.js';

export const HANDLE_COPY_MAX = 256 * 1024 ** 2;

export const metaOf = (i) => ({ id: i.id, name: i.name, size: i.size, type: i.type, modified: i.modified, handle: i.handle || null, copy: Boolean(i.copy), later: Boolean(i.later), done: Boolean(i.done), reason: i.reason || '', resume: i.resume || null });

/**
 * @param {object} S the page's state: view, ready, token, engine, entries, before (metas of files through before a reload), result
 * @param {object} session name, message, items, later, lost
 */
export function createKeeper({ store, code, S, session }) {
  function savedFiles() {
    if (!S.token || !S.engine) return [...session.items, ...session.later.map((i) => ({ ...i, later: true })), ...session.lost].map(metaOf);
    const resume = new Map(S.engine.persistable().map((p) => [p.id, { key: p.key, session: p.session }]));
    const files = S.engine.snapshot().files;
    const done = [...S.before, ...files.filter((f) => f.state === 'done')].map((f) => ({ id: f.id, name: f.name, size: f.size, type: f.type || '', done: true }));
    const open = files.filter((f) => f.state !== 'done' && f.state !== 'cancelled').map((f) => ({ ...S.entries.get(f.id), resume: resume.get(f.id) || null }));
    return [...done, ...open, ...session.later.map((i) => ({ ...i, later: true }))].map(metaOf);
  }

  async function save() {
    // Not before what is saved has been read back: an early save would overwrite it with an empty queue.
    if (!S.ready || !S.view) return;
    const files = savedFiles();
    const result = S.token ? null : S.result;
    if (!files.length && !session.name && !session.message && !result) return store.remove(code);
    const record = { code, token: S.token, name: session.name, message: session.message, files, result, exp: expiryFor(S.view.expires) };
    if ((await store.save(record)) === null) await store.save({ ...record, files: files.map((f) => ({ ...f, handle: null })) });
  }

  let timer = 0;
  function persist(now = false) {
    clearTimeout(timer);
    if (now) return save();
    timer = setTimeout(save, 300);
    return null;
  }

  const showKept = () => S.compose?.setKept(session.items.filter((i) => i.copy || i.handle).length, session.items.length);
  const wanted = (id) => [...session.items, ...session.later].some((i) => i.id === id) || (S.token !== '' && S.entries.has(id));

  /** The bytes are copied to this device, one file at a time, in the background. */
  function keepCopy(item) {
    if ((item.handle && item.size > HANDLE_COPY_MAX) || item.copy || item.copying || !item.file) return;
    item.copying = true;
    store.copy(code, item.id, item.file).then((ok) => {
      item.copying = false;
      item.copy = ok;
      const running = S.entries.get(item.id);
      if (running) running.copy = ok;
      if (ok && !wanted(item.id)) store.drop(code, item.id);
      showKept();
      persist();
    });
  }

  return { persist, keepCopy, showKept, wanted };
}
