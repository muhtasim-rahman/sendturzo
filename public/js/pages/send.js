/*
 * Purpose: the sender's page /send/<code>: asks the Worker about the link, and then runs the whole send: passcode, choosing files, the queue,
 *   starting the send, uploading, and the end screens; it can also carry on a send that was interrupted.
 * Added: v1.0.0 (a placeholder until v1.2.0; the real sending arrives in v1.3.0)
 * Notes: this file only joins the parts: send/compose.js (the screen before sending), send/uploader.js (the engine), send/sending.js (progress and
 *   end screens), send/preview.js, send/resume-store.js (remembering an unfinished send on this device) and send/keepawake.js. The Worker answers with
 *   the link's public view only; an unknown, malformed or removed code is shown exactly like any invalid link. Files can be added by the button,
 *   or by dropping them anywhere on the page (a veil says so). On Chromium (desktop) the button uses the file picker that gives file handles, so after
 *   a reload the files can be read again after one permission tap; elsewhere the sender chooses the same files again and they are matched by name,
 *   size and time. The page language is the usual one (URL `?lang=` first); `/<code>` links arrive here through pages/not-found.js with their query kept.
 *   Dropped folders are opened (send/collect.js, desktop browsers that allow it). A passcode that was accepted is remembered in this browser for a
 *   day (store.js, key `pw`), per link, and forgotten when the Worker no longer accepts it.
 */
import { el, clear, skeleton, errorView, announce, toast, confirmSheet } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, fileDone, fileStart, linkInfo, linkPass, sendEnd, sendStart, sendStatus } from '../core/api.js';
import { formatBytes } from '../core/format.js';
import { renderClosed, renderPasscode } from '../send/view-state.js';
import { refusalText, renderCompose } from '../send/compose.js';
import { createSendingView } from '../send/sending.js';
import { createUploader } from '../send/uploader.js';
import { askOffset, putChunk } from '../send/drive-put.js';
import { sameFile, validateFiles } from '../send/files.js';
import { creatorCard, recordNotice } from '../send/creator.js';
import { keepAwake } from '../send/keepawake.js';
import { openPreview } from '../send/preview.js';
import { clearSend, loadSend, saveSend } from '../send/resume-store.js';
import { collectDropped } from '../send/collect.js';
import { prefs } from '../core/store.js';

const abortError = () => new DOMException('aborted', 'AbortError');
const sleep = (ms, signal) =>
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
const waitOnline = () => (navigator.onLine !== false ? Promise.resolve() : new Promise((resolve) => { window.addEventListener('online', resolve, { once: true }); setTimeout(resolve, 60000); }));

/** What the page may tell the Worker about this device (worker/src/sends.js keeps only these fields, cut short). */
const deviceInfo = () => ({ pl: navigator.userAgentData?.platform || navigator.platform || '', sw: screen.width, sh: screen.height, ln: [...(navigator.languages || [])], tz: Intl.DateTimeFormat().resolvedOptions().timeZone || '', cn: navigator.connection?.effectiveType || '' });

