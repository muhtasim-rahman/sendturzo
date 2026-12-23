/*
 * Purpose: previews of documents: HTML (in a locked frame), the list inside a zip, the text of a docx, the first sheet of an xlsx, and PDF.
 * Added: v1.3.1
 * Notes: docx and xlsx are zips of XML, read with zip-read.js, text only (no styles, pictures or formulas). The HTML frame has an empty
 *   `sandbox`, so nothing in the file runs; the site's own rules also keep its styling out. PDF uses pdf.js from /vendor (pinned, loaded only
 *   when a PDF is opened), with eval switched off.
 */
import { el } from '../core/ui.js';
import { formatBytes } from '../core/format.js';
import { zipEntries, zipText } from './zip-read.js';
import { tableView } from './render-text.js';

export const PDF_MAX = 150 * 1024 * 1024;

export const htmlView = (text) => {
  const frame = el('iframe', { class: 'snd-pv-frame', sandbox: '', title: 'HTML' });
  frame.srcdoc = text;
  return frame;
};

export async function zipView(t, file) {
  const entries = await zipEntries(file);
  return el('div', { class: 'snd-pv-doc' }, el('p', { class: 'snd-muted', text: t('send.preview.inside', { count: entries.length }) }), el('ul', { class: 'snd-pv-list' }, entries.slice(0, 500).map((e) => el('li', {}, el('span', { text: e.name }), e.name.endsWith('/') ? null : el('span', { class: 'snd-muted', text: formatBytes(e.size) })))));
}

async function xmlOf(file, entries, name) {
  const entry = entries.find((e) => e.name === name);
  if (!entry) return null;
  return new DOMParser().parseFromString(await zipText(file, entry), 'application/xml');
}
const all = (node, tag) => [...node.getElementsByTagName(tag)];
const textOf = (node, tag) => all(node, tag).map((n) => n.textContent).join('');

export async function docxView(file) {
  const doc = await xmlOf(file, await zipEntries(file), 'word/document.xml');
  if (!doc) throw new Error('not_docx');
  const box = el('div', { class: 'snd-pv-doc' });
  for (const p of all(doc, 'w:p').slice(0, 3000)) {
    const text = textOf(p, 'w:t');
    const style = all(p, 'w:pStyle')[0]?.getAttribute('w:val') || '';
    if (text) box.append(el(/^(Heading|Title)/i.test(style) ? 'h3' : 'p', { text }));
  }
  return box;
}

/** "B3" is column 1. */
export const columnOf = (ref) => [...String(ref).replace(/\d+$/, '')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

export async function xlsxView(file) {
  const entries = await zipEntries(file);
  const sheet = entries.map((e) => e.name).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => a.length - b.length || a.localeCompare(b))[0];
  const doc = sheet && (await xmlOf(file, entries, sheet));
  if (!doc) throw new Error('not_xlsx');
  const shared = await xmlOf(file, entries, 'xl/sharedStrings.xml');
  const strings = shared ? all(shared, 'si').map((si) => textOf(si, 't')) : [];
  const rows = all(doc, 'row').slice(0, 500).map((row) => {
    const out = [];
    for (const c of all(row, 'c')) {
      const at = columnOf(c.getAttribute('r') || '');
      if (at < 0 || at > 39) continue;
      const type = c.getAttribute('t');
      const value = textOf(c, 'v');
      out[at] = type === 's' ? strings[Number(value)] || '' : type === 'inlineStr' ? textOf(c, 't') : value;
    }
    return Array.from(out, (v) => v || '');
  });
  const width = Math.max(1, ...rows.map((r) => r.length));
  return tableView(rows.map((r) => Array.from({ length: width }, (_, i) => r[i] || '')));
}

/** Draws the pages into `box` as they come near the screen. @returns a function that frees the document */
export async function pdfView(file, box) {
  if (file.size > PDF_MAX) throw new Error('too_big');
  const pdfjs = await import('/vendor/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false });
  const doc = await task.promise;
  const width = Math.max(240, Math.min(box.clientWidth - 16, 900));
  const first = (await doc.getPage(1)).getViewport({ scale: 1 });
  const draw = async (canvas) => {
    const page = await doc.getPage(Number(canvas.dataset.page));
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: (width / base.width) * Math.min(2, window.devicePixelRatio || 1) });
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    canvas.style.height = `${Math.round((width * base.height) / base.width)}px`;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  };
  const watch = new IntersectionObserver(
    (seen) => {
      for (const s of seen) {
        if (!s.isIntersecting) continue;
        watch.unobserve(s.target);
        draw(s.target).catch(() => {});
      }
    },
    { root: box, rootMargin: '600px' },
  );
  for (let n = 1; n <= Math.min(doc.numPages, 300); n++) {
    const canvas = el('canvas', { class: 'snd-pv-page', 'data-page': String(n) });
    canvas.style.width = `${width}px`;
    canvas.style.height = `${Math.round((width * first.height) / first.width)}px`;
    box.append(canvas);
    watch.observe(canvas);
  }
  return () => {
    watch.disconnect();
    task.destroy();
  };
}
