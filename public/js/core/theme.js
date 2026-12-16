/*
 * Purpose: light and dark theme. Follows the system by default; a saved manual choice overrides it.
 * Added: v1.1.0
 * Notes: the choice is stored through store.js ("system", "light" or "dark"). The first paint is handled by theme-boot.js;
 *   this module changes the theme afterwards and keeps the browser toolbar colour (theme-color) in step.
 */
import { prefs } from './store.js';

export const MODES = ['system', 'light', 'dark'];
export const TOOLBAR = { light: '#F5F6F4', dark: '#0F1112' };

export const savedMode = () => (MODES.includes(prefs.get('theme')) ? prefs.get('theme') : 'system');

/** The theme actually shown, given the mode and whether the system prefers dark. */
export const effectiveTheme = (mode, systemDark) => (mode === 'system' ? (systemDark ? 'dark' : 'light') : mode);

const systemDark = () => Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);

export function applyTheme(mode = savedMode()) {
  const root = document.documentElement;
  if (mode === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', mode);
  const color = TOOLBAR[effectiveTheme(mode, systemDark())];
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    if (mode === 'system') meta.setAttribute('content', meta.getAttribute('media')?.includes('dark') ? TOOLBAR.dark : TOOLBAR.light);
    else meta.setAttribute('content', color);
  }
}

export function setTheme(mode) {
  if (!MODES.includes(mode)) return;
  if (mode === 'system') prefs.remove('theme');
  else prefs.set('theme', mode);
  applyTheme(mode);
}

/** Flip between light and dark based on what is shown now. Returns the new mode. */
export function toggleTheme() {
  const next = effectiveTheme(savedMode(), systemDark()) === 'dark' ? 'light' : 'dark';
  setTheme(next);
  return next;
}

export function initTheme() {
  applyTheme();
  if (window.matchMedia) window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme());
}
