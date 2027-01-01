/*
 * Purpose: the sender's page /send/<code>: asks the Worker about the link, and then runs the whole send: passcode, choosing files, the queue,
 *   starting the send, uploading and the result. It keeps everything on the device so a reload or a closed tab loses nothing.
 * Added: v1.0.0 (a placeholder until v1.2.0; sending in v1.3.0; persistence in v1.3.1; new screens, the countdown, live refresh, the sent
 *   list and error summary in v1.3.2; a used-up device sees the limit screen, and the device-language choice, in v1.3.3)
 * Notes: this file only joins the parts in send/: compose, sending, done, view-state, resume, keeper (what is saved), run (the upload itself),
 *   preview, countdown, report, source-sheet, drop-veil, notice. The Worker answers with the link's public view only. While somebody is
 *   active the link is asked again every 30 s (core/live.js) and only a change redraws. A send that was already admitted carries on after a
 *   reload even when the link has since reached its limit. A change of language draws the current screen again without stopping anything.
 */
import { el, clear, fill, skeleton, errorView, announce, toast, versionTag } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, linkInfo, linkMedia, linkPass, sendStart } from '../core/api.js';
import { savedProof, withHuman } from '../core/human.js';
import { formatBytes } from '../core/format.js';
import { createLive } from '../core/live.js';
import { renderClosed, renderPasscode } from '../send/view-state.js';
import { readSaved, renderResume } from '../send/resume.js';
import { renderCompose } from '../send/compose.js';
import { outcomeOf, renderDone } from '../send/done.js';
import { buildReport, deviceLine, reportBlock } from '../send/report.js';
import { startRun } from '../send/run.js';
import { sameFile, validateFiles } from '../send/files.js';
import { creatorCard, recordNotice } from '../send/creator.js';
import { keepAwake } from '../send/keepawake.js';
import { openPreview } from '../send/preview.js';
import { createDraftStore } from '../send/draft-store.js';
import { createKeeper } from '../send/keeper.js';
import { noticeBanner } from '../send/notice.js';
import { countdownChip } from '../send/countdown.js';
import { createInstall, installButton, installCard } from '../send/install-card.js';
import { createMediaPopup } from '../send/media-popup.js';
import { prefs } from '../core/store.js';
import { openSources } from '../send/source-sheet.js';
import { dropVeil } from '../send/drop-veil.js';
import { deviceId, deviceInfo, recallPass, rememberPass } from '../send/env.js';
import { pickLang } from '../core/lang.js';

