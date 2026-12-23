/*
 * Purpose: the sender's page /send/<code>: asks the Worker about the link, and then runs the whole send: passcode, choosing files, the queue,
 *   starting the send, uploading and the end screens. It keeps everything on the device so a reload or a closed tab loses nothing.
 * Added: v1.0.0 (a placeholder until v1.2.0; real sending in v1.3.0; persistence, the owner's note and language change in place in v1.3.1)
 * Notes: this file only joins the parts: send/compose.js, send/uploader.js (the engine), send/sending.js, send/preview.js, send/draft-store.js
 *   (what survives a reload) and send/notice.js. The Worker answers with the link's public view only. Desktop Chromium picks files with file
 *   handles (read again after one permission tap); other files are copied into the browser's storage within the limits of draft-store.js.
 *   A passcode that was accepted is remembered for a day (store.js, key `pw`), per link. A change of language draws the current screen again
 *   without stopping anything.
 */
import { el, clear, fill, skeleton, errorView, announce, toast, confirmSheet } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, fileDone, fileStart, linkInfo, linkPass, sendEnd, sendStart, sendStatus } from '../core/api.js';
import { renderClosed, renderPasscode } from '../send/view-state.js';
import { readSaved, renderResume } from '../send/resume.js';
import { renderCompose } from '../send/compose.js';
import { createSendingView } from '../send/sending.js';
import { createUploader } from '../send/uploader.js';
import { askOffset, putChunk } from '../send/drive-put.js';
import { sameFile, validateFiles } from '../send/files.js';
import { creatorCard } from '../send/creator.js';
import { keepAwake } from '../send/keepawake.js';
import { openPreview } from '../send/preview.js';
import { createDraftStore, expiryFor } from '../send/draft-store.js';
import { noticeBanner } from '../send/notice.js';
import { collectDropped } from '../send/collect.js';
import { deviceInfo, recallPass, rememberPass, sleep, waitOnline } from '../send/env.js';

