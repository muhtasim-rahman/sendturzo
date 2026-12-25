/*
 * Purpose: one upload from the moment the Worker admitted it: the engine, the progress screen, and saving at every step.
 * Added: v1.3.2 (this was part of pages/send.js since v1.3.0)
 * Notes: `before` are files of this send that were through before a reload; they are listed and counted but never sent again. The record on
 *   the device is rewritten at every change of a file's state, so a reload knows which files have a Drive address and which are through. A
 *   sent file's copy is dropped only after the saved record stopped asking for it. When the engine finishes, closes or stops, the progress
 *   screen reports the result once and `onEnded` shows it.
 */
import { el, fill, skeleton, confirmSheet } from '../core/ui.js';
import { fileDone, fileStart, sendEnd, sendStatus } from '../core/api.js';
import { createSendingView } from './sending.js';
import { createUploader } from './uploader.js';
import { askOffset, putChunk } from './drive-put.js';
import { openPreview } from './preview.js';
import { sleep, waitOnline } from './env.js';

const OVER = ['finished', 'closed', 'stopped'];

export function startRun({ S, session, store, code, t, host, persist, screenOf, onEnded }, token, entries, before = []) {
  S.before = before;
  S.result = null;
  S.accepting = false;
  S.ready = true;
  S.token = token;
  S.run = token;
  S.entries = new Map(entries.map((e) => [e.id, e]));
  session.items = [];
  session.refused = [];
  const actions = {
    before,
    onPause: () => S.engine.pause(),
    onResume: () => S.engine.resume(),
    onStop: async () => {
      if (await confirmSheet({ title: t('send.stopConfirm.title'), text: t('send.stopConfirm.text'), confirmLabel: t('send.stop'), cancelLabel: t('send.stopConfirm.keep'), closeLabel: t('common.close'), danger: true })) S.engine.stop();
    },
    onRetry: (id) => S.engine.retry(id),
    onRetryAll: () => S.engine.snapshot().files.filter((f) => f.state === 'failed').forEach((f) => S.engine.retry(f.id)),
    onFinish: () => S.engine.finishNow(),
    onPreview: (id) => S.entries.has(id) && openPreview(t, { items: [...S.entries.values()], startId: id }),
    onEnded,
  };
  const draw = () => {
    S.sender = createSendingView(host, t, actions);
    if (S.last) S.sender.update(S.last);
    else fill(host, el('div', { class: 'snd-card' }, skeleton(4)));
  };
  let last = '';
  let shape = '';
  let savedAt = 0;
  S.last = null;
  screenOf('sending', 'wide', draw);
  S.engine = createUploader({
    api: { fileStart: (b) => fileStart(token, b), fileDone: (b) => fileDone(token, b), end: () => sendEnd(token), status: () => sendStatus(token) },
    put: putChunk,
    ask: askOffset,
    sleep,
    every: (fn, ms) => {
      const id = setInterval(fn, ms);
      return () => clearInterval(id);
    },
    waitOnline,
    onChange: (snapshot) => {
      if (S.run !== token) return;
      S.last = snapshot;
      const over = OVER.includes(snapshot.state);
      const sent = snapshot.files.filter((f) => f.state === 'done' && S.entries.get(f.id)?.copy).map((f) => f.id);
      for (const id of sent) S.entries.get(id).copy = false;
      S.sender.update(snapshot); // when the send is over this calls onEnded(), which saves the result
      const now = snapshot.files.map((f) => f.state).join();
      let saved = null;
      if (!over && (now !== shape || snapshot.state !== last || Date.now() - savedAt > 2000)) {
        shape = now;
        savedAt = Date.now();
        saved = persist(true);
      }
      if (sent.length) Promise.resolve(saved).then(() => sent.forEach((id) => store.drop(code, id)));
      last = snapshot.state;
    },
  });
  S.engine.add(entries.map((e) => ({ id: e.id, source: e.file, name: e.name, size: e.size, type: e.type, modified: e.modified, resume: e.resume })));
  S.awake.start();
  S.engine.start();
  persist(true);
}
