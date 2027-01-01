/*
 * Purpose: the home page's button to the admin panel.
 * Added: v1.4.1
 * Notes: imported by landing.js only when this browser holds a remembered-device token or a signed-in session; other visitors
 *   never load it. It is only a shortcut: the panel still asks for the PIN.
 */
import { el } from '../core/ui.js';
import { icon } from '../core/icons.js';

export const adminButton = (t) => el('a', { class: 'ui-iconbtn home-admin', href: '/admin', 'aria-label': t('home.admin'), title: t('home.admin') }, icon('shield-halved', { size: 18 }));
