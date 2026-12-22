/*
 * Purpose: the screens that follow Send: the progress screen (overall bar, speed and time left, Pause / Resume / Stop, one row per file with
 *   its own bar and a Retry for failed ones), the "some files did not send" choice, and the end screens (done, closed by the owner, stopped).
 * Added: v1.3.0
 * Notes: it only draws from the engine's snapshots (uploader.js `snapshot()`); every action is a callback. A change of screen redraws the card;
 *   an update within the same screen only touches the bars and texts, so a button being pressed is never replaced under the finger. The
 *   done screen names the contact line (mdturzo.web.app/contact) for trouble and offers "Send more" when the link allows another send. Numbers are
 *   Latin digits in every language (O-03). Screen readers are told about screen changes through the live region of the card, not per percent.
 */
import { el, clear } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { formatBytes } from '../core/format.js';
import { fileKind } from './files.js';
import { CONTACT_URL } from './creator.js';

const KIND_ICON = { image: 'image', video: 'film', audio: 'music', pdf: 'file-lines', text: 'file-lines', other: 'file' };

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

function bar(value) {
  const fill = el('span', { class: 'snd-bar-fill' });
  fill.style.width = `${value}%`;
  return el('span', { class: 'snd-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(value) }, fill);
}
const setBar = (node, value) => {
  node.firstChild.style.width = `${value}%`;
  node.setAttribute('aria-valuenow', String(value));
};

/**
 * @param {HTMLElement} host
 * @param {(key: string, params?: object) => string} t
 * @param {{awake: {supported: boolean}, again: boolean, onPause: Function, onResume: Function, onStop: Function, onRetry: (id: string) => void, onRetryAll: Function, onFinish: Function, onAgain: Function}} actions
 * @returns {{update: (snapshot: object) => void}}
 */
export function createSendingView(host, t, actions) {
  let mode = '';
  let refs = null;

  function fileText(file) {
    if (file.state === 'uploading') return `${percent(file.sent, file.size)}%`;
    if (file.state === 'failed') return t(`send.fileErrors.${file.error}`) || t('send.fileErrors.unknown');
    return t(`send.fileState.${file.state}`);
  }

  function fileRow(file) {
    const value = percent(file.sent, file.size);
    const meter = bar(value);
    const text = el('span', { class: 'snd-file-size', text: fileText(file) });
    const retry = el('button', { class: 'ui-btn ui-btn-compact', type: 'button', hidden: file.state !== 'failed', on: { click: () => actions.onRetry(file.id) } }, icon('rotate', { size: 14 }), t('send.retry'));
    const row = el('li', { class: 'snd-file snd-file-live', 'data-id': file.id, 'data-state': file.state }, el('span', { class: 'snd-thumb', 'data-kind': fileKind(file) }, icon(KIND_ICON[fileKind(file)], { size: 20 })), el('span', { class: 'snd-file-text' }, el('span', { class: 'snd-file-name', text: file.name }), text, meter), retry);
    return { row, meter, text, retry };
  }

  function progressScreen(s) {
    clear(host);
    const title = el('h1', { class: 'snd-title' });
    const overallBar = bar(0);
    const figures = el('p', { class: 'snd-figures' });
    const speedLine = el('p', { class: 'ui-hint snd-speed' });
    const toggle = el('button', { class: 'ui-btn', type: 'button' });
    const stop = el('button', { class: 'ui-btn ui-btn-quiet', type: 'button', on: { click: () => actions.onStop() } }, icon('stop', { size: 16 }), t('send.stop'));
    const attention = el('div', { class: 'snd-attention', hidden: true }, el('p', { class: 'snd-text', text: t('send.attention.text') }), el('div', { class: 'ui-actions' }, el('button', { class: 'ui-btn ui-btn-primary', type: 'button', on: { click: () => actions.onRetryAll() } }, icon('rotate', { size: 16 }), t('send.attention.retryAll')), el('button', { class: 'ui-btn', type: 'button', on: { click: () => actions.onFinish() } }, t('send.attention.finish'))));
    const rows = new Map();
    const list = el('ul', { class: 'snd-files snd-files-live' });
    for (const f of s.files) {
      const r = fileRow(f);
      rows.set(f.id, r);
      list.append(r.row);
    }
    host.append(
      el('section', { class: 'snd-card snd-sending', 'aria-live': 'polite' }, title, overallBar, figures, speedLine, el('p', { class: 'ui-hint snd-keep' }, icon('mobile-screen', { size: 14 }), el('span', { text: t(actions.awake.supported ? 'send.awake' : 'send.keepOpen') })), attention, el('div', { class: 'ui-actions snd-controls' }, toggle, stop), list),
    );
    refs = { title, overallBar, figures, speedLine, toggle, attention, rows, list };
  }

  function paintProgress(s) {
    const value = percent(s.sent, s.total);
    const paused = s.state === 'paused';
    refs.title.textContent = t(s.state === 'attention' ? 'send.attention.title' : paused ? 'send.paused' : 'send.sending');
    setBar(refs.overallBar, value);
    refs.figures.textContent = `${value}% · ${t('send.progress', { sent: formatBytes(s.sent), total: formatBytes(s.total) })}`;
    refs.speedLine.textContent = s.state === 'running' && s.speed > 0 ? [`${formatBytes(s.speed)}/s`, etaText(t, s.eta)].filter(Boolean).join(' · ') : '';
    refs.toggle.replaceChildren(icon(paused ? 'play' : 'pause', { size: 16 }), t(paused ? 'send.resume' : 'send.pause'));
    refs.toggle.onclick = () => (paused ? actions.onResume() : actions.onPause());
    refs.toggle.hidden = s.state === 'attention';
    refs.attention.hidden = s.state !== 'attention';
    for (const f of s.files) {
      let r = refs.rows.get(f.id);
      if (!r) {
        r = fileRow(f);
        refs.rows.set(f.id, r);
        refs.list.append(r.row);
      }
      r.row.dataset.state = f.state;
      r.row.hidden = f.state === 'cancelled';
      r.text.textContent = fileText(f);
      setBar(r.meter, f.state === 'done' ? 100 : percent(f.sent, f.size));
      r.retry.hidden = f.state !== 'failed';
    }
  }

  function endScreen(s) {
    clear(host);
    const sentFiles = s.files.filter((f) => f.state === 'done');
    const failed = s.files.filter((f) => f.state === 'failed' || f.state === 'queued').length;
    const bytes = sentFiles.reduce((sum, f) => sum + f.size, 0);
    const key = s.state === 'finished' ? (sentFiles.length ? 'done' : 'nothing') : s.state; // closed | stopped
    const reason = s.state === 'closed' ? (['paused', 'stopped', 'expired', 'full', 'invalid'].includes(s.closedState) ? s.closedState : 'stopped') : '';
    const iconName = key === 'done' ? 'circle-check' : key === 'closed' ? 'pause' : key === 'stopped' ? 'stop' : 'triangle-exclamation';
    const text = key === 'done' ? t('send.done.text', { count: sentFiles.length, size: formatBytes(bytes) }) : key === 'closed' ? t(`send.closedText.${reason}`) : key === 'stopped' ? t('send.stopped.text') : t('send.nothing.text');
    host.append(
      el(
        'section',
        { class: `snd-card snd-state snd-end snd-end-${key}`, 'aria-live': 'polite' },
        el('span', { class: 'snd-state-icon' }, icon(iconName, { size: 30 })),
        el('h1', { class: 'snd-title', text: t(`send.${key === 'closed' ? 'closedTitle' : key}.title`) }),
        el('p', { class: 'snd-text', text: text }),
        (key === 'closed' || key === 'stopped') && sentFiles.length ? el('p', { class: 'snd-text', text: t('send.savedSoFar', { count: sentFiles.length, size: formatBytes(bytes) }) }) : null,
        failed && key === 'done' ? el('p', { class: 'snd-problem', text: t('send.someFailed', { count: failed }) }) : null,
        actions.again && (key === 'done' || key === 'stopped' || key === 'nothing') ? el('button', { class: 'ui-btn ui-btn-primary snd-wide', type: 'button', on: { click: () => actions.onAgain() } }, icon('plus', { size: 16 }), t('send.again')) : null,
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
      if (next === 'progress') paintProgress(s);
    },
  };
}
