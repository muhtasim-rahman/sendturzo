/*
 * Purpose: compact popups that open beside the button that asked for them (confirmations, small menus, quick choices).
 * Added: v1.4.0
 * Notes: the last few tapped controls are remembered, so a popup needs no anchor handed to it: it uses the newest one still on the
 *   screen (a menu item is gone once its menu closes; its button is not). `beside` is pure (anchor.test.mjs). Without a recent tap
 *   (the back button, for example) the card sits at the bottom of the screen, never in the middle.
 */
const CONTROLS = 'button, a[href], [role="button"], [role="option"], summary, label';
const FRESH_MS = 8000;
const GAP = 8;
const EDGE = 10;
let taps = [];

export function trackTaps(doc = document) {
  doc.addEventListener(
    'click',
    (event) => {
      const node = event.target.closest?.(CONTROLS);
      if (node) taps = [{ node, rect: node.getBoundingClientRect(), at: Date.now() }, ...taps.filter((t) => t.node !== node)].slice(0, 4);
    },
    true,
  );
}

/** Where the newest tapped control is (or was), or null. */
export function tappedRect() {
  const fresh = taps.filter((tap) => Date.now() - tap.at < FRESH_MS);
  const here = fresh.find((tap) => tap.node.isConnected && tap.node.getClientRects().length);
  return here ? here.node.getBoundingClientRect() : fresh[0]?.rect || null;
}

const clamp = (value, low, high) => Math.min(Math.max(value, low), Math.max(low, high));

/**
 * Where a card goes: under the control, else above it, else as near as it fits; lined up with the control's outer side.
 * @param {{top: number, bottom: number, left: number, right: number}|null} at
 * @param {{width: number, height: number}} card
 * @param {{width: number, height: number}} view
 * @returns {{left: number, top: number, origin: string}}
 */
export function beside(at, card, view) {
  const maxLeft = view.width - card.width - EDGE;
  const maxTop = view.height - card.height - EDGE;
  if (!at) return { left: clamp((view.width - card.width) / 2, EDGE, maxLeft), top: clamp(maxTop - EDGE, EDGE, maxTop), origin: '50% 100%' };
  const onLeft = (at.left + at.right) / 2 < view.width / 2;
  const left = clamp(onLeft ? at.left : at.right - card.width, EDGE, maxLeft);
  const below = at.bottom + GAP;
  const above = at.top - GAP - card.height;
  const top = below <= maxTop ? below : above >= EDGE ? above : clamp(below, EDGE, maxTop);
  return { left, top, origin: `${onLeft ? 'left' : 'right'} ${top >= at.bottom ? 'top' : 'bottom'}` };
}

/** Keep `panel` beside `at` while it is open: it grows, the keyboard opens, the window changes. @returns {() => void} stop */
export function holdBeside(panel, at) {
  const place = () => {
    const view = window.visualViewport;
    const spot = beside(at, { width: panel.offsetWidth, height: panel.offsetHeight }, { width: document.documentElement.clientWidth, height: view?.height || window.innerHeight });
    panel.style.left = `${spot.left}px`;
    panel.style.top = `${spot.top + (view?.offsetTop || 0)}px`;
    panel.style.transformOrigin = spot.origin;
  };
  place();
  const watch = window.ResizeObserver ? new ResizeObserver(place) : null;
  watch?.observe(panel);
  window.addEventListener('resize', place);
  window.visualViewport?.addEventListener('resize', place);
  return () => {
    watch?.disconnect();
    window.removeEventListener('resize', place);
    window.visualViewport?.removeEventListener('resize', place);
  };
}
