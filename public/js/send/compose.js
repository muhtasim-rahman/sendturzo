/*
 * Purpose: the sender's main screen before sending: name and message, the file area with its scrolling list, what could not be added, and
 *   the Send button. On a wide screen the words are on the left and the files on the right, in two columns of the same height.
 * Added: v1.3.0 (Layout A in v1.3.1; the two-column card and the scrolling list in v1.3.2; the contact line in v1.3.3)
 * Notes: it draws from the link's PUBLIC view and a `session` object the page owns (`name`, `message`, `items`, `lost`, `refused`, `open`).
 *   It never talks to the Worker: every action is a callback. The list is redrawn by `refresh()`, which keeps its scroll position, so typing
 *   is never interrupted and removing a file does not jump. The list scrolls inside its own box; there is no "show more".
 */
import { el, clear, fill } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { formatBytes, formatDay } from '../core/format.js';
import { fileKind } from './files.js';
import { thumbFor } from './thumbs.js';
import { refusedCards } from './problems.js';
import { whenText } from './view-state.js';
import { CONTACT_URL } from './creator.js';

export const KIND_ICON = { image: 'image', video: 'film', audio: 'music', pdf: 'file-lines', text: 'file-lines', other: 'file' };

/** The line that says what one send may hold. */
export function limitsLine(t, limits) {
  const base = t('send.limits', { files: limits.files, total: formatBytes(limits.total) });
  return limits.fileSize > 0 ? `${base} ${t('send.limitsEach', { size: formatBytes(limits.fileSize) })}` : base;
}

export function thumbNode(item, host) {
  const kind = fileKind(item);
  const thumb = el('span', { class: 'snd-thumb', 'data-kind': kind }, icon(KIND_ICON[kind], { size: 18 }));
  const picture = (url) => el('img', { src: url, alt: '', width: '40', height: '40', decoding: 'async' });
  if (item.thumb) fill(thumb, picture(item.thumb));
  else if (kind === 'image' && !item.thumbAsked && item.file) {
    item.thumbAsked = true;
    thumbFor(item.file).then((url) => {
      if (!url) return;
      item.thumb = url;
      const node = host.querySelector(`[data-id="${item.id}"] .snd-thumb`);
      if (node) fill(node, picture(url));
    });
  }
  return thumb;
}

/** v1.3.4: words between `*` are bold ("You can send *3 more times*."). */
export const strongParts = (text) => String(text).split('*').map((part, i) => (i % 2 ? el('strong', { text: part }) : part));

/**
 * @param {HTMLElement} host emptied first
 * @param {(key: string, params?: object) => string} t
 * @param {object} view the link's public view
 */
