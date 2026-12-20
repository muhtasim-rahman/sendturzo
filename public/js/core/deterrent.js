/*
 * Purpose: the soft right-click and F12 deterrent (S-04, D-12). It stops casual curiosity and nothing more; real protection is
 *   server-side. There is no DevTools detection and no trap.
 * Added: v1.1.0 (switchable in v1.2.1)
 * Notes: the context menu stays available in text fields (paste, spell check), and pasting is never blocked. Blocked keys:
 *   F12, Ctrl/Cmd+Shift+I, J, C, K, Ctrl/Cmd+U, Cmd+Option+I, J, U. Pure `shouldBlockKey` is tested without a browser.
 *   v1.2.1: the deterrent can be switched off. It is off on a browser that holds a remembered-device token or a signed-in admin
 *   session (`deterrentWanted`), and back on when that token goes. It was never protection: the admin code needs the PIN and the
 *   Worker checks everything, so a visitor who fakes the token only switches off a hint for themselves.
 */
export function isEditable(target) {
  if (!target || typeof target.closest !== 'function') return false;
  return Boolean(target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
}

export function shouldBlockKey(event) {
  const key = String(event.key || '').toLowerCase();
  if (key === 'f12') return true;
  const mod = Boolean(event.ctrlKey || event.metaKey);
  if (mod && event.shiftKey && ['i', 'j', 'c', 'k'].includes(key)) return true;
  if (event.ctrlKey && !event.metaKey && key === 'u') return true;
  if (event.metaKey && event.altKey && ['i', 'j', 'u'].includes(key)) return true;
  return false;
}

/** The deterrent stays on for strangers and for the public pages; it is off for an admin browser (remembered device or signed in). */
export const deterrentWanted = ({ adminPage = false, hasDevice = false, signedIn = false } = {}) => !(adminPage && (hasDevice || signedIn));

/** @returns {{set: (on: boolean) => void, isOn: () => boolean}} */
export function installDeterrent(doc = document, initiallyOn = true) {
  let on = initiallyOn;
  doc.addEventListener('contextmenu', (event) => {
    if (on && !isEditable(event.target)) event.preventDefault();
  });
  doc.addEventListener('keydown', (event) => {
    if (on && shouldBlockKey(event)) event.preventDefault();
  });
  return { set: (value) => { on = Boolean(value); }, isOn: () => on };
}
