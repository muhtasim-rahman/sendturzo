/*
 * Purpose: zoom a picture: mouse wheel at the pointer, two fingers, drag to move; a mouse click or a double tap jumps in and out.
 * Added: v1.3.1 (one click with a mouse in v1.3.2)
 * Notes: `zoomStep` is pure (sender.test.mjs). The only style set is the transform, through the CSSOM (the CSP).
 */
export const MAX_ZOOM = 6;

/** New position when the zoom changes around (px, py), measured from the picture's unzoomed top left corner. */
export function zoomStep(state, px, py, next, width, height) {
  const scale = Math.min(MAX_ZOOM, Math.max(1, next));
  const ratio = scale / state.scale;
  const keep = (v, size) => Math.min(0, Math.max(size * (1 - scale), v));
  return { scale, x: keep(px - (px - state.x) * ratio, width), y: keep(py - (py - state.y) * ratio, height) };
}

export function zoomable(stage, img) {
  let state = { scale: 1, x: 0, y: 0 };
  let moved = false;
  let pinch = null;
  let pointer = 'mouse';
  let origin = null;
  const points = new Map();
  const apply = () => {
    // The transform stays set at every scale: taking it away could leave thin stale lines on screen after zooming back out.
    img.style.transform = `translate(${state.x}px, ${state.y}px) scale(${state.scale})`;
    img.classList.toggle('is-zoomed', state.scale > 1);
    if (state.scale === 1) {
      stage.style.opacity = '0.99'; // one nudge makes the browser paint the whole area again
      requestAnimationFrame(() => {
        stage.style.opacity = '';
      });
    }
  };
  const box = () => {
    const r = img.getBoundingClientRect();
    return { left: r.left - state.x, top: r.top - state.y, width: r.width / state.scale, height: r.height / state.scale };
  };
  const zoomTo = (cx, cy, next) => {
    const b = box();
    state = zoomStep(state, cx - b.left, cy - b.top, next, b.width, b.height);
    apply();
  };
  const toggle = (e) => zoomTo(e.clientX, e.clientY, state.scale > 1 ? 1 : 2.5);
  const spread = () => {
    const [a, b] = [...points.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  const wheel = (e) => {
    e.preventDefault();
    zoomTo(e.clientX, e.clientY, state.scale * Math.exp(-e.deltaY * 0.0016));
  };
  const down = (e) => {
    pointer = e.pointerType || 'mouse';
    moved = false;
    origin = { x: e.clientX, y: e.clientY };
    if (e.target !== img && !points.size) return;
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (points.size === 2) pinch = { d: spread().d, scale: state.scale };
  };
  const move = (e) => {
    const was = points.get(e.pointerId);
    if (!was) return;
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (points.size === 2 && pinch) {
      const now = spread();
      zoomTo(now.x, now.y, (pinch.scale * now.d) / pinch.d);
      moved = true;
      return;
    }
    // A hand is never perfectly still: under 4 px it is a click, not a drag.
    if (!moved && origin && Math.hypot(e.clientX - origin.x, e.clientY - origin.y) <= 4) return;
    if (state.scale > 1) {
      const b = box();
      state = zoomStep({ ...state, x: state.x + e.clientX - was.x, y: state.y + e.clientY - was.y }, 0, 0, state.scale, b.width, b.height);
      moved = true;
      apply();
    }
  };
  const up = (e) => {
    points.delete(e.pointerId);
    pinch = null;
  };
  // v1.3.2: with a mouse one click zooms in and the next one out; fingers keep the double tap.
  const click = (e) => {
    if (e.target === img && pointer === 'mouse' && !moved && e.button === 0) toggle(e);
  };
  const twice = (e) => {
    if (e.target === img && pointer !== 'mouse') toggle(e);
  };
  img.draggable = false;
  stage.addEventListener('wheel', wheel, { passive: false });
  stage.addEventListener('pointerdown', down);
  stage.addEventListener('click', click);
  stage.addEventListener('dblclick', twice);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  return {
    moved: () => moved,
    destroy() {
      stage.removeEventListener('wheel', wheel);
      stage.removeEventListener('pointerdown', down);
      stage.removeEventListener('click', click);
      stage.removeEventListener('dblclick', twice);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    },
  };
}
