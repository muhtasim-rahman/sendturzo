/*
 * Purpose: the share sheet of a link: its address, a QR code, copy and (where the device has it) the system share sheet.
 * Added: v1.2.0
 * Notes: the address is built from this page's own origin, the link code and, when the link has a fixed language, `?lang=`. The QR code is
 *   drawn in the page (admin/qr.js) and always black on white so scanners read it in dark mode too. Nothing here is sent anywhere.
 */
import { el, openSheet, announce } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { qrSvg } from './qr.js';

/** @param {{code: string, language: string}} link */
export const shareUrl = (link) => `${location.origin}/${link.code}${link.language ? `?lang=${link.language}` : ''}`;

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** @param {object} ctx @param {{code: string, language: string, label?: string}} link */
export function openShare(ctx, link) {
  const { t } = ctx;
  const url = shareUrl(link);
  const address = el('p', { class: 'adm-code adm-code-small', text: url });
  const copy = el('button', { class: 'ui-btn ui-btn-primary', type: 'button', on: { click: async () => {
    if (await copyText(url)) {
      copy.replaceChildren(icon('check', { size: 16 }), t('common.copied'));
      announce(t('common.copied'));
    } else {
      const range = document.createRange();
      range.selectNodeContents(address);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }
  } } }, icon('copy', { size: 16 }), t('common.copy'));
  const actions = [copy];
  if (typeof navigator.share === 'function') {
    actions.push(el('button', { class: 'ui-btn', type: 'button', on: { click: () => navigator.share({ title: link.label || 'SendTurzo', url }).catch(() => {}) } }, icon('share-nodes', { size: 16 }), t('admin.links.share')));
  }
  let qr;
  try {
    qr = el('div', { class: 'adm-qr' }, qrSvg(url, { size: 224, label: t('admin.links.qrLabel') }));
  } catch {
    qr = el('p', { class: 'adm-muted', text: t('admin.links.qrFailed') });
  }
  return openSheet({
    title: link.label || t('admin.links.shareTitle'),
    closeLabel: t('common.close'),
    body: el('div', { class: 'adm-share' }, qr, address, el('div', { class: 'ui-actions' }, actions), el('p', { class: 'adm-muted', text: t('admin.links.shareHint') })),
  });
}
