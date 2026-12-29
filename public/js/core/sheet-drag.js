/*
 * Purpose: a phone sheet follows the finger from anywhere on it: down as far as it is pulled (and closes past a point or with a flick),
 *   up only a little, like a stretch.
 * Added: v1.3.4 (before, only the small handle could be dragged)
 * Notes: a swipe that would scroll something inside the sheet scrolls it; the sheet moves only when that list is at its end in that
 *   direction. Text fields are left alone. On a wide screen the sheet is a centred box and is not dragged.
 */
const HOLD = 'input, textarea, select, [contenteditable], [data-nodrag]';

export function enableSheetDrag(panel, close) {
  let start = null;
  let mode = '';
  let dy = 0;

  const scrollerOf = (node) => {
    for (let at = node; at && at !== panel.parentElement; at = at.parentElement) {
      if (at.scrollHeight > at.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
    }
    return null;
  };
  const place = (y) => {
    panel.style.transform = y ? `translateY(${y}px)` : '';
  };
  const begin = (x, y, target) => {
    if (window.matchMedia('(min-width: 640px)').matches || target.closest?.(HOLD)) return;
    start = { x, y, t: Date.now(), box: scrollerOf(target) };
    mode = '';
    dy = 0;
  };
  const move = (x, y, event) => {
    if (!start || mode === 'no') return;
    const dx = x - start.x;
    dy = y - start.y;
    if (!mode) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      const box = start.box;
      const free = !box || (dy > 0 ? box.scrollTop <= 0 : box.scrollTop + box.clientHeight >= box.scrollHeight - 1);
      mode = Math.abs(dy) > Math.abs(dx) && free ? 'drag' : 'no';
      if (mode === 'no') return;
      panel.classList.add('is-dragging');
    }
    if (event.cancelable) event.preventDefault();
    place(dy > 0 ? dy : -Math.min(28, Math.sqrt(-dy) * 2.5));
  };
  const end = () => {
    if (!start) return;
    const dragged = mode === 'drag';
    const speed = dy / Math.max(1, Date.now() - start.t);
    start = null;
    mode = '';
    if (!dragged) return;
    panel.classList.remove('is-dragging');
    if (dy > Math.min(120, panel.offsetHeight * 0.35) || (dy > 30 && speed > 0.55)) {
      place(panel.offsetHeight + 40);
      setTimeout(() => {
        close();
        place(0); // still here only when closing was refused (unsaved work)
      }, 170);
    } else place(0);
  };

  panel.addEventListener('touchstart', (e) => (e.touches.length === 1 ? begin(e.touches[0].clientX, e.touches[0].clientY, e.target) : end()), { passive: true });
  panel.addEventListener('touchmove', (e) => move(e.touches[0].clientX, e.touches[0].clientY, e), { passive: false });
  panel.addEventListener('touchend', end);
  panel.addEventListener('touchcancel', end);
  // A mouse (a narrow window on a computer) drags by the handle only.
  const grip = panel.querySelector('.ui-sheet-grip');
  grip.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse') return;
    begin(e.clientX, e.clientY, grip);
    grip.setPointerCapture(e.pointerId);
  });
  grip.addEventListener('pointermove', (e) => e.pointerType === 'mouse' && move(e.clientX, e.clientY, e));
  grip.addEventListener('pointerup', (e) => e.pointerType === 'mouse' && end());
}
