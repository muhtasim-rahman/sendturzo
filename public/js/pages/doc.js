/*
 * Purpose: the only script of the written pages (privacy): it adds the light/dark button. The text itself needs no script.
 * Added: v1.3.4
 * Notes: kept apart from the app shell on purpose, so the policy still reads when the rest of the app cannot load.
 */
import { el, fill, versionTag } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { effectiveTheme, initTheme, savedMode, toggleTheme } from '../core/theme.js';

initTheme();
const button = el('button', { class: 'ui-iconbtn', type: 'button', 'aria-label': 'Light or dark theme' });
const paint = () => fill(button, icon(effectiveTheme(savedMode(), window.matchMedia('(prefers-color-scheme: dark)').matches) === 'dark' ? 'sun' : 'moon'));
button.addEventListener('click', () => {
  toggleTheme();
  paint();
});
paint();
document.body.append(el('div', { class: 'ui-corner' }, button));
document.querySelector('main')?.append(versionTag()); // v1.4.1
