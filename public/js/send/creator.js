/*
 * Purpose: the creator card at the bottom of the sender's page, and the muted notice about what is recorded with a send.
 * Added: v1.3.0
 * Notes: the card replicates the Linkivo card (docs/DESIGN.md section 7) in the Rose palette: a round photo with a ring and a small check
 *   mark, the name, "Developer of SendTurzo", a Portfolio pill and round GitHub and mail buttons. The mail button opens the contact page
 *   (mdturzo.web.app/contact), the same address the done and error screens name. The photo is `assets/creator-photo.webp` (v1.3.1: a new photo cut to a circle, 256 px,
 *   no EXIF). Links open in a new tab without giving the new page access to this one.
 */
import { el } from '../core/ui.js';
import { icon } from '../core/icons.js';

export const CONTACT_URL = 'https://mdturzo.web.app/contact';

export function creatorCard(t) {
  const link = (href, label, ...kids) => el('a', { href, target: '_blank', rel: 'noopener noreferrer', 'aria-label': label }, ...kids);
  return el(
    'aside',
    { class: 'snd-creator', 'aria-label': t('send.creator.label') },
    el('div', { class: 'snd-creator-avatar' }, el('img', { src: '/assets/creator-photo.webp', alt: '', width: '56', height: '56', loading: 'lazy', decoding: 'async' }), el('span', { class: 'snd-creator-check' }, icon('check', { size: 10 }))),
    el('div', { class: 'snd-creator-text' }, el('strong', { class: 'snd-creator-name', text: 'Muhtasim Rahman' }), el('span', { class: 'snd-creator-sub', text: t('send.creator.sub') })),
    el(
      'div',
      { class: 'snd-creator-actions' },
      Object.assign(link('https://mdturzo.web.app', t('send.creator.portfolio'), icon('globe', { size: 14 }), el('span', { text: t('send.creator.portfolio') })), { className: 'snd-pill' }),
      Object.assign(link('https://github.com/muhtasim-rahman', 'GitHub', icon('github', { size: 16 })), { className: 'snd-round' }),
      Object.assign(link(CONTACT_URL, t('send.creator.contact'), icon('envelope', { size: 16 })), { className: 'snd-round' }),
    ),
  );
}

/** The muted line about what is saved with a send (docs/PRIVACY-RULES.md section 3). */
export const recordNotice = (t) => el('p', { class: 'snd-notice', text: t('send.notice') });
