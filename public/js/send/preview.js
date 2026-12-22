/*
 * Purpose: the full-screen preview of a file in the sender's queue: images, video and audio play from the file on the device, a text file
 *   shows its first part, anything else shows an icon, the name and the size. Previous / next, remove, and close.
 * Added: v1.3.0
 * Notes: nothing is uploaded to look at a file: images, video and audio use a `blob:` address of the chosen file (the CSP allows blob images
 *   and media) and it is released when the preview moves on or closes. PDFs and other types show the icon card, because the page may not
 *   embed documents. The rest of the page is made inert while the preview is open, focus goes to the close button and comes back, Escape and the
 *   arrow keys work, and the browser's back button closes the preview first (one history entry is used while it is open).
 */
import { el } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { formatBytes } from '../core/format.js';
import { fileKind } from './files.js';

const TEXT_BYTES = 16 * 1024;
const KIND_ICON = { image: 'image', video: 'film', audio: 'music', pdf: 'file-lines', text: 'file-lines', other: 'file' };

/**
 * @param {(key: string, params?: object) => string} t
 * @param {{items: object[], startId: string, onRemove: (id: string) => void}} options `items` is the live queue (the preview follows removals)
 */
export function openPreview(t, { items, startId, onRemove }) {
  let index = Math.max(0, items.findIndex((i) => i.id === startId));
  let url = null;
  const opener = document.activeElement;
  const app = document.getElementById('app');
  const stage = el('div', { class: 'snd-preview-stage' });
  const title = el('p', { class: 'snd-preview-title' });
  const counter = el('span', { class: 'snd-muted' });
  const close = el('button', { class: 'ui-iconbtn snd-preview-close', type: 'button', 'aria-label': t('common.close') }, icon('xmark'));
  const prev = el('button', { class: 'ui-iconbtn snd-preview-nav', type: 'button', 'aria-label': t('send.preview.prev') }, icon('chevron-left'));
  const next = el('button', { class: 'ui-iconbtn snd-preview-nav snd-preview-next', type: 'button', 'aria-label': t('send.preview.next') }, icon('arrow-right'));
  const remove = el('button', { class: 'ui-btn ui-btn-compact', type: 'button' }, icon('trash-can', { size: 14 }), t('send.preview.remove'));
  const overlay = el('div', { class: 'snd-preview', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('send.preview.label') }, el('div', { class: 'snd-preview-bar' }, el('div', { class: 'snd-preview-info' }, title, counter), close), stage, el('div', { class: 'snd-preview-foot' }, prev, remove, next));

  const free = () => {
    if (url) URL.revokeObjectURL(url);
    url = null;
  };
  async function show() {
    free();
    const item = items[index];
    if (!item) return closeAll();
    title.textContent = `${item.name} · ${formatBytes(item.size)}`;
    counter.textContent = `${index + 1} / ${items.length}`;
    prev.disabled = index === 0;
    next.disabled = index >= items.length - 1;
    const kind = fileKind(item);
    stage.replaceChildren();
    if (kind === 'image' || kind === 'video' || kind === 'audio') {
      url = URL.createObjectURL(item.file);
      const media = kind === 'image' ? el('img', { src: url, alt: item.name }) : el(kind, { src: url, controls: true, playsinline: true, autoplay: false });
      media.addEventListener('error', () => stage.replaceChildren(fallback(item, kind, t('send.preview.cannot'))));
      stage.append(media);
    } else if (kind === 'text') {
      const box = el('pre', { class: 'snd-preview-text', text: '…' });
      stage.append(box);
      try {
        box.textContent = await item.file.slice(0, TEXT_BYTES).text();
      } catch {
        stage.replaceChildren(fallback(item, kind, t('send.preview.cannot')));
      }
    } else stage.append(fallback(item, kind, t('send.preview.none')));
  }
  function fallback(item, kind, note) {
    return el('div', { class: 'snd-preview-card' }, el('span', { class: 'snd-state-icon' }, icon(KIND_ICON[kind], { size: 30 })), el('p', { class: 'snd-text', text: item.name }), el('p', { class: 'ui-hint', text: `${formatBytes(item.size)} · ${note}` }));
  }

  let closed = false;
  function closeAll({ fromPop = false } = {}) {
    if (closed) return;
    closed = true;
    free();
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('popstate', onPop);
    overlay.remove();
    app?.removeAttribute('inert');
    if (!fromPop && history.state && history.state.sndPreview) history.back();
    if (opener && opener.isConnected) opener.focus();
  }
  const onPop = () => closeAll({ fromPop: true });
  function onKey(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeAll();
    } else if (event.key === 'ArrowLeft' && index > 0) {
      index--;
      show();
    } else if (event.key === 'ArrowRight' && index < items.length - 1) {
      index++;
      show();
    } else if (event.key === 'Tab') {
      const focusable = [...overlay.querySelectorAll('button:not([disabled]), video, audio')];
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  }
  close.addEventListener('click', () => closeAll());
  prev.addEventListener('click', () => {
    if (index > 0) {
      index--;
      show();
    }
  });
  next.addEventListener('click', () => {
    if (index < items.length - 1) {
      index++;
      show();
    }
  });
  remove.addEventListener('click', () => {
    const item = items[index];
    if (!item) return;
    onRemove(item.id); // the page removes it from the queue
    if (index >= items.length) index = items.length - 1;
    if (!items.length) closeAll();
    else show();
  });
  app?.setAttribute('inert', '');
  document.body.append(overlay);
  history.pushState({ sndPreview: true }, '');
  window.addEventListener('popstate', onPop);
  document.addEventListener('keydown', onKey, true);
  show();
  close.focus();
  return { close: () => closeAll() };
}