const newId = () => `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const toItem = (entry) => ({ id: entry.id || newId(), file: entry.file, handle: entry.handle || null, name: entry.file.name, size: entry.file.size, type: entry.file.type, modified: entry.file.lastModified, copy: Boolean(entry.copy) });
const metaOf = (i) => ({ id: i.id, name: i.name, size: i.size, type: i.type, modified: i.modified, handle: i.handle || null, copy: Boolean(i.copy), later: Boolean(i.later), reason: i.reason || '', resume: i.resume || null });
const overLimit = (reason) => reason === 'too_many_files' || reason === 'too_big_total';
const LIVE = ['running', 'paused', 'attention'];

export async function mount(ctx) {
  const { root } = ctx;
  const t = (key, params) => ctx.t(key, params);
  const code = location.pathname.split('/').filter(Boolean)[1] || '';
  const store = createDraftStore();
  root.classList.remove('ui-entry');

  const top = el('div', { class: 'snd-top' });
  const noticeHost = el('div', { class: 'snd-notice-host' });
  const host = el('main', { class: 'snd-screen' });
  const footer = el('footer', { class: 'snd-footer' });
  const veilText = el('p', {});
  const veil = el('div', { class: 'snd-veil', hidden: true, 'aria-hidden': 'true' }, icon('upload', { size: 28 }), veilText);
  const input = el('input', { type: 'file', multiple: true, hidden: true, tabindex: '-1', 'aria-hidden': 'true' });
  let installEvent = null;

  const session = { name: '', message: '', items: [], lost: [], later: [], refused: [], expanded: false, open: new Set() };
  const S = { view: null, passToken: '', session, compose: null, engine: null, sender: null, last: null, entries: new Map(), token: '', run: '', ready: false, accepting: false, redraw: null, awake: keepAwake(), lastSave: 0, shape: '', before: { n: 0, bytes: 0 }, blockedSaid: false };

  function drawChrome() {
    const install = installEvent ? el('button', { class: 'ui-btn ui-btn-quiet ui-btn-compact', type: 'button', on: { click: runInstall } }, icon('download', { size: 16 }), t('send.install')) : null;
    fill(top, install, ctx.langToggle(), ctx.themeToggle());
    fill(footer, creatorCard(t));
    veilText.textContent = t('send.dropVeil');
    fill(noticeHost, S.view && S.view.state === 'ready' ? noticeBanner(t, { code, text: S.view.note, closable: S.view.noteClose !== false }) : null);
  }
  /** Every screen says how to draw itself, so a change of language can do it again. */
  function screenOf(draw) {
    S.redraw = draw;
    draw();
  }

  /* ---------- keeping it across reloads ---------- */
  function savedFiles() {
    if (!S.token || !S.engine) return [...session.items, ...session.later.map((i) => ({ ...i, later: true })), ...session.lost].map(metaOf);
    const resume = new Map(S.engine.persistable().map((p) => [p.id, { key: p.key, session: p.session }]));
    const open = S.engine.snapshot().files.filter((f) => f.state !== 'done' && f.state !== 'cancelled');
    return [...open.map((f) => ({ ...S.entries.get(f.id), resume: resume.get(f.id) || null })), ...session.later.map((i) => ({ ...i, later: true }))].map(metaOf);
  }
  async function save() {
    // Not before what is saved has been read back: an early save would overwrite it with an empty queue.
    if (!S.ready || !S.view || S.view.state !== 'ready') return;
    const files = savedFiles();
    if (!files.length && !session.name && !session.message) return store.remove(code);
    // Files already through in this send (they are no longer in the list): the end screen still counts them after a reload.
    const through = S.token && S.engine ? S.engine.snapshot().files.filter((f) => f.state === 'done') : [];
    const before = { n: S.before.n + through.length, bytes: S.before.bytes + through.reduce((sum, f) => sum + f.size, 0) };
    const record = { code, token: S.token, name: session.name, message: session.message, files, before: S.token ? before : null, exp: expiryFor(S.view.expires) };
    if ((await store.save(record)) === null) await store.save({ ...record, files: files.map((f) => ({ ...f, handle: null })) });
  }
  let saveTimer = 0;
  function persist(now = false) {
    clearTimeout(saveTimer);
    if (now) return save();
    saveTimer = setTimeout(save, 300);
    return null;
  }

  const showKept = () => S.compose?.setKept(session.items.filter((i) => i.copy || i.handle).length, session.items.length);
  const wanted = (id) => [...session.items, ...session.later].some((i) => i.id === id) || (S.token !== '' && S.entries.has(id));
  /** Without a file handle the bytes are copied to this device, one file at a time, in the background. */
  function keepCopy(item) {
    if (item.handle || item.copy || item.copying) return;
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

  /* ---------- the queue ---------- */
  function accept(incoming) {
    const limits = S.view.limits;
    const have = { files: session.items.length, bytes: session.items.reduce((sum, i) => sum + i.size, 0) };
    const { accepted, refused } = validateFiles(incoming.map((i) => i.file), have, limits);
    const taken = new Set(accepted);
    for (const item of incoming) if (taken.has(item.file)) session.items.push({ ...item, later: false, reason: '' });
    for (const r of refused) {
      const item = incoming.find((i) => i.file === r.file);
      session.refused.push({ name: r.file.name, reason: r.reason });
      if (S.view.sendAgain !== false && overLimit(r.reason) && !session.later.some((x) => sameFile(x, r.file))) session.later.push({ ...item, later: true, reason: r.reason });
    }
    [...session.items, ...session.later].forEach(keepCopy);
    return accepted.length;
  }
  function addFiles(entries) {
    if (!S.accepting || !entries.length) return;
    session.refused = [];
    const fresh = [];
    for (const e of entries) {
      if (session.items.some((i) => sameFile(i, e.file))) continue;
      const k = session.lost.findIndex((l) => sameFile(l, e.file));
      const was = k >= 0 ? session.lost.splice(k, 1)[0] : null;
      fresh.push(toItem({ ...e, id: was?.id }));
    }
    const added = accept(fresh);
    S.compose.refresh();
    showKept();
    persist();
    if (added) announce(t('send.queue.added', { count: added }));
  }
  function removeItem(id) {
    session.items = session.items.filter((i) => i.id !== id);
    store.drop(code, id);
    S.compose?.refresh();
    showKept();
    persist();
  }
  function forget(list) {
    for (const i of list) store.drop(code, i.id);
  }

  async function pick() {
    if (typeof window.showOpenFilePicker === 'function' && matchMedia('(pointer: fine)').matches) {
      try {
        const handles = await window.showOpenFilePicker({ multiple: true });
        const files = await Promise.all(handles.map((h) => h.getFile()));
        addFiles(files.map((file, i) => ({ file, handle: handles[i] })));
        return;
      } catch (error) {
        if (error && error.name === 'AbortError') return;
      }
    }
    input.click();
  }
  input.addEventListener('change', () => {
    addFiles([...input.files].map((file) => ({ file })));
    input.value = '';
  });

  // Dropping files anywhere on the page adds them (a veil says so while they are over it).
  let depth = 0;
  const hasFiles = (event) => event.dataTransfer && [...event.dataTransfer.types].includes('Files');
  window.addEventListener('dragenter', (event) => {
    if (!hasFiles(event) || !S.accepting) return;
    depth++;
    veil.hidden = false;
  });
  window.addEventListener('dragleave', (event) => {
    if (!hasFiles(event)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) veil.hidden = true;
  });
  window.addEventListener('dragover', (event) => {
    if (hasFiles(event)) event.preventDefault();
  });
  window.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    depth = 0;
    veil.hidden = true;
    collectDropped(event.dataTransfer).then(addFiles); // called straight from the event: folder entries are only readable now
  });

  /* ---------- screens ---------- */
  const closed = (view) => {
    S.accepting = false;
    screenOf(() => renderClosed(host, t, view, { lang: ctx.lang }));
  };

  /** Bring back files that could not be read after a reload: handles ask for permission, the rest are chosen again. */
  async function restoreLost() {
    const back = [];
    for (const item of [...session.lost]) {
      if (!item.handle) continue;
      try {
        if ((await item.handle.requestPermission({ mode: 'read' })) === 'granted') {
          const file = await item.handle.getFile();
          if (sameFile(item, file)) back.push({ file, handle: item.handle });
        }
      } catch {
        // the file moved or the browser refused: it is chosen again below
      }
    }
    addFiles(back);
    if (session.lost.length) input.click();
  }

  function showCompose() {
    screenOf(() => {
      S.accepting = true;
      S.ready = true;
      S.compose = renderCompose(host, t, S.view, {
        lang: ctx.lang,
        session,
        onPick: pick,
        onRemove: removeItem,
        onClear: () => {
          forget([...session.items, ...session.later]);
          Object.assign(session, { items: [], later: [], refused: [], expanded: false });
          S.compose.refresh();
          S.compose.showProblems([]);
          showKept();
          persist();
        },
        onDismiss: (reason) => {
          session.refused = session.refused.filter((r) => r.reason !== reason);
          forget(session.later.filter((i) => i.reason === reason));
          session.later = session.later.filter((i) => i.reason !== reason);
          S.compose.refresh();
          persist();
        },
        onRestore: restoreLost,
        onForget: () => {
          forget(session.lost);
          session.lost = [];
          S.compose.refresh();
          persist();
        },
        onInput: () => persist(),
        onPreview: (id) => openPreview(t, { items: session.items, startId: id, onRemove: removeItem }),
        onStart: startSend,
      });
      showKept();
    });
  }

  async function startSend() {
    const { view } = S;
    const name = session.name.trim();
    const message = session.message.trim();
    const lacking = (view.requireName && !name ? ['name_required'] : []).concat(view.requireMessage && !message ? ['message_required'] : []);
    if (lacking.length) {
      S.compose.showProblems(lacking.map((k) => t(`send.errors.${k}`)));
      (lacking[0] === 'name_required' ? S.compose.nameInput : S.compose.messageInput).focus();
      return;
    }
    S.compose.showProblems([]);
    try {
      const res = await sendStart({ code, name, message, pass: S.passToken, files: session.items.length, bytes: session.items.reduce((sum, i) => sum + i.size, 0), device: deviceInfo() });
      S.view = { ...S.view, sendAgain: res.again };
      beginUpload(res.token, session.items.map((i) => ({ ...i })));
    } catch (error) {
      if (error instanceof ApiError && error.code === 'closed') return closed({ state: error.state || 'stopped' });
      if (error instanceof ApiError && error.code === 'passcode_required') {
        S.passToken = ''; // the owner changed the passcode: ask again
        rememberPass(code, '', 0);
        return showPasscode(showCompose);
      }
      const known = error instanceof ApiError && t(`send.errors.${error.code}`) !== `send.errors.${error.code}`;
      S.compose.showProblems([t(`send.errors.${known ? error.code : 'server'}`)]);
    }
  }

  function beginUpload(token, entries, before = { n: 0, bytes: 0 }) {
    S.before = before;
    S.accepting = false;
    S.ready = true;
    S.token = token;
    S.run = token;
    S.entries = new Map(entries.map((e) => [e.id, e]));
    session.items = [];
    session.refused = [];
    const actions = {
      awake: S.awake,
      again: S.view.sendAgain !== false,
      before,
      onPause: () => S.engine.pause(),
      onResume: () => S.engine.resume(),
      onStop: async () => {
        if (await confirmSheet({ title: t('send.stopConfirm.title'), text: t('send.stopConfirm.text'), confirmLabel: t('send.stop'), cancelLabel: t('send.stopConfirm.keep'), closeLabel: t('common.close'), danger: true })) S.engine.stop();
      },
      onRetry: (id) => S.engine.retry(id),
      onRetryAll: () => S.engine.snapshot().files.filter((f) => f.state === 'failed').forEach((f) => S.engine.retry(f.id)),
      onFinish: () => S.engine.finishNow(),
      onAgain: sendMore,
      onPreview: (id) => openPreview(t, { items: [...S.entries.values()], startId: id }),
    };
    const draw = () => {
      S.sender = createSendingView(host, t, actions);
      if (S.last) S.sender.update(S.last);
    };
    let last = '';
    S.last = null;
    screenOf(draw);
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
        S.sender.update(snapshot);
        const sent = snapshot.files.filter((f) => f.state === 'done' && S.entries.get(f.id)?.copy).map((f) => f.id);
        for (const id of sent) S.entries.get(id).copy = false;
        const shape = snapshot.files.map((f) => f.state).join();
        let saved = null;
        const ended = ['finished', 'closed', 'stopped'].includes(snapshot.state);
        if (ended && last !== snapshot.state) {
          S.awake.stop();
          // What did not go stays on the device, ready for the next send.
          const left = snapshot.files.filter((f) => f.state !== 'done' && f.state !== 'cancelled').map((f) => S.entries.get(f.id)).filter(Boolean);
          session.later.unshift(...left.map((e) => ({ ...e, later: true, resume: null })));
          S.token = ''; // this send is over: what is saved now must not try to carry it on
          saved = persist(true);
          if (snapshot.state === 'finished') navigator.vibrate?.(20);
          announce(t('send.announce.ended'));
        } else if (!ended && (shape !== S.shape || snapshot.state !== last || Date.now() - S.lastSave > 2000)) {
          // Saved at every change of a file's state, so a reload knows which files have a Drive address and which are through.
          S.shape = shape;
          S.lastSave = Date.now();
          saved = persist(true);
        }
        // A sent file's copy frees its space, but only after the saved list has stopped asking for it.
        if (sent.length) Promise.resolve(saved).then(() => sent.forEach((id) => store.drop(code, id)));
        last = snapshot.state;
      },
    });
    S.engine.add(entries.map((e) => ({ id: e.id, source: e.file, name: e.name, size: e.size, type: e.type, modified: e.modified, resume: e.resume })));
    S.awake.start();
    S.engine.start();
    persist(true);
  }

  /** "Send more": a new send on the same link, with the same name and message, and whatever did not fit or did not go. */
  function sendMore() {
    const waiting = session.later.splice(0);
    S.token = '';
    S.run = '';
    S.engine = null;
    S.sender = null;
    S.entries = new Map();
    Object.assign(session, { items: [], refused: [], expanded: false });
    accept(waiting);
    showCompose();
    persist();
  }

  /* ---------- after a reload ---------- */
  function showResume(saved, read) {
    screenOf(() =>
      renderResume(host, t, {
        saved,
        read,
        onReady: (files, later) => {
          session.later = later;
          beginUpload(saved.token, files, saved.before || undefined);
        },
        onDiscard: async () => {
          await store.remove(code);
          showCompose();
        },
      }),
    );
  }

  async function open() {
    const saved = await store.load(code);
    if (!saved) return showCompose();
    session.name = saved.name || '';
    session.message = saved.message || '';
    const read = await readSaved(saved, (id) => store.file(code, id));
    if (saved.token) {
      if (read.lost.some((f) => !f.later)) return showResume(saved, read);
      session.later = read.found.filter((f) => f.later);
      toast(t('send.resumedToast'), { ms: 3500 });
      return beginUpload(saved.token, read.found.filter((f) => !f.later), saved.before || undefined);
    }
    Object.assign(session, { items: [], later: [], lost: read.lost });
    accept([...read.found].sort((a, b) => Number(a.later) - Number(b.later)));
    return showCompose();
  }

  /* ---------- loading ---------- */
  function showPasscode(next) {
    S.accepting = false;
    screenOf(() =>
      renderPasscode(host, t, {
        onSubmit: async (passcode) => {
          try {
            const res = await linkPass(code, passcode);
            S.passToken = res.token;
            rememberPass(code, res.token, res.exp);
          } catch (error) {
            throw new Error(error instanceof ApiError && ['wrong_passcode', 'rate_limited'].includes(error.code) ? error.code : error instanceof ApiError && error.code === 'network' ? 'network' : 'server');
          }
          return next();
        },
      }),
    );
  }

  async function load() {
    screenOf(() => fill(host, el('div', { class: 'snd-app' }, skeleton(5))));
    try {
      S.view = await linkInfo(code);
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.code === 'not_found')) {
        store.remove(code);
        return closed({ state: 'invalid' });
      }
      return screenOf(() => fill(host, el('div', { class: 'snd-app' }, errorView({ title: t('error.title'), text: t('error.text'), actionLabel: t('error.retry'), onAction: load }))));
    }
    drawChrome();
    if (S.view.state !== 'ready') {
      if (['expired', 'invalid'].includes(S.view.state)) store.remove(code); // paused or closed links can open again: the files are kept
      return closed(S.view);
    }
    if (S.view.passcode && !S.passToken) S.passToken = recallPass(code);
    if (S.view.passcode && !S.passToken) return showPasscode(open);
    return open();
  }

  /* ---------- the page itself ---------- */
  async function runInstall() {
    const event = installEvent;
    installEvent = null;
    drawChrome();
    try {
      await event.prompt();
    } catch {
      toast(t('send.errors.server'), { ms: 3000 });
    }
  }
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    installEvent = event;
    drawChrome();
  });
  window.addEventListener('st-lang', () => {
    drawChrome();
    S.redraw?.();
  });
  // Leaving: warn only when something would really be lost or stopped.
  window.addEventListener('beforeunload', (event) => {
    const busy = S.token && LIVE.includes(S.last?.state);
    if (busy || session.items.some((i) => !i.copy && !i.handle)) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
  window.addEventListener('pagehide', () => persist(true));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') persist(true);
  });
  // If the browser itself refuses the upload (a site rule), say so: retrying would not help.
  document.addEventListener('securitypolicyviolation', (event) => {
    if (!S.blockedSaid && String(event.violatedDirective).startsWith('connect-src')) {
      S.blockedSaid = true;
      toast(t('send.errors.blocked'), { ms: 10000 });
    }
  });

  clear(root);
  root.append(top, noticeHost, host, footer, veil, input);
  drawChrome();
  store.purge().then(load, load);
}
