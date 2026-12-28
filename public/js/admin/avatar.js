/*
 * Purpose: the round picture of a person or Drive account: the Google profile photo, or the first letter until (or unless) it loads.
 * Added: v1.3.3
 * Notes: photos come only from Google's picture host (the Worker checks the address, the page's CSP allows no other). No referrer is
 *   sent with the request. A picture that fails to load is removed, so the letter shows.
 */
import { el } from '../core/ui.js';

export function avatar({ name = '', email = '', photo = '' } = {}, size = 32) {
  const letter = [...(name || email || '?').trim()][0]?.toUpperCase() || '?';
  const box = el('span', { class: 'adm-avatar', 'aria-hidden': 'true' }, el('span', { text: letter }));
  box.style.setProperty('--avatar', `${size}px`);
  if (photo) {
    const image = el('img', { src: photo, alt: '', referrerpolicy: 'no-referrer', decoding: 'async' });
    image.addEventListener('error', () => image.remove());
    box.append(image);
  }
  return box;
}
