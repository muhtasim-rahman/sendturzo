/*
 * Purpose: the sender's main screen before sending (Layout A): name and message, the file area with a compact list, what could not be
 *   added, and the Send button in a bar at the bottom. On a wide screen the words are on the left and the files on the right.
 * Added: v1.3.0 (rebuilt as Layout A in v1.3.1)
 * Notes: it draws from the link's PUBLIC view and a `session` object the page owns (`name`, `message`, `items`, `lost`, `refused`,
 *   `expanded`, `open`). It never talks to the Worker: every action is a callback. The list is redrawn by `refresh()`, so typing is never
 *   interrupted. The admin's live preview draws the same screen with `preview: true`.
 */
import { el, clear, fill } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { formatBytes, formatDay } from '../core/format.js';
import { fileKind } from './files.js';
import { thumbFor } from './thumbs.js';
import { refusedCards } from './problems.js';
import { whenText } from './view-state.js';

export const KIND_ICON = { image: 'image', video: 'film', audio: 'music', pdf: 'file-lines', text: 'file-lines', other: 'file' };
export const SHOWN = 6;

/** The line that says what one send may hold. */
export function limitsLine(t, limits) {
  const base = t('send.limits', { files: limits.files, total: formatBytes(limits.total) });
  return limits.fileSize > 0 ? `${base} ${t('send.limitsEach', { size: formatBytes(limits.fileSize) })}` : base;
}

export function thumbNode(item, host) {
  const kind = fileKind(item);
  const thumb = el('span', { class: 'snd-thumb', 'data-kind': kind }, icon(KIND_ICON[kind], { size: 20 }));
  const show = (url) => fill(thumb, el('img', { src: url, alt: '', width: '40', height: '40', decoding: 'async' }));
  if (item.thumb) show(item.thumb);
  else if (kind === 'image' && !item.thumbAsked && item.file) {
    item.thumbAsked = true;
    thumbFor(item.file).then((url) => {
      if (!url) return;
      item.thumb = url;
      const node = host.querySelector(`[data-id="${item.id}"] .snd-thumb`);
      if (node) fill(node, el('img', { src: url, alt: '', width: '40', height: '40', decoding: 'async' }));
    });
  }
  return thumb;
}

/**
 * @param {HTMLElement} host emptied first
 * @param {(key: string, params?: object) => string} t
 * @param {object} view the link's public view
 */
