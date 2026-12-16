/*
 * Purpose: the soft right-click and F12 deterrent (S-04, D-12). It stops casual curiosity and nothing more; real protection is
 *   server-side. There is no DevTools detection and no trap.
 * Added: v1.1.0
 * Notes: the context menu stays available in text fields (paste, spell check), and pasting is never blocked. Blocked keys:
 *   F12, Ctrl/Cmd+Shift+I, J, C, K, Ctrl/Cmd+U, Cmd+Option+I, J, U. Pure `shouldBlockKey` is tested without a browser.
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

export function installDeterrent(doc = document) {
  doc.addEventListener('contextmenu', (event) => {
    if (!isEditable(event.target)) event.preventDefault();
  });
  doc.addEventListener('keydown', (event) => {
    if (shouldBlockKey(event)) event.preventDefault();
  });
}
