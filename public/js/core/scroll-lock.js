/*
 * Purpose: while any popup is open, the page behind it does not scroll.
 * Added: v1.3.3
 * Notes: one watcher for every popup instead of a call in each one: all of them (sheets, the link menu, dropdowns, the full-screen
 *   preview, Google's Picker) are direct children of <body>, so their arrival and removal are enough, and a popup removed by any path
 *   can never leave the page stuck. The class sits on <html>; base.css does the rest.
 */
export const POPUPS = '.ui-sheet-backdrop, .adm-pop, .snd-preview, .picker-dialog-bg';

export function installScrollLock(doc = document) {
  const root = doc.documentElement;
  const sync = () => root.classList.toggle('is-locked', Boolean(doc.body.querySelector(`:scope > :is(${POPUPS})`)));
  new MutationObserver(sync).observe(doc.body, { childList: true });
  sync();
}
