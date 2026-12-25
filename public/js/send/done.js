/*
 * Purpose: the screen after a send: what came of it, the list of the files that arrived, the ones that did not, the error summary, and
 *   "Send more".
 * Added: v1.3.2 (this was part of sending.js)
 * Notes: it draws from the result object of `resultOf` (sending.js), which the page also keeps on the device, so a reload shows the same
 *   screen again. The error summary appears when something went wrong: failed files, a link closed mid-way, or nothing sent at all.
 */
import { el, clear } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { formatBytes } from '../core/format.js';
import { fileKind } from './files.js';
import { KIND_ICON } from './compose.js';
import { CONTACT_URL } from './creator.js';

const REASONS = ['paused', 'stopped', 'expired', 'full', 'invalid'];

/** `done`, `nothing`, `closed` or `stopped`. */
export const outcomeOf = (result) => (result.state === 'finished' ? (result.sent.length ? 'done' : 'nothing') : result.state === 'closed' ? 'closed' : 'stopped');

const ICONS = { done: 'check', closed: 'pause', stopped: 'stop', nothing: 'triangle-exclamation' };

function fileList(files, note) {
  return el(
    'ul',
    { class: 'snd-files snd-list snd-list-compact' },
    files.map((f) => el('li', { class: 'snd-file' }, el('span', { class: 'snd-thumb' }, icon(KIND_ICON[fileKind({ name: f.name, type: '' })], { size: 14 })), el('span', { class: 'snd-file-name', text: f.name }), el('span', { class: 'snd-file-size', text: note(f) }))),
  );
}

/**
 * @param {HTMLElement} host
 * @param {object} result
 * @param {object} actions onAgain (null when another send is not offered), report (a node or null)
 */
export function renderDone(host, t, result, { onAgain = null, report = null } = {}) {
  clear(host);
  const key = outcomeOf(result);
  const count = result.sent.length;
  const size = formatBytes(result.bytes);
  const reason = REASONS.includes(result.reason) ? result.reason : 'stopped';
  const text = key === 'done' ? t('send.done.text', { count, size }) : key === 'closed' ? t(`send.closedText.${reason}`) : key === 'stopped' ? t('send.stopped.text') : t('send.nothing.text');
  const sentBlock = count ? el('section', { class: 'snd-result' }, el('p', { class: 'snd-result-head' }, el('strong', { text: t('send.done.list', { count }) }), el('span', { class: 'snd-muted', text: size })), fileList(result.sent, (f) => formatBytes(f.size))) : null;
  const failedBlock = result.failed.length
    ? el('section', { class: 'snd-result snd-result-bad' }, el('p', { class: 'snd-result-head' }, el('strong', { text: t('send.someFailed', { count: result.failed.length }) })), fileList(result.failed, (f) => t(`send.fileErrors.${f.error || 'unknown'}`)))
    : null;
  host.append(
    el(
      'section',
      { class: `snd-app snd-grid snd-done snd-done-${key}${sentBlock || failedBlock || report ? '' : ' snd-done-bare'}`, 'aria-live': 'polite' },
      el('header', { class: 'snd-head' }, el('span', { class: 'snd-badge' }, icon(ICONS[key], { size: 28 })), el('h1', { class: 'snd-title', text: t(`send.${key === 'closed' ? 'closedTitle' : key}.title`) }), el('p', { class: 'snd-text', text }), (key === 'closed' || key === 'stopped') && count ? el('p', { class: 'snd-text', text: t('send.savedSoFar', { count, size }) }) : null),
      el('div', { class: 'snd-stage' }, sentBlock, failedBlock, report),
      el('div', { class: 'snd-body' }, result.failed.length && onAgain ? el('p', { class: 'snd-text', text: t('send.failedLater') }) : null),
      el('div', { class: 'snd-dock' }, onAgain ? el('button', { class: 'ui-btn ui-btn-primary snd-send', type: 'button', on: { click: () => onAgain() } }, icon('plus', { size: 16 }), t('send.again')) : null, el('p', { class: 'ui-hint snd-contact' }, t('send.contact'), ' ', el('a', { href: CONTACT_URL, target: '_blank', rel: 'noopener noreferrer', text: 'mdturzo.web.app/contact' }))),
    ),
  );
}
