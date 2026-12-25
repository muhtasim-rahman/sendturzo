/*
 * Purpose: the screen while files go: a big percentage, speed and time left, the keep-open note, counts, Pause and Stop, and every file of
 *   the send in a box that scrolls; the "some files did not send" choice; and the result it hands on when the send ends.
 * Added: v1.3.0 (Layout A in v1.3.1; the two-column card and the full scrolling list in v1.3.2)
 * Notes: it only draws from the engine's snapshots (uploader.js `snapshot()`); every action is a callback. An update only touches bars and
 *   texts, so a button is never replaced under the finger. Files that were through before a reload are listed first. The list follows the
 *   file being sent unless the sender has scrolled it in the last few seconds. Numbers are Latin digits in every language (O-03).
 */
import { el, fill } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { formatBytes } from '../core/format.js';
import { fileKind } from './files.js';
import { KIND_ICON } from './compose.js';

/** "2h 5m", "4m 10s", "35s" with the language's unit letters. */
export function etaText(t, seconds) {
  if (seconds === null || !Number.isFinite(seconds)) return '';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const time = h ? `${h}${t('send.units.h')} ${m}${t('send.units.m')}` : m ? `${m}${t('send.units.m')} ${s}${t('send.units.s')}` : `${s}${t('send.units.s')}`;
  return t('send.eta', { time });
}

const percent = (sent, total) => (total > 0 ? Math.min(100, Math.floor((sent / total) * 100)) : 0);
const BUSY = new Set(['starting', 'uploading', 'verifying']);
const HANDS_OFF_MS = 4000;

/**
 * What a finished (or closed, or stopped) send came to. Pure (sender.test.mjs).
 * @param {object} s the engine's snapshot
 * @param {{name: string, size: number}[]} before files that were through before a reload
 */
export function resultOf(s, before = [], at = Math.floor(Date.now() / 1000)) {
  const short = (f) => ({ name: f.name, size: f.size });
  const sent = [...before.map(short), ...s.files.filter((f) => f.state === 'done').map(short)];
  const failed = s.files.filter((f) => f.state === 'failed' || f.state === 'queued').map((f) => ({ ...short(f), error: f.error || '', sent: f.sent || 0 }));
  return { state: s.state, reason: s.closedState || '', sent, failed, bytes: sent.reduce((sum, f) => sum + f.size, 0), at };
}