export function renderCompose(host, t, view, { lang, preview = false, session = { name: '', message: '', items: [] }, onPick, onRemove, onPreview, onClear, onStart, onInput, onDismiss, onRestore, onForget }) {
  clear(host);
  session.refused ??= [];
  session.lost ??= [];
  session.open ??= new Set();
  const limits = view.limits || { fileSize: 0, files: 100, total: 20 * 1024 ** 3 };
  if (!session.name && view.prefillName) session.name = view.prefillName;
  if (!session.message && view.prefillMessage) session.message = view.prefillMessage;

  const nameInput = el('input', { id: 'snd-name', class: 'ui-input snd-input', type: 'text', autocomplete: 'name', maxlength: '60', value: session.name, readonly: view.lock && view.prefillName ? true : null });
  const messageInput = el('textarea', { id: 'snd-message', class: 'ui-input snd-input snd-area', rows: '2', maxlength: '200', readonly: view.lock && view.prefillMessage ? true : null });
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
  const clearButton = el('button', { class: 'ui-btn snd-clear', type: 'button', hidden: true, on: { click: () => onClear?.() } }, t('send.queue.clear'));
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

  function row(item) {
    return el(
      'li',
      { class: 'snd-file', 'data-id': item.id },
      el('button', { class: 'snd-file-main', type: 'button', 'aria-label': t('send.queue.preview', { name: item.name }), on: { click: () => onPreview?.(item.id) } }, thumbNode(item, files), el('span', { class: 'snd-file-text' }, el('span', { class: 'snd-file-name', text: item.name }), el('span', { class: 'snd-file-size', text: formatBytes(item.size) }))),
      el('button', { class: 'ui-iconbtn', type: 'button', 'aria-label': t('send.queue.remove', { name: item.name }), on: { click: () => onRemove?.(item.id) } }, icon('xmark', { size: 16 })),
    );
  }

  function dropZone(compact) {
    const button = el('button', { class: compact ? 'snd-drop snd-drop-compact' : 'snd-drop', type: 'button', 'aria-disabled': preview ? 'true' : null, on: { click: () => onPick?.() } }, icon('upload', { size: compact ? 18 : 28 }), el('strong', { text: t(compact ? 'send.chooseMore' : 'send.choose') }), compact ? null : el('span', { class: 'snd-drop-sub', text: t(touch ? 'send.dropTouch' : 'send.dropHint') }));
    return button;
  }

  function refresh() {
    const items = session.items;
    const bytes = items.reduce((sum, i) => sum + i.size, 0);
    section.classList.toggle('has-files', items.length > 0);
    fill(
      alerts,
      session.lost.length
        ? el('div', { class: 'snd-lost', role: 'alert' }, el('p', {}, el('strong', { text: t('send.lost.title', { count: session.lost.length }) }), el('span', { text: t('send.lost.text') })), el('div', { class: 'ui-actions' }, el('button', { class: 'ui-btn ui-btn-primary ui-btn-compact', type: 'button', on: { click: () => onRestore?.() } }, icon('rotate', { size: 14 }), t('send.lost.restore')), el('button', { class: 'ui-btn ui-btn-compact', type: 'button', on: { click: () => onForget?.() } }, t('send.lost.forget'))))
        : null,
      refusedCards(t, { refused: session.refused, limits, again: view.sendAgain !== false, open: session.open, onDismiss: (reason) => onDismiss?.(reason) }),
    );
    const shown = session.expanded ? items : items.slice(0, SHOWN);
    fill(
      files,
      items.length
        ? [
            el('div', { class: 'snd-queue-head' }, el('strong', { text: t('send.queue.title', { count: items.length }) }), el('span', { class: 'snd-muted', text: formatBytes(bytes) })),
            dropZone(true),
            el('ul', { class: 'snd-files' }, shown.map(row)),
            items.length > SHOWN
              ? el('button', { class: 'ui-btn ui-btn-quiet snd-more', type: 'button', 'aria-expanded': String(Boolean(session.expanded)), on: { click: () => { session.expanded = !session.expanded; refresh(); } } }, session.expanded ? t('send.queue.less') : t('send.queue.more', { count: items.length - SHOWN }))
              : null,
          ]
        : dropZone(false),
    );
    sendLabel.textContent = items.length ? t('send.sendN', { count: items.length }) : t('send.send');
    sendButton.disabled = preview || items.length === 0;
    clearButton.hidden = items.length === 0;
  }

  /** Say how many of the chosen files would survive a reload. */
  const setKept = (safe, total) => {
    kept.textContent = !total ? '' : safe >= total ? t('send.kept.all') : t('send.kept.some', { safe, total });
  };
  const showProblems = (messages) => {
    problems.replaceChildren(...messages.map((m) => el('p', { class: 'snd-problem', text: m })));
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
  const section = el(
    'section',
    { class: 'snd-app snd-compose', 'aria-labelledby': 'snd-title' },
    el('header', { class: 'snd-head' }, el('h1', { id: 'snd-title', class: 'snd-title', text: t('send.ready.title') }), el('p', { class: 'snd-text', text: t('send.ready.text') }), preview && view.note ? el('p', { class: 'snd-notice-top' }, icon('circle-info', { size: 16 }), el('span', { text: view.note })) : null),
    alerts,
    files,
    el('div', { class: 'snd-fields' }, field('snd-name', t('send.name'), view.requireName, nameInput), field('snd-message', t('send.message'), view.requireMessage, messageInput)),
    el('div', { class: 'snd-hints' }, kept, el('p', { class: 'ui-hint', text: limitsLine(t, limits) }), until ? el('p', { class: 'ui-hint', text: t('send.until', { date: until }) }) : null, view.opensAt ? el('p', { class: 'ui-hint', text: t('send.opens', { date: whenText(view.opensAt, lang) }) }) : null, touch ? el('p', { class: 'ui-hint', text: t('send.photoNote') }) : null),
    problems,
    el('div', { class: 'snd-dock' }, clearButton, sendButton),
  );
  host.append(section);
  refresh();
  return { refresh, showProblems, setKept, nameInput, messageInput };
}