export function renderCompose(host, t, view, { lang, session, onPick, onRemove, onPreview, onClear, onStart, onInput, onDismiss, onRestore, onForget }) {
  clear(host);
  session.refused ??= [];
  session.lost ??= [];
  session.open ??= new Set();
  const limits = view.limits || { fileSize: 0, files: 100, total: 20 * 1024 ** 3 };
  if (!session.name && view.prefillName) session.name = view.prefillName;
  if (!session.message && view.prefillMessage) session.message = view.prefillMessage;

  const nameInput = el('input', { id: 'snd-name', class: 'ui-input snd-input', type: 'text', autocomplete: 'name', maxlength: '60', value: session.name, readonly: view.lock && view.prefillName ? true : null });
  const messageInput = el('textarea', { id: 'snd-message', class: 'ui-input snd-input snd-area', rows: '3', maxlength: '200', readonly: view.lock && view.prefillMessage ? true : null });
  messageInput.value = session.message;
  nameInput.addEventListener('input', () => {
    session.name = nameInput.value;
    onInput?.();
  });
  messageInput.addEventListener('input', () => {
    session.message = messageInput.value;
    onInput?.();
  });
  const field = (id, label, required, control) => el('div', { class: 'ui-field snd-field' }, el('label', { class: 'ui-label', for: id }, label, required ? el('span', { class: 'snd-req', 'aria-hidden': 'true', text: ' *' }) : null), control);

  const alerts = el('div', { class: 'snd-alerts' });
  const files = el('div', { class: 'snd-filesbox' });
  const problems = el('div', { class: 'snd-problems', role: 'alert' });
  const kept = el('p', { class: 'snd-kept', role: 'status' });
  const sendLabel = el('span', { text: t('send.send') });
  const sendButton = el('button', { class: 'ui-btn ui-btn-primary snd-send', type: 'button', disabled: true }, icon('paper-plane', { size: 16 }), sendLabel);
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

  function row(item) {
    return el(
      'li',
      { class: 'snd-file', 'data-id': item.id },
      el('button', { class: 'snd-file-main', type: 'button', 'aria-label': t('send.queue.preview', { name: item.name }), on: { click: () => onPreview?.(item.id) } }, thumbNode(item, files), el('span', { class: 'snd-file-text' }, el('span', { class: 'snd-file-name', text: item.name }), el('span', { class: 'snd-file-size', text: formatBytes(item.size) }))),
      el('button', { class: 'ui-iconbtn snd-file-x', type: 'button', 'aria-label': t('send.queue.remove', { name: item.name }), on: { click: () => onRemove?.(item.id) } }, icon('xmark', { size: 15 })),
    );
  }

  const dropZone = () =>
    el('button', { class: 'snd-drop', type: 'button', on: { click: () => onPick?.() } }, el('span', { class: 'snd-drop-icon' }, icon('upload', { size: 26 })), el('strong', { text: t('send.choose') }), el('span', { class: 'snd-drop-sub', text: t(touch ? 'send.dropTouch' : 'send.dropHint') }));

  function refresh() {
    const items = session.items;
    const bytes = items.reduce((sum, i) => sum + i.size, 0);
    const scrolled = files.querySelector('.snd-list')?.scrollTop || 0;
    section.classList.toggle('has-files', items.length > 0);
    fill(
      alerts,
      session.lost.length
        ? el('div', { class: 'snd-lost', role: 'alert' }, el('p', {}, el('strong', { text: t('send.lost.title', { count: session.lost.length }) }), el('span', { text: t('send.lost.text') })), el('div', { class: 'ui-actions' }, el('button', { class: 'ui-btn ui-btn-primary ui-btn-compact', type: 'button', on: { click: () => onRestore?.() } }, icon('rotate', { size: 14 }), t('send.lost.restore')), el('button', { class: 'ui-btn ui-btn-compact', type: 'button', on: { click: () => onForget?.() } }, t('send.lost.forget'))))
        : null,
      refusedCards(t, { refused: [...session.later.filter((i) => i.reason).map((i) => ({ name: i.name, reason: i.reason })), ...session.refused], limits, again: view.sendAgain !== false, open: session.open, onDismiss: (reason) => onDismiss?.(reason) }),
    );
    fill(
      files,
      items.length
        ? [
            el(
              'div',
              { class: 'snd-queue-head' },
              el('p', {}, el('strong', { text: t('send.queue.title', { count: items.length }) }), el('span', { class: 'snd-muted', text: formatBytes(bytes) })),
              el('button', { class: 'ui-btn ui-btn-compact', type: 'button', on: { click: () => onPick?.() } }, icon('plus', { size: 14 }), t('send.addMore')),
              el('button', { class: 'ui-btn ui-btn-compact ui-btn-quiet', type: 'button', on: { click: () => onClear?.() } }, t('send.queue.clear')),
            ),
            el('ul', { class: 'snd-files snd-list' }, items.map(row)),
          ]
        : dropZone(),
    );
    const list = files.querySelector('.snd-list');
    if (list) list.scrollTop = scrolled;
    sendLabel.textContent = items.length ? t('send.sendN', { count: items.length }) : t('send.send');
    sendButton.disabled = items.length === 0;
  }

  /** Say how many of the chosen files would survive a reload. */
  const setKept = (safe, total) => {
    kept.textContent = !total ? '' : safe >= total ? t('send.kept.all') : t('send.kept.some', { safe, total });
  };
  /** `extra` is a node shown under the messages (the error summary). */
  const showProblems = (messages, extra = null) => {
    fill(problems, messages.map((m) => el('p', { class: 'snd-problem', text: m })), extra);
    if (messages.length) problems.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  sendButton.addEventListener('click', async () => {
    if (!onStart) return;
    sendButton.disabled = true;
    try {
      await onStart();
    } finally {
      sendButton.disabled = session.items.length === 0;
    }
  });

  const until = view.expires ? formatDay(view.expires, lang) : '';
  // v1.3.3: what this device may still send, by the total limit and by the hourly one; the hourly one is only mentioned when it is close.
  const remaining = (limit) => (limit ? Math.max(0, limit.max - limit.used) : Infinity);
  const left = Math.min(remaining(view.device), remaining(view.hour));
  const sayLeft = Boolean(view.device) || left <= 3;
  const section = el(
    'section',
    { class: 'snd-app snd-grid snd-compose', 'aria-labelledby': 'snd-title' },
    el('header', { class: 'snd-head' }, el('h1', { id: 'snd-title', class: 'snd-title', text: t('send.ready.title') }), el('p', { class: 'snd-text', text: t('send.ready.text') })),
    el('div', { class: 'snd-stage' }, alerts, files),
    el(
      'div',
      { class: 'snd-body' },
      el('div', { class: 'snd-fields' }, field('snd-name', t('send.name'), view.requireName, nameInput), field('snd-message', t('send.message'), view.requireMessage, messageInput)),
      el(
        'div',
        { class: 'snd-hints' },
        el('p', { text: limitsLine(t, limits) }),
        sayLeft && left < Infinity ? el('p', {}, strongParts(t(left === 1 ? 'send.deviceLeftOne' : 'send.deviceLeft', { left }))) : null,
        until ? el('p', { text: t('send.until', { date: until }) }) : null,
        el('p', { class: 'snd-help' }, `${t('send.help')} `, el('a', { href: CONTACT_URL, target: '_blank', rel: 'noopener noreferrer', text: CONTACT_URL.replace('https://', '') })),
        view.opensAt ? el('p', { text: t('send.opens', { date: whenText(view.opensAt, lang) }) }) : null,
        kept,
      ),
      problems,
    ),
    el('div', { class: 'snd-dock' }, sendButton),
  );
  host.append(section);
  refresh();
  return { refresh, showProblems, setKept, nameInput, messageInput };
}