function bar(value) {
  const inner = el('span', { class: 'snd-bar-fill' });
  inner.style.width = `${value}%`;
  return el('span', { class: 'snd-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(value) }, inner);
}
const setBar = (node, value) => {
  node.firstChild.style.width = `${value}%`;
  node.setAttribute('aria-valuenow', String(value));
};

/**
 * @param {HTMLElement} host
 * @param {(key: string, params?: object) => string} t
 * @param {object} actions before, onPause, onResume, onStop, onRetry, onRetryAll, onFinish, onPreview, onEnded(result)
 * @returns {{update: (snapshot: object) => void}}
 */
export function createSendingView(host, t, actions) {
  const before = actions.before || [];
  let refs = null;
  let ended = false;

  function row(file, done) {
    const meter = done ? null : bar(percent(file.sent, file.size));
    const status = el('span', { class: 'snd-file-size', text: done ? `${formatBytes(file.size)} · ${t('send.fileState.done')}` : '' });
    const retry = done ? null : el('button', { class: 'ui-btn ui-btn-compact', type: 'button', hidden: true, on: { click: () => actions.onRetry(file.id) } }, icon('rotate', { size: 14 }), t('send.retry'));
    const mark = el('span', { class: 'snd-file-mark', hidden: !done }, icon('check', { size: 14 }));
    const node = el('li', { class: 'snd-file snd-file-live', 'data-id': file.id, 'data-state': done ? 'done' : 'queued' }, el('button', { class: 'snd-file-main', type: 'button', disabled: done ? true : null, 'aria-label': t('send.queue.preview', { name: file.name }), on: { click: () => actions.onPreview?.(file.id) } }, el('span', { class: 'snd-thumb' }, icon(KIND_ICON[fileKind(file)], { size: 18 })), el('span', { class: 'snd-file-text' }, el('span', { class: 'snd-file-name', text: file.name }), status, meter)), retry, mark);
    return { row: node, meter, status, retry, mark };
  }

  function draw() {
    const big = el('p', { class: 'snd-percent' });
    const speed = el('p', { class: 'snd-speed' });
    const overall = bar(0);
    const figures = el('p', { class: 'snd-muted' });
    const keepTitle = el('strong', {});
    const keep = el('div', { class: 'snd-keep' }, icon('mobile-screen', { size: 20 }), el('p', {}, keepTitle, el('span', { text: t('send.keep.text') })));
    const counts = { done: el('strong', {}), busy: el('strong', {}), waiting: el('strong', {}) };
    const stat = (key) => el('div', { class: 'snd-stat' }, counts[key], el('span', { text: t(`send.stats.${key}`) }));
    const toggle = el('button', { class: 'ui-btn', type: 'button' });
    const stop = el('button', { class: 'ui-btn', type: 'button', on: { click: () => actions.onStop() } }, icon('stop', { size: 16 }), t('send.stop'));
    const attention = el('div', { class: 'snd-attention', hidden: true }, el('p', { text: t('send.attention.text') }), el('div', { class: 'ui-actions' }, el('button', { class: 'ui-btn ui-btn-primary', type: 'button', on: { click: () => actions.onRetryAll() } }, icon('rotate', { size: 16 }), t('send.attention.retryAll')), el('button', { class: 'ui-btn', type: 'button', on: { click: () => actions.onFinish() } }, t('send.attention.finish'))));
    const title = el('h1', { class: 'snd-title snd-state-line', 'aria-live': 'polite' });
    const listTitle = el('strong', {});
    const listNote = el('span', { class: 'snd-muted' });
    const list = el('ul', { class: 'snd-files snd-list' }, before.map((f) => row(f, true).row));
    const rows = new Map();
    let touched = 0;
    const hands = () => {
      touched = Date.now();
    };
    for (const name of ['wheel', 'touchstart', 'pointerdown']) list.addEventListener(name, hands, { passive: true });
    fill(
      host,
      el(
        'section',
        { class: 'snd-app snd-grid snd-sending' },
        el('header', { class: 'snd-head' }, title),
        el('div', { class: 'snd-stage' }, el('div', { class: 'snd-filesbox' }, el('div', { class: 'snd-queue-head' }, el('p', {}, listTitle, listNote)), list)),
        el('div', { class: 'snd-body' }, el('div', { class: 'snd-percent-row' }, big, speed), overall, figures, el('div', { class: 'snd-stats' }, stat('done'), stat('busy'), stat('waiting')), keep, attention),
        el('div', { class: 'snd-dock' }, toggle, stop),
      ),
    );
    refs = { title, big, speed, overall, figures, keep, keepTitle, counts, toggle, attention, rows, list, listTitle, listNote, followed: '', quiet: () => Date.now() - touched > HANDS_OFF_MS };
  }

  const statusText = (file) => `${formatBytes(file.size)} · ${file.state === 'uploading' ? `${percent(file.sent, file.size)}%` : file.state === 'failed' ? t(`send.fileErrors.${file.error || 'unknown'}`) : t(`send.fileState.${file.state}`)}`;

  function paint(s) {
    const total = s.total + before.reduce((sum, f) => sum + f.size, 0);
    const sent = s.sent + before.reduce((sum, f) => sum + f.size, 0);
    const value = percent(sent, total);
    const paused = s.state === 'paused';
    const attention = s.state === 'attention';
    const title = t(attention ? 'send.attention.title' : paused ? 'send.paused' : 'send.sending');
    if (refs.title.textContent !== title) refs.title.textContent = title;
    refs.big.textContent = `${value}%`;
    setBar(refs.overall, value);
    refs.figures.textContent = t('send.progress', { sent: formatBytes(sent), total: formatBytes(total) });
    refs.speed.textContent = s.state === 'running' && s.speed > 0 ? `${etaText(t, s.eta)}\n${formatBytes(s.speed)}/s` : '';
    refs.keep.hidden = attention; // nothing is going up while it waits for a choice
    refs.keepTitle.textContent = t(paused ? 'send.keep.pausedTitle' : 'send.keep.title');
    const live = s.files.filter((f) => f.state !== 'cancelled');
    const done = before.length + live.filter((f) => f.state === 'done').length;
    refs.counts.done.textContent = String(done);
    refs.counts.busy.textContent = String(live.filter((f) => BUSY.has(f.state)).length);
    refs.counts.waiting.textContent = String(live.filter((f) => f.state === 'queued').length);
    refs.listTitle.textContent = t('send.queue.title', { count: before.length + live.length });
    refs.listNote.textContent = t('send.queue.sent', { count: done });
    fill(refs.toggle, icon(paused ? 'play' : 'pause', { size: 16 }), t(paused ? 'send.resume' : 'send.pause'));
    refs.toggle.onclick = () => (paused ? actions.onResume() : actions.onPause());
    refs.toggle.hidden = attention;
    refs.attention.hidden = !attention;
    let first = '';
    for (const f of s.files) {
      let r = refs.rows.get(f.id);
      if (!r) {
        r = row(f, false);
        refs.rows.set(f.id, r);
        refs.list.append(r.row);
      }
      r.row.hidden = f.state === 'cancelled';
      r.row.dataset.state = f.state;
      r.status.textContent = statusText(f);
      setBar(r.meter, f.state === 'done' ? 100 : percent(f.sent, f.size));
      r.meter.hidden = f.state === 'done';
      r.mark.hidden = f.state !== 'done';
      r.retry.hidden = f.state !== 'failed';
      if (!first && BUSY.has(f.state)) first = f.id;
    }
    // Follow the work: bring the first file being sent near the top of the box, unless the sender is looking around.
    if (first && first !== refs.followed && refs.quiet()) {
      refs.followed = first;
      const target = refs.rows.get(first).row;
      refs.list.scrollTo({ top: Math.max(0, target.offsetTop - refs.list.offsetTop - target.offsetHeight), behavior: 'smooth' });
    }
  }

  return {
    update(s) {
      if (s.state === 'idle' || ended) return;
      if (s.state === 'running' || s.state === 'paused' || s.state === 'attention') {
        if (!refs) draw();
        paint(s);
        return;
      }
      ended = true;
      actions.onEnded(resultOf(s, before));
    },
  };
}