const newId = () => `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const toItem = (entry) => ({ id: entry.id || newId(), file: entry.file, handle: entry.handle || null, name: entry.file.name, size: entry.file.size, type: entry.file.type, modified: entry.file.lastModified, copy: Boolean(entry.copy) });
const overLimit = (reason) => reason === 'too_many_files' || reason === 'too_big_total';
const LIVE = ['running', 'paused', 'attention'];
/** A send that was admitted before may carry on in these states. */
const CARRY_ON = ['ready', 'full', 'device_full', 'device_wait'];
/** This device has no send left: it sees that, not the result of its last send (v1.3.3). */
const USED_UP = ['device_full', 'device_wait'];
/** The language a link asks for; `auto` = the sender's own device. */
const languageOf = (view) => (view.language === 'auto' ? pickLang(navigator.languages) : view.language);
/** Errors the sender can put right; anything else also gets the summary to pass on. */
const OWN_FAULT = ['name_required', 'message_required', 'too_many_files', 'too_big_total', 'rate_limited'];
const signature = (view) => JSON.stringify({ ...view, now: 0 });
const touchDevice = () => matchMedia('(pointer: coarse)').matches;

export async function mount(ctx) {
  const { root } = ctx;
  const t = (key, params) => ctx.t(key, params);
  const code = location.pathname.split('/').filter(Boolean)[1] || '';
  if (!code) return location.replace('/'); // v1.4.1: nothing to show without an ID
  const store = createDraftStore();
  const did = deviceId();
  root.classList.remove('ui-entry');
  const countdown = countdownChip(t, { onEnd: () => refresh(true) });
  const tools = el('div', { class: 'snd-tools' });
  const noticeHost = el('div', { class: 'snd-notice-host' });
  const host = el('div', { class: 'snd-screen' });
  const footer = el('footer', { class: 'snd-footer' });
  const page = el('div', { class: 'snd-page', 'data-width': 'narrow' }, el('div', { class: 'snd-top' }, countdown.element, tools), noticeHost, host, footer);
  const input = el('input', { type: 'file', multiple: true, hidden: true, tabindex: '-1', 'aria-hidden': 'true' });
  const install = createInstall({ t, onChange: () => {
    if (!install.visible()) document.querySelector('.snd-getapp')?.remove();
    drawChrome();
  } });
  // v1.4.0: the header offers the install button, except on a success page that shows the install banner itself. On a narrow screen
  // with the button, the time left sits at the bottom above the developer card; without it, it stays in the header.
  const narrow = window.matchMedia('(max-width: 559px)');
  const headerInstall = () => install.visible() && !page.querySelector('.snd-getapp');
  const placeCountdown = () => {
    if (narrow.matches && headerInstall()) footer.prepend(countdown.element);
    else page.querySelector('.snd-top').prepend(countdown.element);
  };
  narrow.addEventListener('change', placeCountdown);
  function drawTools() {
    fill(tools, headerInstall() ? installButton(t, () => install.run()) : null, ctx.langToggle(), ctx.themeToggle());
    placeCountdown();
  }

  const session = { name: '', message: '', items: [], lost: [], later: [], refused: [], open: new Set() };
  const S = { view: null, sig: '', screen: '', passToken: '', compose: null, engine: null, sender: null, last: null, entries: new Map(), token: '', run: '', ready: false, accepting: false, redraw: null, awake: keepAwake(), before: [], result: null, blockedSaid: false, version: '' };
  const keeper = createKeeper({ store, code, S, session });
  const { persist, keepCopy, showKept } = keeper;
  const veil = dropVeil({ t, accepting: () => S.accepting, onFiles: (entries) => addFiles(entries) });
  fetch('/app.json').then((res) => res.json()).then((app) => {
    S.version = app.version || '';
  }, () => {});

  // v1.4.0: the owner's photo or video: offered once on the choosing screen, never over an upload or another popup.
  const media = createMediaPopup({
    t,
    code,
    fetchMedia: (pass) => linkMedia(code, pass, { human: savedProof() }).then((res) => res.media),
    canOpen: () => S.screen === 'compose' && !document.querySelector('.ui-sheet-backdrop') && !(S.token && LIVE.includes(S.last?.state)),
  });
  const syncMedia = () => media.sync(S.view, S.passToken);

  function drawChrome() {
    fill(footer, media.chip, creatorCard(t), recordNotice(t), versionTag()); // v1.4.0: the attachment's button sits low, out of the way
    drawTools();
    veil.paint();
    countdown.paint();
    fill(noticeHost, S.view && S.view.state === 'ready' ? noticeBanner(t, { code, text: S.view.note, closable: S.view.noteClose !== false }) : null);
    syncMedia();
  }

  /** Every screen says how wide it is and how to draw itself, so a change of language can do it again. A new screen slides in. */
  function screenOf(name, width, draw) {
    const changed = name !== S.screen;
    S.screen = name;
    S.redraw = draw;
    page.dataset.width = width;
    draw();
    drawTools(); // the success page shows its own install banner instead of the header's button
    if (!changed) return;
    if (name === 'compose') syncMedia();
    host.classList.remove('snd-enter');
    void host.offsetWidth; // starts the animation again
    host.classList.add('snd-enter');
    if (window.scrollY > 0) window.scrollTo(0, 0); // on a phone the next step starts at the top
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
      // v1.3.4: a file that is held is listed from the hold list itself, so adding more never hides the ones already there.
      if (S.view.sendAgain !== false && overLimit(r.reason)) {
        if (!session.later.some((x) => sameFile(x, r.file))) session.later.push({ ...item, later: true, reason: r.reason });
      } else session.refused.push({ name: r.file.name, reason: r.reason });
    }
    session.later = session.later.filter((x) => !accepted.some((file) => sameFile(x, file))); // it fits now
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
    // A phone or tablet is asked where from (gallery, camera, video, audio, files).
    if (touchDevice()) return openSources(t, (files) => addFiles(files.map((file) => ({ file }))));
    if (typeof window.showOpenFilePicker === 'function') {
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

  /* ---------- screens ---------- */
  const closed = (view) => {
    S.accepting = false;
    screenOf(`closed-${view.state}`, 'narrow', () => renderClosed(host, t, view, { lang: ctx.lang }));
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
    screenOf('compose', 'wide', () => {
      S.accepting = true;
      S.ready = true;
      S.compose = renderCompose(host, t, S.view, {
        lang: ctx.lang,
        session,
        onPick: pick,
        onRemove: removeItem,
        onClear: () => {
          forget([...session.items, ...session.later]);
          Object.assign(session, { items: [], later: [], refused: [] });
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

  const reportText = ({ sent = 0, total = 0, result = '', reason = '', failed = [], at = Math.floor(Date.now() / 1000) }) =>
    buildReport({ code, version: S.version, time: `${new Date(at * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`, device: deviceLine(), sent, total, result, reason, failed });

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
    const bytes = session.items.reduce((sum, i) => sum + i.size, 0);
    try {
      const res = await withHuman(t, (human) => sendStart({ code, name, message, pass: S.passToken, did, files: session.items.length, bytes, device: deviceInfo(), ...(human ? { human } : {}) }));
      S.view = { ...S.view, sendAgain: res.again };
      S.limit = res.why ? { why: res.why, until: res.wait ? Math.floor(Date.now() / 1000) + res.wait : 0 } : null;
      S.sig = signature(S.view);
      beginUpload(res.token, session.items.map((i) => ({ ...i })));
    } catch (error) {
      if (error instanceof ApiError && error.code === 'closed') return closed({ state: error.state || 'stopped', again: error.retryAfter ? Math.floor(Date.now() / 1000) + error.retryAfter : 0 });
      if (error instanceof ApiError && error.code === 'passcode_required') {
        S.passToken = ''; // the owner changed the passcode: ask again
        rememberPass(code, '', 0);
        return showPasscode(showCompose);
      }
      const known = error instanceof ApiError && t(`send.errors.${error.code}`) !== `send.errors.${error.code}`;
      const shown = known ? error.code : 'server';
      const summary = OWN_FAULT.includes(shown) ? null : reportBlock(t, reportText({ result: `Could not start: ${session.items.length} files, ${formatBytes(bytes)}`, reason: error instanceof ApiError ? `${error.code} (${error.status || 0})` : 'unexpected' }), { contact: S.view.contact });
      S.compose.showProblems([t(`send.errors.${shown}`)], summary);
    }
  }

  function showDone(result) {
    S.result = result;
    S.accepting = false;
    S.ready = true;
    const outcome = outcomeOf(result);
    screenOf('done', result.sent.length || result.failed.length || outcome !== 'stopped' ? 'wide' : 'narrow', () => {
      const offer = S.view.state === 'ready' && S.view.sendAgain !== false && outcome !== 'closed';
      const trouble = result.failed.length > 0 || outcome === 'nothing' || outcome === 'closed';
      const report = trouble
        ? reportBlock(t, reportText({ sent: result.sent.length, total: result.sent.length + result.failed.length, reason: result.reason ? `link ${result.reason}` : '', failed: result.failed, at: result.at }), { contact: S.view.contact })
        : null;
      // v1.3.4: why this was the last one (from the start of the send, or from the link as it is now after a reload).
      const limit = result.limit?.why || ({ device_full: 'device', device_wait: 'hour', full: 'full' }[S.view.state] ?? (S.view.sendAgain === false ? 'once' : ''));
      const wait = result.limit?.until ? Math.max(0, result.limit.until - Math.floor(Date.now() / 1000)) : 0;
      renderDone(host, t, result, { onAgain: offer ? sendMore : null, report, held: session.later, limit, wait, app: outcome === 'done' ? installCard(t, install) : null });
    });
  }

  /** The send is over: keep the result and what did not go, and show it. */
  function ended(result) {
    S.awake.stop();
    const left = S.engine.snapshot().files.filter((f) => f.state !== 'done' && f.state !== 'cancelled').map((f) => S.entries.get(f.id)).filter(Boolean);
    session.later.unshift(...left.map((e) => ({ ...e, later: true, resume: null })));
    S.token = ''; // this send is over: what is saved now must not try to carry it on
    showDone({ ...result, limit: S.limit || null });
    persist(true);
    if (result.state === 'finished') navigator.vibrate?.(20);
    announce(t('send.announce.ended'));
  }

  function beginUpload(token, entries, before = []) {
    startRun({ S, session, store, code, t, host, persist, screenOf, onEnded: ended }, token, entries, before);
  }

  /** "Send more": a new send on the same link, with the same name and message, and whatever did not fit or did not go. */
  function sendMore() {
    const waiting = session.later.splice(0);
    Object.assign(S, { token: '', run: '', engine: null, sender: null, result: null, entries: new Map(), before: [] });
    Object.assign(session, { items: [], refused: [] });
    accept(waiting);
    showCompose();
    persist();
  }

  /* ---------- after a reload ---------- */
  function showResume(saved, read) {
    screenOf('resume', 'narrow', () =>
      renderResume(host, t, {
        saved,
        read,
        onReady: (files, later) => {
          session.later = later;
          beginUpload(saved.token, files, read.done);
        },
        onDiscard: async () => {
          await store.remove(code);
          if (S.view.state === 'ready') showCompose();
          else closed(S.view);
        },
      }),
    );
  }

  async function open(saved) {
    if (!saved) return showCompose();
    session.name = saved.name || '';
    session.message = saved.message || '';
    const read = await readSaved(saved, (id) => store.file(code, id));
    if (saved.token) {
      if (read.lost.some((f) => !f.later)) return showResume(saved, read);
      session.later = read.found.filter((f) => f.later);
      toast(t('send.resumedToast'), { ms: 3500 });
      return beginUpload(saved.token, read.found.filter((f) => !f.later), read.done);
    }
    if (saved.result) {
      session.later = read.found;
      return showDone(saved.result);
    }
    Object.assign(session, { items: [], later: [], lost: read.lost });
    accept([...read.found].sort((a, b) => Number(a.later) - Number(b.later)));
    return showCompose();
  }

  /* ---------- loading and keeping up ---------- */
  function showPasscode(next) {
    S.accepting = false;
    screenOf('passcode', 'narrow', () =>
      renderPasscode(host, t, {
        code,
        onSubmit: async (passcode) => {
          try {
            const res = await withHuman(t, (human) => linkPass(code, passcode, { human }));
            S.passToken = res.token;
            rememberPass(code, res.token, res.exp);
          } catch (error) {
            throw new Error(error instanceof ApiError && ['wrong_passcode', 'rate_limited', 'network'].includes(error.code) ? error.code : 'server');
          }
          await next();
        },
      }),
    );
  }

  /** Show what the link says, using what is saved on this device. */
  async function arrive() {
    const saved = await store.load(code);
    const { state } = S.view;
    if (saved?.token && CARRY_ON.includes(state)) return open(saved); // admitted before: no passcode and no limit stands in the way
    if (saved?.result && !saved.token && !USED_UP.includes(state)) return open(saved);
    if (state !== 'ready') {
      if (['expired', 'invalid'].includes(state)) store.remove(code); // paused or closed links can open again: the files are kept
      return closed(S.view);
    }
    if (S.view.passcode && !S.passToken) S.passToken = recallPass(code);
    if (S.view.passcode && !S.passToken) return showPasscode(() => open(saved));
    return open(saved);
  }

  async function load() {
    screenOf('loading', 'narrow', () => fill(host, el('div', { class: 'snd-card' }, skeleton(5))));
    try {
      S.view = await withHuman(t, (human) => linkInfo(code, { did, first: true, human }));
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.code === 'not_found')) {
        store.remove(code);
        if (prefs.get('lastLink') === code) prefs.remove('lastLink');
        return closed({ state: 'invalid' });
      }
      return screenOf('error', 'narrow', () => fill(host, el('div', { class: 'snd-card' }, errorView({ error, title: t('error.title'), text: t('error.text'), actionLabel: t('error.retry'), onAction: load, detailLabels: { details: t('error.details'), copy: t('error.copy'), copied: t('common.copied') } }))));
    }
    S.sig = signature(S.view);
    prefs.set('lastLink', code); // v1.3.4: where the installed app opens
    const wanted = languageOf(S.view);
    if (!ctx.chosen() && wanted && wanted !== ctx.lang) await ctx.setLang(wanted, { keep: false });
    countdown.set(S.view);
    drawChrome();
    await arrive();
    createLive({ run: () => refresh() });
  }

  /** Ask again; only a difference changes the screen. `force` is the countdown reaching zero. */
  async function refresh(force = false) {
    if (!S.view || S.screen === 'loading' || S.screen === 'error') return;
    let view;
    try {
      view = await linkInfo(code, { did, human: savedProof() });
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) return;
      view = { state: 'invalid' };
    }
    if (signature(view) === S.sig && !force) return;
    const before = S.view;
    S.view = { ...view, sendAgain: view.sendAgain ?? before.sendAgain };
    S.sig = signature(view);
    countdown.set(S.view);
    if (S.token && LIVE.includes(S.last?.state)) {
      if (!CARRY_ON.includes(view.state)) S.engine.check(); // the engine closes the send itself
      return drawChrome();
    }
    if (!ctx.chosen() && languageOf(view) && languageOf(view) !== ctx.lang) await ctx.setLang(languageOf(view), { keep: false });
    drawChrome();
    if (S.screen === 'done') return S.redraw();
    if (view.state !== 'ready') return closed(view);
    if (S.screen.startsWith('closed')) return arrive(); // the owner opened it again
    if (S.screen === 'compose') {
      // Redraw with the new words and limits without taking the cursor away from a sender who is typing.
      const active = document.activeElement;
      const id = active?.id;
      const range = id && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;
      S.redraw();
      const again = id ? document.getElementById(id) : null;
      again?.focus({ preventScroll: true });
      if (again && range) again.setSelectionRange(...range);
    }
    return null;
  }

  /* ---------- the page itself ---------- */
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
  root.append(page, veil.element, input);
  drawChrome();
  store.purge().then(load, load);
}
