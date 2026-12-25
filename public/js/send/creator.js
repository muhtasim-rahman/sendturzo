/*
 * Purpose: the creator card at the bottom of the sender's page, and the muted line that opens "what is saved with a send".
 * Added: v1.3.0 (the line came back as a button in v1.3.2, the handoff's "in another form")
 * Notes: the card replicates the Linkivo card (docs/DESIGN.md section 7) in the Rose palette: a round photo with a ring and a small check
 *   mark, the name in the page's language, "Developer of SendTurzo", a Portfolio pill and round GitHub and mail buttons, all on one line. On a
 *   narrow screen the pill keeps only its icon (send.css). The mail button opens the contact page (mdturzo.web.app/contact). The photo is
 *   `assets/creator-photo.webp` (v1.3.2: the owner's own circle crop, 320 px, no metadata). Links open in a new tab without access to this one.
 */
import { el, openSheet } from '../core/ui.js';
import { icon } from '../core/icons.js';

export const CONTACT_URL = 'https://mdturzo.web.app/contact';

export function creatorCard(t) {
  const link = (className, href, label, ...kids) => el('a', { class: className, href, target: '_blank', rel: 'noopener noreferrer', 'aria-label': label, title: label }, ...kids);
  return el(
    'aside',
    { class: 'snd-creator', 'aria-label': t('send.creator.label') },
    el('div', { class: 'snd-creator-avatar' }, el('img', { src: '/assets/creator-photo.webp', alt: '', width: '56', height: '56', loading: 'lazy', decoding: 'async' }), el('span', { class: 'snd-creator-check' }, icon('check', { size: 9 }))),
    el('div', { class: 'snd-creator-text' }, el('strong', { class: 'snd-creator-name', text: t('send.creator.name') }), el('span', { class: 'snd-creator-sub', text: t('send.creator.sub') })),
    el(
      'div',
      { class: 'snd-creator-actions' },
      link('snd-pill', 'https://mdturzo.web.app', t('send.creator.portfolio'), icon('globe', { size: 14 }), el('span', { text: t('send.creator.portfolio') })),
      link('snd-round', 'https://github.com/muhtasim-rahman', 'GitHub', icon('github', { size: 15 })),
      link('snd-round', CONTACT_URL, t('send.creator.contact'), icon('envelope', { size: 15 })),
    ),
  );
}

/** The quiet line at the very bottom: what is saved with a send (docs/PRIVACY-RULES.md section 3). */
export function recordNotice(t) {
  const open = () =>
    openSheet({
      title: t('send.privacy.title'),
      closeLabel: t('common.close'),
      body: el('div', { class: 'snd-privacy' }, el('p', { text: t('send.notice') }), el('p', { text: t('send.privacy.device') }), el('a', { href: '/privacy', target: '_blank', rel: 'noopener', text: t('send.privacy.link') })),
    });
  return el('button', { class: 'snd-notice', type: 'button', on: { click: open } }, icon('shield-halved', { size: 11 }), t('send.privacy.button'));
}
