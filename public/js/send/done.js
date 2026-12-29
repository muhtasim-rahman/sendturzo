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

const LIMITS = ['once', 'device', 'hour', 'full'];
const NAMES_SHOWN = 3;

/** v1.3.4: why there is no "Send more". */
function limitNote(t, limit, wait) {
  if (!LIMITS.includes(limit)) return null;
  const minutes = Math.max(1, Math.ceil(wait / 60));
  const key = limit === 'hour' && !wait ? 'hourPlain' : limit;
  return el('p', { class: 'snd-note', role: 'note' }, icon('circle-info', { size: 15 }), el('span', { text: t(`send.limit.${key}`, { minutes }) }));
}

/** v1.3.4: what is still waiting, and what to do with it. */
function heldNote(t, held, again) {
  if (!held.length) return null;
  const names = held.slice(0, NAMES_SHOWN).map((f) => f.name).join(', ');
  const more = held.length > NAMES_SHOWN ? ` ${t('send.held.more', { n: held.length - NAMES_SHOWN })}` : '';
  return el('p', { class: 'snd-note snd-held', role: 'note' }, icon('clock', { size: 15 }), el('span', {}, el('strong', { text: t(again ? 'send.held.again' : 'send.held.stay', { count: held.length }) }), el('span', { class: 'snd-held-names', text: `${names}${more}` })));
}

/**
 * @param {HTMLElement} host
 * @param {object} result
 * @param {object} actions onAgain (null when another send is not offered), report (a node or null), held (files waiting for another
 *   send), limit ('once'|'device'|'hour'|'full'|''), wait (seconds until the hourly limit frees one), app (the install card or null)
 */
export function renderDone(host, t, result, { onAgain = null, report = null, held = [], limit = '', wait = 0, app = null } = {}) {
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
      el('div', { class: 'snd-body' }, onAgain ? null : limitNote(t, limit, wait), app),
      el('div', { class: 'snd-dock' }, onAgain ? el('button', { class: 'ui-btn ui-btn-primary snd-send', type: 'button', on: { click: () => onAgain() } }, icon('plus', { size: 16 }), t('send.again')) : null, heldNote(t, held, Boolean(onAgain)), el('p', { class: 'ui-hint snd-contact' }, t('send.contact'), ' ', el('a', { href: CONTACT_URL, target: '_blank', rel: 'noopener noreferrer', text: 'mdturzo.web.app/contact' }))),
    ),
  );
}
