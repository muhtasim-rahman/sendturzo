/*
 * Purpose: "back closes the popup first" on pages that do not run the admin's navigation (core/nav.js): the sender's page and the
 *   sign-in screens. Every open popup holds one history entry.
 * Added: v1.3.4
 * Notes: closing a popup by hand steps the history back; that step is announced so it is not taken for the person pressing back, and a
 *   popup opened before it arrived gets its entry afterwards. The entries carry no address change.
 */
const layers = [];
let skipping = 0;
let queued = 0;
let listening = false;

const enter = () => history.pushState({ stLayer: layers.length }, '');

function onPop() {
  if (skipping) {
    skipping -= 1;
    while (!skipping && queued) {
      queued -= 1;
      enter();
    }
    return;
  }
  layers.pop()?.close();
}

/** @param {() => void} close removes the popup from the page. @returns the layer to hand to dropLayer. */
export function pushLayer(close) {
  if (!listening) {
    window.addEventListener('popstate', onPop);
    listening = true;
  }
  const layer = { close };
  layers.push(layer);
  if (skipping) queued += 1;
  else enter();
  return layer;
}

/** The popup is closed by hand. */
export function dropLayer(layer) {
  const at = layers.indexOf(layer);
  if (at < 0) return;
  layers.splice(at, 1);
  layer.close();
  if (queued) queued -= 1;
  else {
    skipping += 1;
    history.back();
  }
}

/** Every popup was removed at once (the panel locked). */
export function resetLayers() {
  layers.length = 0;
}
