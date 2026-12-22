/*
 * Purpose: the sender's main screen before sending: the welcome and step guide, name and message, the file chooser with the drop hint, the queue
 *   with thumbnails, and the Send button.
 * Added: v1.3.0 (the ready screen of v1.2.0 grew into this; the admin's live preview draws the same screen with `preview: true`)
 * Notes: it draws from the link's PUBLIC view and a `session` object the page owns (`name`, `message`, `items`). It never talks to the Worker:
 *   choosing files, removing, previewing and starting are callbacks. The queue is redrawn by `refresh()`, so typing in the fields is never
 *   interrupted. Locked fields (the owner pre-filled and locked them) are read-only here and the Worker uses the owner's values anyway. In
 *   preview mode the fields are shown but there is no queue and nothing starts. Thumbnails are made lazily (thumbs.js); a file with no picture
 *   shows an icon for its kind (files.js).
 */
import { el, clear } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { brandMark } from '../core/brand.js';
import { formatBytes, formatDay } from '../core/format.js';
import { fileKind } from './files.js';
import { thumbFor } from './thumbs.js';
import { whenText } from './view-state.js';

const KIND_ICON = { image: 'image', video: 'film', audio: 'music', pdf: 'file-lines', text: 'file-lines', other: 'file' };

/** The words for a refused file or a limit, with the numbers in them. */
export function refusalText(t, reason, name, limits) {
  return t(`send.refused.${reason}`, { name, size: formatBytes(reason === 'too_large' ? limits.fileSize : limits.total), files: limits.files });
}

/** The line that says what one send may hold. */
export function limitsLine(t, limits) {
  const base = t('send.limits', { files: limits.files, total: formatBytes(limits.total) });
  return limits.fileSize > 0 ? `${base} ${t('send.limitsEach', { size: formatBytes(limits.fileSize) })}` : base;
}

function field({ id, label, required, control, hint }) {
  return el('div', { class: 'ui-field snd-field' }, el('label', { class: 'ui-label', for: id }, label, required ? el('span', { class: 'snd-req', 'aria-hidden': 'true', text: ' *' }) : null), control, hint ? el('p', { class: 'ui-hint', text: hint }) : null);
}

/**
 * @param {HTMLElement} host emptied first
 * @param {(key: string, params?: object) => string} t
 * @param {object} view the link's public view
 * @param {{lang: string, preview?: boolean, session?: object, onPick?: Function, onRemove?: Function, onPreview?: Function, onClear?: Function, onStart?: Function}} options
 */
