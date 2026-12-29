/*
 * Purpose: copying text, and the copy button that shows a tick for two seconds and then turns back.
 * Added: v1.3.4 (copyText was in link-share.js)
 * Notes: `read` may be a text or a function (also async) that returns the text, or null when there is nothing to copy.
 */
import { el, fill, toast, announce } from '../core/ui.js';
import { icon } from '../core/icons.js';

export const COPIED_MS = 2000;

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Show the tick on any button, then put its own content back. */
export function tick(button, content = []) {
  clearTimeout(button.back);
  button.back || (button.before = content.length ? content : [...button.childNodes]);
  button.classList.add('is-done');
  fill(button, icon('check', { size: 16 }));
  button.back = setTimeout(() => {
    button.back = 0;
    button.classList.remove('is-done');
    fill(button, button.before);
  }, COPIED_MS);
}

/** @param {{t: Function}} ctx @param {string|(() => any)} read @param {{label: string, text?: string, className?: string}} options */
export function copyButton({ t }, read, { label, text = '', className = 'ui-iconbtn' }) {
  const button = el('button', { class: className, type: 'button', 'aria-label': label, title: label }, icon('copy', { size: 16 }), text || null);
  button.addEventListener('click', async () => {
    const value = typeof read === 'function' ? await read() : read;
    if (value === null || value === undefined) return;
    if (await copyText(value)) {
      announce(t('common.copied'));
      tick(button);
    } else toast(t('admin.links.copyFailed'), { ms: 4000 });
  });
  return button;
}
