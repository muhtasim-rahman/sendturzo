/*
 * Purpose: the owner's note on top of the sender's page. When the owner allows it, the sender can close it; it then stays away for 3 hours
 *   on this device only. A changed note shows again at once.
 * Added: v1.3.1
 * Notes: remembered through core/store.js under `note`: one entry per link code with a fingerprint of the text and the time it may return.
 */
import { el } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { prefs } from '../core/store.js';

export const HIDE_MS = 3 * 3600 * 1000;

export const fingerprint = (text) => {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return h;
};

export const isHidden = (entry, text, now = Date.now()) => Boolean(entry && entry.h === fingerprint(text) && entry.u > now);

/** @returns {HTMLElement|null} */
export function noticeBanner(t, { code = '', text, closable }) {
  if (!text) return null;
  if (closable && isHidden((prefs.get('note') || {})[code], text)) return null;
  const banner = el('div', { class: 'snd-notice-top', role: 'note' }, icon('circle-info', { size: 18 }), el('p', { text }));
  if (closable) {
    const close = el('button', { class: 'ui-iconbtn', type: 'button', 'aria-label': t('common.close') }, icon('xmark', { size: 16 }));
    close.addEventListener('click', () => {
      const all = Object.fromEntries(Object.entries(prefs.get('note') || {}).filter(([, v]) => v && v.u > Date.now()));
      all[code] = { h: fingerprint(text), u: Date.now() + HIDE_MS };
      prefs.set('note', all);
      banner.remove();
    });
    banner.append(close);
  }
  return banner;
}
