/*
 * Purpose: the small card on the success page that offers to install SendTurzo, on a phone or a computer.
 * Added: v1.3.4
 * Notes: shown only when installing is possible (the browser offered it), or on an iPhone or iPad with the steps, and never inside the
 *   installed app. It promises only what the installed app does: it opens from the home screen or desktop, straight to the last link used.
 */
import { el } from '../core/ui.js';
import { icon } from '../core/icons.js';

export const isInstalled = (win = window) => Boolean(win.matchMedia?.('(display-mode: standalone)').matches || win.navigator?.standalone);
const isApple = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** The install button, the same in the header and on the card. */
export const installButton = (t, onInstall, extra = '') => el('button', { class: `snd-install ${extra}`.trim(), type: 'button', on: { click: onInstall } }, el('span', { class: 'snd-install-icon', 'aria-hidden': 'true' }, icon('download', { size: 14 })), el('span', { text: t('send.install') }));

/** @returns {HTMLElement|null} `onInstall` is null when the browser has not offered installing */
export function installCard(t, onInstall) {
  if (isInstalled() || (!onInstall && !isApple())) return null;
  return el(
    'section',
    { class: 'snd-getapp', 'aria-label': t('send.app.title') },
    el('span', { class: 'snd-getapp-icon', 'aria-hidden': 'true' }, icon('mobile-screen', { size: 20 })),
    el('div', { class: 'snd-getapp-text' }, el('strong', { text: t('send.app.title') }), el('p', { text: t('send.app.features') }), onInstall ? null : el('p', { text: t('send.app.ios') })),
    onInstall ? installButton(t, onInstall) : null,
  );
}
