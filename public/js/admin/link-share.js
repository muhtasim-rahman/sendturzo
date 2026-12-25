/*
 * Purpose: the share sheet of a link: its address, a QR code, copy and (where the device has it) the system share sheet.
 * Added: v1.2.0 (new layout with a copy button in the address and "Save image" in v1.3.1)
 * Notes: the address is built from this page's own origin and the link code (v1.3.2: the language is saved with the link, not put in the
 *   address; a long code uses `/s/`). The QR code is
 *   drawn in the page (admin/qr.js) and always black on white so scanners read it in dark mode too. Nothing here is sent anywhere.
 */
import { el, openSheet, announce } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { qrMatrix, qrSvg } from './qr.js';
import { shortPath } from '../core/route.js';

/** @param {{code: string}} link */
export const shareUrl = (link) => `${location.origin}${shortPath(link.code)}`;

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** The QR code as a PNG file: black on white with a quiet zone, large enough to print. */
function saveImage(url, name) {
  const matrix = qrMatrix(url);
  const margin = 4;
  const cell = Math.floor(1024 / (matrix.length + margin * 2));
  const canvas = el('canvas', { width: String(cell * (matrix.length + margin * 2)), height: String(cell * (matrix.length + margin * 2)) });
  const draw = canvas.getContext('2d');
  draw.fillStyle = '#fff';
  draw.fillRect(0, 0, canvas.width, canvas.height);
  draw.fillStyle = '#000';
  matrix.forEach((row, y) => row.forEach((on, x) => on && draw.fillRect((x + margin) * cell, (y + margin) * cell, cell, cell)));
  canvas.toBlob((blob) => {
    if (!blob) return;
    const href = URL.createObjectURL(blob);
    const link = el('a', { href, download: `sendturzo-${name}.png` });
    link.click();
    setTimeout(() => URL.revokeObjectURL(href), 2000);
  }, 'image/png');
}

/** @param {object} ctx @param {{code: string, label?: string}} link */
export function openShare(ctx, link) {
  const { t } = ctx;
  const url = shareUrl(link);
  const address = el('span', { class: 'adm-share-url', text: url.replace(/^https?:\/\//, '') });
  let back = 0;
  const copy = el('button', { class: 'ui-iconbtn', type: 'button', 'aria-label': t('common.copy'), on: { click: async () => {
    if (await copyText(url)) {
      copy.classList.add('is-done');
      copy.replaceChildren(icon('check'));
      announce(t('common.copied'));
      clearTimeout(back);
      back = setTimeout(() => {
        copy.classList.remove('is-done');
        copy.replaceChildren(icon('copy'));
      }, 1600);
    } else {
      const range = document.createRange();
      range.selectNodeContents(address);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }
  } } }, icon('copy'));
  let qr;
  let save = null;
  try {
    qr = el('div', { class: 'adm-qr' }, qrSvg(url, { size: 240, label: t('admin.links.qrLabel') }));
    save = el('button', { class: 'ui-btn', type: 'button', on: { click: () => saveImage(url, link.code) } }, icon('download', { size: 16 }), t('admin.links.saveImage'));
  } catch {
    qr = el('p', { class: 'adm-muted', text: t('admin.links.qrFailed') });
  }
  const share = typeof navigator.share === 'function' ? el('button', { class: 'ui-btn ui-btn-primary', type: 'button', on: { click: () => navigator.share({ title: link.label || 'SendTurzo', url }).catch(() => {}) } }, icon('share-nodes', { size: 16 }), t('admin.links.share')) : null;
  return openSheet({
    title: link.label || t('admin.links.shareTitle'),
    closeLabel: t('common.close'),
    body: el('div', { class: 'adm-share' }, qr, el('p', { class: 'adm-muted', text: t('admin.links.shareHint') }), el('div', { class: 'adm-share-address' }, address, copy), share || save ? el('div', { class: 'adm-share-actions' }, save, share) : null),
  });
}
