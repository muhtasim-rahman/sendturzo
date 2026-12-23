/*
 * Purpose: the soft right-click and long-press deterrent (D-12). It stops casual curiosity and nothing more; real protection is
 *   server-side. There is no DevTools detection and no trap.
 * Added: v1.1.0 (switchable in v1.2.1)
 * Notes: the context menu stays available in text fields (paste, spell check), and pasting is never blocked. v1.3.1: no keyboard
 *   shortcut is blocked any more (F12 and the inspector shortcuts work for everyone, the owner's decision); only the context menu
 *   (right-click, or holding a finger on Android) is stopped, and base.css stops the iOS long-press menu. The deterrent is off on a
 *   browser that holds a remembered-device token or a signed-in admin session (`deterrentWanted`), and back on when that token goes.
 */
export function isEditable(target) {
  if (!target || typeof target.closest !== 'function') return false;
  return Boolean(target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
}

/** The deterrent stays on for strangers and for the public pages; it is off for an admin browser (remembered device or signed in). */
export const deterrentWanted = ({ adminPage = false, hasDevice = false, signedIn = false } = {}) => !(adminPage && (hasDevice || signedIn));

/** @returns {{set: (on: boolean) => void, isOn: () => boolean}} */
export function installDeterrent(doc = document, initiallyOn = true) {
  let on = initiallyOn;
  doc.addEventListener('contextmenu', (event) => {
    if (on && !isEditable(event.target)) event.preventDefault();
  });
  return { set: (value) => { on = Boolean(value); }, isOn: () => on };
}
