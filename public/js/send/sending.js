/*
 * Purpose: the screens that follow Send (Layout A): progress (big percentage, speed and time left, the keep-open note, counts, the files
 *   being sent now), the "some files did not send" choice, and the end screens (done, closed by the owner, stopped).
 * Added: v1.3.0 (rebuilt as Layout A in v1.3.1)
 * Notes: it only draws from the engine's snapshots (uploader.js `snapshot()`); every action is a callback. A change of screen redraws; an
 *   update within a screen only touches bars and texts, so a button is never replaced under the finger. By default the list shows the files
 *   being sent, the failed ones and the next two; "Show all" opens the rest. Numbers are Latin digits in every language (O-03).
 */
import { el, clear, fill } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { formatBytes } from '../core/format.js';
import { fileKind } from './files.js';
import { CONTACT_URL } from './creator.js';
import { KIND_ICON } from './compose.js';
import { shortName } from './problems.js';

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
const ACTIVE = new Set(['starting', 'uploading', 'verifying', 'failed']);

/** Which rows are on screen while the list is folded: everything in motion or failed, then the next two waiting. */
export function visibleIds(files) {
  const ids = new Set(files.filter((f) => ACTIVE.has(f.state)).map((f) => f.id));
  files.filter((f) => f.state === 'queued').slice(0, 2).forEach((f) => ids.add(f.id));
  return ids;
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
 * @param {object} actions awake, again, before (files of this send that were through before a reload: {n, bytes}), onPause, onResume, onStop, onRetry, onRetryAll, onFinish, onAgain, onPreview
 * @returns {{update: (snapshot: object) => void}}
 */
export function createSendingView(host, t, actions) {
  let mode = '';
  let refs = null;
  let showAll = false;

  const fileText = (file) => (file.state === 'uploading' ? `${percent(file.sent, file.size)}%` : file.state === 'failed' ? t(`send.fileErrors.${file.error || 'unknown'}`) : t(`send.fileState.${file.state}`));

  function fileRow(file) {
    const meter = bar(percent(file.sent, file.size));
    const text = el('span', { class: 'snd-file-size' });
    const retry = el('button', { class: 'ui-btn ui-btn-compact', type: 'button', on: { click: () => actions.onRetry(file.id) } }, icon('rotate', { size: 14 }), t('send.retry'));
    const row = el('li', { class: 'snd-file snd-file-live', 'data-id': file.id }, el('button', { class: 'snd-file-main', type: 'button', 'aria-label': t('send.queue.preview', { name: file.name }), on: { click: () => actions.onPreview?.(file.id) } }, el('span', { class: 'snd-thumb' }, icon(KIND_ICON[fileKind(file)], { size: 20 })), el('span', { class: 'snd-file-text' }, el('span', { class: 'snd-file-name', text: file.name }), text, meter)), retry);
    return { row, meter, text, retry };
  }

  function progressScreen(s) {
    const big = el('p', { class: 'snd-percent' });
    const speed = el('p', { class: 'snd-speed' });
    const overall = bar(0);
    const figures = el('p', { class: 'snd-muted' });
    const keepTitle = el('strong', {});
    const keepBody = el('span', {});
    const done = el('strong', {});
    const busy = el('strong', {});
    const waiting = el('strong', {});
    const stat = (value, key) => el('div', { class: 'snd-stat' }, value, el('span', { text: t(`send.stats.${key}`) }));
    const toggle = el('button', { class: 'ui-btn', type: 'button' });
    const stop = el('button', { class: 'ui-btn', type: 'button', on: { click: () => actions.onStop() } }, icon('stop', { size: 16 }), t('send.stop'));
    const attention = el('div', { class: 'snd-attention', hidden: true }, el('p', { text: t('send.attention.text') }), el('div', { class: 'ui-actions' }, el('button', { class: 'ui-btn ui-btn-primary', type: 'button', on: { click: () => actions.onRetryAll() } }, icon('rotate', { size: 16 }), t('send.attention.retryAll')), el('button', { class: 'ui-btn', type: 'button', on: { click: () => actions.onFinish() } }, t('send.attention.finish'))));
    const rows = new Map();
    const list = el('ul', { class: 'snd-files' });
    const all = el('button', { class: 'ui-btn ui-btn-quiet snd-more', type: 'button', on: { click: () => { showAll = !showAll; paint(refs.last); } } });
    fill(
      host,
      el(
        'section',
        { class: 'snd-app snd-sending' },
        el('div', { class: 'snd-sum' }, el('h1', { class: 'snd-title snd-state-line', 'aria-live': 'polite' }), el('div', { class: 'snd-percent-row' }, big, speed), overall, figures, el('div', { class: 'snd-keep' }, icon('mobile-screen', { size: 20 }), el('p', {}, keepTitle, keepBody)), el('div', { class: 'snd-stats' }, stat(done, 'done'), stat(busy, 'busy'), stat(waiting, 'waiting')), attention),
        el('div', { class: 'snd-filesbox' }, list, all),
        el('div', { class: 'snd-dock' }, toggle, stop),
      ),
    );
    refs = { title: host.querySelector('.snd-state-line'), big, speed, overall, figures, keepTitle, keepBody, done, busy, waiting, toggle, attention, rows, list, all, last: s };
  }

  function paint(s) {
    refs.last = s;
    const value = percent(s.sent, s.total);
    const paused = s.state === 'paused';
    const attention = s.state === 'attention';
    const title = t(attention ? 'send.attention.title' : paused ? 'send.paused' : 'send.sending');
    if (refs.title.textContent !== title) refs.title.textContent = title;
    refs.big.textContent = `${value}%`;
    setBar(refs.overall, value);
    refs.figures.textContent = t('send.progress', { sent: formatBytes(s.sent), total: formatBytes(s.total) });
    refs.speed.textContent = s.state === 'running' && s.speed > 0 ? `${etaText(t, s.eta)}\n${formatBytes(s.speed)}/s` : '';
    refs.keepTitle.textContent = t(paused ? 'send.keep.pausedTitle' : 'send.keep.title');
    refs.keepBody.textContent = t('send.keep.text');
    refs.done.textContent = String((actions.before?.n || 0) + s.files.filter((f) => f.state === 'done').length);
    refs.busy.textContent = String(s.files.filter((f) => ['starting', 'uploading', 'verifying'].includes(f.state)).length);
    refs.waiting.textContent = String(s.files.filter((f) => f.state === 'queued').length);
    fill(refs.toggle, icon(paused ? 'play' : 'pause', { size: 16 }), t(paused ? 'send.resume' : 'send.pause'));
    refs.toggle.onclick = () => (paused ? actions.onResume() : actions.onPause());
    refs.toggle.hidden = attention;
    refs.attention.hidden = !attention;
    const visible = showAll ? null : visibleIds(s.files);
    for (const f of s.files) {
      let r = refs.rows.get(f.id);
      if (!r) {
        r = fileRow(f);
        refs.rows.set(f.id, r);
        refs.list.append(r.row);
      }
      r.row.hidden = f.state === 'cancelled' || Boolean(visible && !visible.has(f.id));
      r.row.dataset.state = f.state;
      r.text.textContent = fileText(f);
      setBar(r.meter, f.state === 'done' ? 100 : percent(f.sent, f.size));
      r.retry.hidden = f.state !== 'failed';
    }
    refs.all.hidden = !showAll && visible.size >= s.files.length;
    refs.all.textContent = showAll ? t('send.queue.less') : t('send.queue.all', { count: s.files.length });
  }

  function endScreen(s) {
    clear(host);
    const sent = s.files.filter((f) => f.state === 'done');
    const failed = s.files.filter((f) => f.state === 'failed' || f.state === 'queued');
    const count = (actions.before?.n || 0) + sent.length;
    const bytes = (actions.before?.bytes || 0) + sent.reduce((sum, f) => sum + f.size, 0);
    const key = s.state === 'finished' ? (count ? 'done' : 'nothing') : s.state; // closed | stopped
    const reason = ['paused', 'stopped', 'expired', 'full', 'invalid'].includes(s.closedState) ? s.closedState : 'stopped';
    const iconName = key === 'done' ? 'check' : key === 'closed' ? 'pause' : key === 'stopped' ? 'stop' : 'triangle-exclamation';
    const text = key === 'done' ? t('send.done.text', { count, size: formatBytes(bytes) }) : key === 'closed' ? t(`send.closedText.${reason}`) : key === 'stopped' ? t('send.stopped.text') : t('send.nothing.text');
    const offer = actions.again && (key === 'done' || key === 'stopped' || key === 'nothing');
    fill(
      host,
      el(
        'section',
        { class: `snd-app snd-end snd-end-${key}`, 'aria-live': 'polite' },
        el('span', { class: 'snd-end-icon' }, icon(iconName, { size: 30 })),
        el('h1', { class: 'snd-title', text: t(`send.${key === 'closed' ? 'closedTitle' : key}.title`) }),
        el('p', { class: 'snd-text', text }),
        (key === 'closed' || key === 'stopped') && count ? el('p', { class: 'snd-text', text: t('send.savedSoFar', { count, size: formatBytes(bytes) }) }) : null,
        failed.length && key !== 'closed'
          ? el('div', { class: 'snd-refused' }, el('p', { class: 'snd-failed-head' }, el('strong', { text: t('send.someFailed', { count: failed.length }) }), offer ? el('span', { text: t('send.failedLater') }) : null), el('ul', { class: 'snd-refused-list' }, failed.map((f) => el('li', { title: f.name, text: shortName(f.name) }))))
          : null,
        offer ? el('div', { class: 'snd-dock' }, el('button', { class: 'ui-btn ui-btn-primary snd-send', type: 'button', on: { click: () => actions.onAgain() } }, icon('plus', { size: 16 }), t('send.again'))) : null,
        el('p', { class: 'ui-hint snd-contact' }, t('send.contact'), ' ', el('a', { href: CONTACT_URL, target: '_blank', rel: 'noopener noreferrer', text: 'mdturzo.web.app/contact' })),
      ),
    );
    refs = null;
  }

  return {
    update(s) {
      const next = s.state === 'running' || s.state === 'paused' || s.state === 'attention' ? 'progress' : s.state === 'idle' ? 'idle' : `end-${s.state}`;
      if (next === 'idle') return;
      if (next !== mode) {
        mode = next;
        if (next === 'progress') progressScreen(s);
        else endScreen(s);
      }
      if (next === 'progress') paint(s);
    },
  };
}