export async function mount(ctx) {
  const { root, t } = ctx;
  const code = location.pathname.split('/').filter(Boolean)[1] || '';
  root.classList.remove('ui-entry');
  const host = el('main', { class: 'snd-screen' });
  const footer = el('footer', { class: 'snd-footer' }, creatorCard(t), recordNotice(t));
  const veil = el('div', { class: 'snd-veil', hidden: true, 'aria-hidden': 'true' }, icon('upload', { size: 28 }), el('p', { text: t('send.dropVeil') }));
  const input = el('input', { type: 'file', multiple: true, hidden: true, tabindex: '-1', 'aria-hidden': 'true' });
  const installButton = el('button', { class: 'ui-btn ui-btn-quiet ui-btn-compact', type: 'button', hidden: true }, icon('download', { size: 16 }), t('send.install'));

  const S = { view: null, passToken: '', session: { name: '', message: '', items: [] }, compose: null, engine: null, awake: keepAwake(), seq: 0, accepting: false, entries: new Map(), token: '' };

  /* ---------- the queue ---------- */
  function addFiles(entries) {
    if (!S.accepting) return;
    const limits = S.view.limits;
    const have = { files: S.session.items.length, bytes: S.session.items.reduce((sum, i) => sum + i.size, 0) };
    const fresh = entries.filter((e) => !S.session.items.some((i) => sameFile({ name: i.name, size: i.size, modified: i.modified }, e.file)));
    const { accepted, refused } = validateFiles(fresh.map((e) => e.file), have, limits);
    for (const file of accepted) {
      const entry = fresh.find((e) => e.file === file);
      S.session.items.push({ id: `f${++S.seq}`, file, handle: entry.handle || null, name: file.name, size: file.size, type: file.type, modified: file.lastModified });
    }
    const messages = refused.slice(0, 4).map((r) => refusalText(t, r.reason, r.file.name, limits));
    if (refused.length > 4) messages.push(t('send.refused.more', { count: refused.length - 4 }));
    S.compose.showProblems(messages);
    S.compose.refresh();
    if (accepted.length) announce(t('send.queue.added', { count: accepted.length }));
  }
  const removeItem = (id) => {
    const i = S.session.items.findIndex((x) => x.id === id);
    if (i >= 0) S.session.items.splice(i, 1);
    S.compose?.refresh();
  };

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

  /* ---------- a passcode accepted today is remembered for a day (per link) ---------- */
  const recallPass = () => {
    const all = prefs.get('pw') || {};
    const mine = all[code];
    return mine && mine.e > Math.floor(Date.now() / 1000) ? String(mine.t) : '';
  };
  const rememberPass = (token, exp) => {
    const now = Math.floor(Date.now() / 1000);
    const all = Object.fromEntries(Object.entries(prefs.get('pw') || {}).filter(([, v]) => v && v.e > now));
    if (token) all[code] = { t: token, e: exp };
    else delete all[code];
    prefs.set('pw', all);
  };

  /* ---------- screens ---------- */
  function showCompose() {
    S.accepting = true;
    S.compose = renderCompose(host, t, S.view, {
      lang: ctx.lang,
      session: S.session,
      onPick: pick,
      onRemove: removeItem,
      onClear: () => {
        S.session.items.length = 0;
        S.compose.refresh();
        S.compose.showProblems([]);
      },
      onPreview: (id) => openPreview(t, { items: S.session.items, startId: id, onRemove: removeItem }),
      onStart: startSend,
    });
  }

  async function startSend() {
    const { session, view } = S;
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
      if (error instanceof ApiError && error.code === 'closed') {
        S.accepting = false;
        return renderClosed(host, t, { state: error.state || 'stopped' }, { lang: ctx.lang });
      }
      if (error instanceof ApiError && error.code === 'passcode_required') {
        S.passToken = ''; // the owner changed the passcode: ask again
        rememberPass('', 0);
        S.accepting = false;
        return showPasscode(null);
      }
      const key = error instanceof ApiError && t(`send.errors.${error.code}`) !== `send.errors.${error.code}` ? error.code : error instanceof ApiError && error.code === 'network' ? 'network' : 'server';
      S.compose.showProblems([t(`send.errors.${key}`)]);
    }
  }

  /** Remember the unfinished files of this send on this device (with file handles when the browser allows it). */
  async function remember(snapshot, force = false) {
    const now = Date.now();
    if (!force && now - (remember.last || 0) < 2000) return;
    remember.last = now;
    const resume = new Map(S.engine.persistable().map((p) => [p.id, p]));
    const files = snapshot.files.filter((f) => f.state !== 'done' && f.state !== 'cancelled').map((f) => ({ ...S.entries.get(f.id), resume: resume.get(f.id) ? { key: resume.get(f.id).key, session: resume.get(f.id).session } : null }));
    const record = { code, token: S.token, name: S.session.name, message: S.session.message };
    const metaOnly = files.map(({ file, handle, ...rest }) => rest);
    const withHandles = files.map(({ file, ...rest }) => rest);
    if (!files.length) return clearSend(code);
    if ((await saveSend({ ...record, files: withHandles })) === null) await saveSend({ ...record, files: metaOnly });
  }

  function beginUpload(token, entries) {
    S.accepting = false;
    S.token = token;
    S.entries = new Map(entries.map((e) => [e.id, { id: e.id, name: e.name, size: e.size, type: e.type, modified: e.modified, handle: e.handle || null, file: e.file }]));
    const again = S.view.sendAgain !== false;
    const view = createSendingView(host, t, {
      awake: S.awake,
      again,
      onPause: () => S.engine.pause(),
      onResume: () => S.engine.resume(),
      onStop: async () => {
        if (await confirmSheet({ title: t('send.stopConfirm.title'), text: t('send.stopConfirm.text'), confirmLabel: t('send.stop'), cancelLabel: t('send.stopConfirm.keep'), closeLabel: t('common.close'), danger: true })) S.engine.stop();
      },
      onRetry: (id) => S.engine.retry(id),
      onRetryAll: () => S.engine.snapshot().files.filter((f) => f.state === 'failed').forEach((f) => S.engine.retry(f.id)),
      onFinish: () => S.engine.finishNow(),
      onAgain: again_,
    });
    let last = '';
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
        view.update(snapshot);
        const ended = ['finished', 'closed', 'stopped'].includes(snapshot.state);
        if (ended && last !== snapshot.state) {
          S.awake.stop();
          clearSend(code);
          if (snapshot.state === 'finished') navigator.vibrate?.(20);
          announce(t('send.announce.ended'));
        } else if (!ended) remember(snapshot, snapshot.state !== last);
        last = snapshot.state;
      },
    });
    S.engine.add(entries.map((e) => ({ id: e.id, source: e.file, name: e.name, size: e.size, type: e.type, modified: e.modified, resume: e.resume })));
    S.awake.start();
    S.engine.start();
  }

  /** "Send more": a new send on the same link, with the same name and message. */
  function again_() {
    S.session.items = [];
    S.engine = null;
    showCompose();
  }

  /* ---------- carrying on an interrupted send ---------- */
  async function showResume(saved) {
    const total = saved.files.reduce((sum, f) => sum + f.size, 0);
    const wanted = saved.files.map((f) => ({ ...f }));
    const found = new Map();
    const status = el('p', { class: 'snd-problem', role: 'alert', hidden: true });
    const go = el('button', { class: 'ui-btn ui-btn-primary snd-wide', type: 'button' }, icon('play', { size: 16 }), t('send.resumeNow.continue'));
    const fresh = el('button', { class: 'ui-btn snd-wide', type: 'button' }, t('send.resumeNow.discard'));
    const again = el('input', { type: 'file', multiple: true, hidden: true });
    const missing = () => wanted.filter((f) => !found.has(f.id));
    const matchFrom = (files) => {
      for (const w of wanted) {
        if (found.has(w.id)) continue;
        const file = files.find((f) => sameFile(w, f));
        if (file) found.set(w.id, file);
      }
    };
    const begin = () => {
      S.session.name = saved.name || '';
      S.session.message = saved.message || '';
      beginUpload(saved.token, wanted.map((w) => ({ ...w, file: found.get(w.id) })));
    };
    go.addEventListener('click', async () => {
      go.disabled = true;
      for (const w of wanted) {
        if (w.handle && !found.has(w.id)) {
          try {
            if ((await w.handle.requestPermission({ mode: 'read' })) === 'granted') matchFrom([await w.handle.getFile()]);
          } catch {
            // the handle is gone or refused: the sender chooses the file again
          }
        }
      }
      go.disabled = false;
      if (!missing().length) return begin();
      status.textContent = t('send.resumeNow.missing', { names: missing().map((m) => m.name).slice(0, 5).join(', ') });
      status.hidden = false;
      again.click();
    });
    again.addEventListener('change', () => {
      matchFrom([...again.files]);
      again.value = '';
      if (!missing().length) return begin();
      status.textContent = t('send.resumeNow.missing', { names: missing().map((m) => m.name).slice(0, 5).join(', ') });
      status.hidden = false;
    });
    fresh.addEventListener('click', async () => {
      await clearSend(code);
      showCompose();
    });
    clear(host);
    host.append(el('section', { class: 'snd-card snd-state', 'aria-live': 'polite' }, el('span', { class: 'snd-state-icon' }, icon('rotate', { size: 28 })), el('h1', { class: 'snd-title', text: t('send.resumeNow.title') }), el('p', { class: 'snd-text', text: t('send.resumeNow.text', { count: saved.files.length, size: formatBytes(total) }) }), status, go, fresh, again));
  }

  /* ---------- loading ---------- */
  function showPasscode(saved) {
    renderPasscode(host, t, {
      onSubmit: async (passcode) => {
        try {
          const res = await linkPass(code, passcode);
          S.passToken = res.token;
          rememberPass(res.token, res.exp);
        } catch (error) {
          throw new Error(error instanceof ApiError && ['wrong_passcode', 'rate_limited'].includes(error.code) ? error.code : error instanceof ApiError && error.code === 'network' ? 'network' : 'server');
        }
        return saved ? showResume(saved) : showCompose();
      },
    });
  }

  async function load() {
    clear(host);
    host.append(el('div', { class: 'snd-card' }, skeleton(4)));
    try {
      S.view = await linkInfo(code);
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.code === 'not_found')) return renderClosed(host, t, { state: 'invalid' }, { lang: ctx.lang });
      clear(host);
      return host.append(el('div', { class: 'snd-card' }, errorView({ title: t('error.title'), text: t('error.text'), actionLabel: t('error.retry'), onAction: load })));
    }
    if (S.view.state !== 'ready') return renderClosed(host, t, S.view, { lang: ctx.lang });
    const saved = await loadSend(code);
    if (S.view.passcode && !S.passToken) S.passToken = recallPass();
    if (S.view.passcode && !S.passToken) return showPasscode(saved);
    return saved ? showResume(saved) : showCompose();
  }

  // Installing the page as an app, where the browser offers it.
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    installButton.hidden = false;
    installButton.onclick = async () => {
      installButton.hidden = true;
      try {
        await event.prompt();
      } catch {
        toast(t('send.errors.server'), { ms: 3000 });
      }
    };
  });

  clear(root);
  root.append(el('div', { class: 'snd-top' }, installButton, ctx.langToggle(), ctx.themeToggle()), host, footer, veil, input);
  load();
}
