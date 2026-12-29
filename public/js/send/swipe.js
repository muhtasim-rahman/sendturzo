/*
 * Purpose: on a phone, sliding a finger left or right over a preview moves to the next or the previous file, and the picture follows.
 * Added: v1.3.4
 * Notes: not while a picture is zoomed (the finger pans it), not on a video's or audio's own controls, and not while something under the
 *   finger can still scroll sideways (a wide table or code). At the first and last file it only gives a little.
 */
const CONTROLS_PX = 64;

export function swipeable(stage, { can, go }) {
  let start = null;
  let mode = '';
  let dx = 0;

  const place = (x) => {
    stage.style.transform = x ? `translateX(${x}px)` : '';
  };
  const scrollsOn = (node, towardsStart) => {
    for (let at = node; at && at !== stage; at = at.parentElement) {
      if (at.scrollWidth > at.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(at).overflowX)) {
        if (towardsStart ? at.scrollLeft > 0 : at.scrollLeft + at.clientWidth < at.scrollWidth - 1) return true;
      }
    }
    return false;
  };
  const settle = () => {
    stage.classList.remove('is-swiping');
    place(0);
  };

  stage.addEventListener('touchstart', (event) => {
    start = null;
    if (event.touches.length !== 1) return settle(); // two fingers zoom
    const { clientX: x, clientY: y } = event.touches[0];
    const node = event.target;
    if (node.classList?.contains('is-zoomed')) return undefined;
    if ((node.tagName === 'VIDEO' || node.tagName === 'AUDIO') && y > node.getBoundingClientRect().bottom - CONTROLS_PX) return undefined;
    start = { x, y, at: Date.now(), node };
    mode = '';
    dx = 0;
    return undefined;
  }, { passive: true });

  stage.addEventListener('touchmove', (event) => {
    if (!start || mode === 'no' || event.touches.length !== 1) return;
    dx = event.touches[0].clientX - start.x;
    const dy = event.touches[0].clientY - start.y;
    if (!mode) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      mode = Math.abs(dx) > Math.abs(dy) * 1.2 && !scrollsOn(start.node, dx > 0) ? 'swipe' : 'no';
      if (mode === 'no') return;
      stage.classList.add('is-swiping');
    }
    if (event.cancelable) event.preventDefault();
    place(can(dx < 0 ? 1 : -1) ? dx : dx / 4);
  }, { passive: false });

  const end = () => {
    if (!start || mode !== 'swipe') {
      start = null;
      return;
    }
    const by = dx < 0 ? 1 : -1;
    const far = Math.abs(dx) > stage.clientWidth * 0.22;
    const flick = Math.abs(dx) > 30 && Math.abs(dx) / Math.max(1, Date.now() - start.at) > 0.45;
    start = null;
    if (!can(by) || !(far || flick)) {
      settle();
      return;
    }
    const width = stage.clientWidth;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    stage.classList.remove('is-swiping'); // the old one slides out
    place(-by * width);
    setTimeout(() => {
      stage.classList.add('is-swiping'); // jump to the other side without animating, then slide the new one in
      go(by);
      place(by * width);
      void stage.offsetWidth;
      settle();
    }, still ? 0 : 160);
  };
  stage.addEventListener('touchend', end);
  stage.addEventListener('touchcancel', end);
}
