/*
 * Purpose: the full-screen look at a chosen file before or during a send: pictures (zoom), video, sound, PDF, text and code, Markdown, CSV,
 *   HTML, SVG, zip contents, docx and xlsx.
 * Added: v1.3.0 (documents, code/preview switch, zoom and closing by pressing outside in v1.3.1)
 * Notes: the file never leaves the device for this. Which view a file gets is decided in preview-kind.js. Closing: the button, Escape,
 *   the device's Back, or a press on the dark area around the content. The list is a copy, so removing here cannot go out of step.
 */
import { el, fill } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { formatBytes } from '../core/format.js';
import { fileKind } from './files.js';
import { TOGGLE, extOf, viewFor } from './preview-kind.js';
import { codeView, markdownView, parseCsv, tableView } from './render-text.js';
import { docxView, htmlView, pdfView, xlsxView, zipView } from './render-doc.js';
import { zoomable } from './zoom.js';
import { swipeable } from './swipe.js';

const TEXT_BYTES = 256 * 1024;
const KIND_ICON = { image: 'image', video: 'film', audio: 'music', pdf: 'file-lines', text: 'file-lines', other: 'file' };

export function openPreview(t, { items, startId, onRemove }) {
  const list = [...items];
  let index = Math.max(0, list.findIndex((i) => i.id === startId));
  let source = false; // show the source instead of the result
  let turn = 0;
  let cleanup = [];
  let zoom = null;
  let pressedOutside = false;
  const opener = document.activeElement;
  const app = document.getElementById('app');
  const stage = el('div', { class: 'snd-preview-stage' });
  const title = el('p', { class: 'snd-preview-title' });
  const counter = el('span', { class: 'snd-muted' });
  const faces = el('div', { class: 'snd-pv-faces', role: 'group' });
  const close = el('button', { class: 'ui-iconbtn snd-preview-close', type: 'button', 'aria-label': t('common.close') }, icon('xmark'));
  const prev = el('button', { class: 'ui-iconbtn snd-preview-nav', type: 'button', 'aria-label': t('send.preview.prev') }, icon('chevron-left'));
  const next = el('button', { class: 'ui-iconbtn snd-preview-nav snd-preview-next', type: 'button', 'aria-label': t('send.preview.next') }, icon('arrow-right'));
  const remove = el('button', { class: 'ui-btn ui-btn-compact', type: 'button', hidden: !onRemove }, icon('trash-can', { size: 14 }), t('send.preview.remove'));
  const overlay = el('div', { class: 'snd-preview', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('send.preview.label') }, el('div', { class: 'snd-preview-bar' }, el('div', { class: 'snd-preview-info' }, title, counter), faces, close), stage, el('div', { class: 'snd-preview-foot' }, prev, remove, next));

  function free() {
    zoom?.destroy();
    zoom = null;
    for (const done of cleanup.splice(0)) done();
  }
  const urlFor = (file) => {
    const url = URL.createObjectURL(file);
    cleanup.push(() => URL.revokeObjectURL(url));
    return url;
  };
  const fallback = (item, note) => el('div', { class: 'snd-preview-card' }, el('span', { class: 'snd-end-icon' }, icon(KIND_ICON[fileKind(item)], { size: 30 })), el('p', { text: item.name }), el('p', { class: 'ui-hint', text: `${formatBytes(item.size)} · ${note}` }));

  function picture(item) {
    const img = el('img', { class: 'snd-pv-img', src: urlFor(item.file), alt: item.name });
    img.addEventListener('error', () => fill(stage, fallback(item, t('send.preview.cannot'))));
    zoom = zoomable(stage, img);
    return img;
  }
  async function textual(item, view) {
    const raw = await item.file.slice(0, TEXT_BYTES).text();
    const cut = item.size > TEXT_BYTES ? el('p', { class: 'snd-muted', text: t('send.preview.cut') }) : null;
    const ext = extOf(item.name);
    let body;
    if (view === 'markdown' && !source) body = markdownView(raw);
    else if (view === 'csv' && !source) body = tableView(parseCsv(raw, ext === 'tsv' ? '\t' : ','));
    else if (view === 'html' && !source) return el('div', { class: 'snd-pv-sheet snd-pv-html' }, el('p', { class: 'snd-muted', text: t('send.preview.htmlNote') }), htmlView(raw));
    else if (view === 'json') {
      let pretty = raw;
      try {
        pretty = JSON.stringify(JSON.parse(raw), null, 2);
      } catch {
        // not complete or not valid: shown as it is
      }
      body = codeView(pretty, 'json');
    } else body = codeView(raw, ext, { plain: view === 'text' });
    return el('div', { class: 'snd-pv-sheet' }, body, cut);
  }

  async function show() {
    const mine = ++turn;
    free();
    const item = list[index];
    if (!item) return closeAll();
    title.textContent = item.name;
    counter.textContent = `${index + 1} / ${list.length} · ${formatBytes(item.size)}`;
    prev.disabled = index === 0;
    next.disabled = index >= list.length - 1;
    const view = item.file ? viewFor(item) : 'none';
    stage.dataset.view = view;
    fill(faces, TOGGLE.has(view) ? [false, true].map((asSource) => el('button', { type: 'button', class: source === asSource ? 'is-on' : null, 'aria-pressed': String(source === asSource), on: { click: () => { source = asSource; show(); } } }, t(asSource ? 'send.preview.code' : 'send.preview.view'))) : null);
    fill(stage, el('p', { class: 'snd-muted', text: '…' }));
    try {
      let node;
      if (view === 'image' || (view === 'svg' && !source)) node = picture(item);
      else if (view === 'video' || view === 'audio') {
        node = el(view, { src: urlFor(item.file), controls: true, playsinline: true });
        node.addEventListener('error', () => fill(stage, fallback(item, t('send.preview.cannot'))));
      } else if (view === 'pdf') {
        node = el('div', { class: 'snd-pv-sheet snd-pv-pdf' });
        fill(stage, node);
        const done = await pdfView(item.file, node);
        if (mine !== turn) return done();
        cleanup.push(done);
        return;
      } else if (view === 'zip') node = el('div', { class: 'snd-pv-sheet' }, await zipView(t, item.file));
      else if (view === 'docx') node = el('div', { class: 'snd-pv-sheet' }, await docxView(item.file));
      else if (view === 'xlsx') node = el('div', { class: 'snd-pv-sheet' }, await xlsxView(item.file));
      else if (view === 'none') node = fallback(item, t('send.preview.none'));
      else node = await textual(item, view);
      if (mine === turn) fill(stage, node);
    } catch {
      if (mine === turn) fill(stage, fallback(item, t('send.preview.cannot')));
    }
  }

  let closed = false;
  function closeAll({ fromPop = false } = {}) {
    if (closed) return;
    closed = true;
    turn++;
    free();
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('popstate', onPop);
    overlay.remove();
    app?.removeAttribute('inert');
    if (!fromPop && history.state && history.state.sndPreview) history.back();
    if (opener && opener.isConnected) opener.focus();
  }
  const onPop = () => closeAll({ fromPop: true });
  const step = (by) => {
    const to = index + by;
    if (to < 0 || to >= list.length) return;
    index = to;
    source = false;
    show();
  };
  function onKey(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeAll();
    } else if (event.key === 'ArrowLeft') step(-1);
    else if (event.key === 'ArrowRight') step(1);
    else if (event.key === 'Tab') {
      const focusable = [...overlay.querySelectorAll('button:not([disabled]):not([hidden]), video, audio')];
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
  stage.addEventListener('pointerdown', (event) => {
    pressedOutside = event.target === stage;
  });
  stage.addEventListener('click', (event) => {
    if (pressedOutside && event.target === stage && !zoom?.moved()) closeAll();
  });
  // v1.3.4: a finger slides between the files.
  swipeable(stage, { can: (by) => index + by >= 0 && index + by < list.length, go: step });
  close.addEventListener('click', () => closeAll());
  prev.addEventListener('click', () => step(-1));
  next.addEventListener('click', () => step(1));
  remove.addEventListener('click', () => {
    const item = list[index];
    if (!item) return;
    onRemove(item.id); // the page removes it from the queue
    list.splice(index, 1);
    if (index >= list.length) index = list.length - 1;
    if (!list.length) closeAll();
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
