/*
 * Purpose: the light/dark button in the top corner of the pages that have no header of their own (landing, not-found, privacy).
 * Added: v1.3.4
 * Notes: the device's setting is used until the button is pressed once. The admin and sender pages carry the button in their header.
 */
import { el } from './ui.js';

export function addThemeCorner(ctx) {
  if (document.querySelector('.ui-corner')) return;
  document.body.append(el('div', { class: 'ui-corner' }, ctx.themeToggle()));
}