export function renderCompose(host, t, view, { lang, preview = false, session = { name: '', message: '', items: [] }, onPick, onRemove, onPreview, onClear, onStart }) {
  clear(host);
  const limits = view.limits || { fileSize: 0, files: 100, total: 20 * 1024 ** 3 };
  const lockedName = Boolean(view.lock && view.prefillName);
  const lockedMessage = Boolean(view.lock && view.prefillMessage);
  if (!session.name && view.prefillName) session.name = view.prefillName;
  if (!session.message && view.prefillMessage) session.message = view.prefillMessage;

  const nameInput = el('input', { id: 'snd-name', class: 'ui-input snd-input', type: 'text', autocomplete: 'name', maxlength: '60', value: session.name, readonly: lockedName ? true : null });
  const messageInput = el('textarea', { id: 'snd-message', class: 'ui-input snd-input snd-area', rows: '3', maxlength: '200', readonly: lockedMessage ? true : null });
  messageInput.value = session.message;
  nameInput.addEventListener('input', () => {
    session.name = nameInput.value;
  });
  messageInput.addEventListener('input', () => {
    session.message = messageInput.value;
  });

  const problems = el('div', { class: 'snd-problems', role: 'alert' });
  const queueHost = el('div', { class: 'snd-queue' });
  const sendButton = el('button', { class: 'ui-btn ui-btn-primary snd-wide snd-send', type: 'button', disabled: true }, icon('paper-plane', { size: 16 }), el('span', { class: 'snd-send-label', text: t('send.send') }));
  const steps = el('ol', { class: 'snd-steps', 'aria-label': t('send.steps.label') }, ['add', 'review', 'send'].map((key, i) => el('li', { class: 'snd-step', 'data-step': String(i + 1) }, el('span', { class: 'snd-step-dot', text: String(i + 1) }), el('span', { text: t(`send.steps.${key}`) }))));
  const chooseButton = el('button', { class: 'ui-btn snd-choose', type: 'button', on: { click: () => onPick?.() } }, icon('upload', { size: 16 }), el('span', { class: 'snd-choose-label', text: t('send.choose') }));
  if (preview) chooseButton.setAttribute('aria-disabled', 'true');

  function itemRow(item) {
    const kind = fileKind(item);
    const thumb = el('span', { class: 'snd-thumb', 'data-kind': kind }, icon(KIND_ICON[kind], { size: 20 }));
    if (kind === 'image' && !item.thumbAsked) {
      item.thumbAsked = true;
      thumbFor(item.file).then((url) => {
        item.thumb = url;
        const node = queueHost.querySelector(`[data-id="${item.id}"] .snd-thumb`);
        if (url && node) node.replaceChildren(el('img', { src: url, alt: '', width: '44', height: '44', decoding: 'async' }));
      });
    } else if (item.thumb) thumb.replaceChildren(el('img', { src: item.thumb, alt: '', width: '44', height: '44', decoding: 'async' }));
    return el(
      'li',
      { class: 'snd-file', 'data-id': item.id },
      el('button', { class: 'snd-file-main', type: 'button', 'aria-label': t('send.queue.preview', { name: item.name }), on: { click: () => onPreview?.(item.id) } }, thumb, el('span', { class: 'snd-file-text' }, el('span', { class: 'snd-file-name', text: item.name }), el('span', { class: 'snd-file-size', text: formatBytes(item.size) }))),
      el('button', { class: 'ui-iconbtn', type: 'button', 'aria-label': t('send.queue.remove', { name: item.name }), on: { click: () => onRemove?.(item.id) } }, icon('xmark')),
    );
  }

  function refresh() {
    const items = session.items;
    const bytes = items.reduce((sum, i) => sum + i.size, 0);
    clear(queueHost);
    if (items.length) {
      queueHost.append(
        el('div', { class: 'snd-queue-head' }, el('strong', { text: t('send.queue.title', { count: items.length }) }), el('span', { class: 'snd-muted', text: formatBytes(bytes) }), el('button', { class: 'ui-btn ui-btn-quiet ui-btn-compact', type: 'button', on: { click: () => onClear?.() } }, t('send.queue.clear'))),
        el('ul', { class: 'snd-files' }, items.map(itemRow)),
      );
    }
    chooseButton.querySelector('.snd-choose-label').textContent = t(items.length ? 'send.chooseMore' : 'send.choose');
    sendButton.querySelector('.snd-send-label').textContent = items.length ? t('send.sendN', { count: items.length }) : t('send.send');
    sendButton.disabled = preview || items.length === 0;
    const active = items.length ? 2 : 1;
    for (const step of steps.children) step.classList.toggle('is-on', Number(step.dataset.step) <= active);
  }

  /** Show messages (strings) under the fields; an empty list clears them. */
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

  // R-16: a phone's gallery picker often removes a photo's location and camera details; choosing from Files keeps the original.
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const until = view.expires ? formatDay(view.expires, lang) : '';
  host.append(
    el(
      'section',
      { class: 'snd-card snd-compose', 'aria-labelledby': 'snd-title' },
      el('div', { class: 'snd-brand' }, brandMark(44)),
      el('h1', { id: 'snd-title', class: 'snd-title', text: t('send.ready.title') }),
      el('p', { class: 'snd-text', text: t('send.ready.text') }),
      view.note ? el('p', { class: 'snd-note' }, icon('circle-info', { size: 16 }), el('span', { text: view.note })) : null,
      steps,
      field({ id: 'snd-name', label: t('send.name'), required: view.requireName, control: nameInput }),
      field({ id: 'snd-message', label: t('send.message'), required: view.requireMessage, control: messageInput }),
      el('div', { class: 'snd-drop' }, chooseButton, el('p', { class: 'ui-hint snd-drop-hint', text: t('send.dropHint') }), el('p', { class: 'ui-hint', text: limitsLine(t, limits) }), touch ? el('p', { class: 'ui-hint snd-photo-note' }, icon('image', { size: 14 }), el('span', { text: t('send.photoNote') })) : null),
      queueHost,
      problems,
      sendButton,
      until ? el('p', { class: 'ui-hint snd-until', text: t('send.until', { date: until }) }) : null,
      view.opensAt ? el('p', { class: 'ui-hint', text: t('send.opens', { date: whenText(view.opensAt, lang) }) }) : null,
    ),
  );
  refresh();
  return { refresh, showProblems, nameInput, messageInput };
}
