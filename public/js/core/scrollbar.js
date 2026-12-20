/*
 * Purpose: a floating scrollbar for the page on desktop. The native bar is hidden, so a long page and a short page have the same
 *   width and switching sections no longer makes the layout jump. A slim thumb floats over the right edge while the page scrolls or
 *   the pointer is near the edge. It works like a normal scrollbar: drag the thumb, or press on the track above or below it to scroll
 *   there with an animation, and hold to keep going until the thumb is under the pointer.
 * Added: v1.2.1
 * Notes: only for a fine pointer with hover (mouse, trackpad). Phones and tablets keep their own scrollbar. The wheel, the keyboard,
 *   touch and find-in-page still scroll the page natively; this only draws and drives a thumb, so it is hidden from assistive
 *   technology (aria-hidden). `prefers-reduced-motion` turns the animation into a jump. The maths is pure (tested without a browser).
 *   Styles: /css/ui.css (.ui-sb). Only the page scrolls this way; scrollable popups keep the native bar.
 */
const MIN_THUMB = 40;
const HIDE_AFTER_MS = 1000;
const HOLD_DELAY_MS = 380;
const PAGE_RATIO = 0.9;
const HOLD_SPEED = 1.6; // viewport heights per second while holding

/** Thumb size and offset inside a track as tall as the viewport. */
export function thumbGeometry({ scrollTop, scrollHeight, clientHeight, minThumb = MIN_THUMB }) {
  const maxScroll = Math.max(0, scrollHeight - clientHeight);
  if (maxScroll <= 0 || clientHeight <= 0) return { visible: false, size: 0, offset: 0, maxOffset: 0, maxScroll: 0 };
  const size = Math.min(clientHeight, Math.max(minThumb, (clientHeight * clientHeight) / scrollHeight));
  const maxOffset = clientHeight - size;
  const offset = (Math.min(Math.max(scrollTop, 0), maxScroll) / maxScroll) * maxOffset;
  return { visible: true, size, offset, maxOffset, maxScroll };
}

/** The scroll position that puts the thumb's middle under `pointerY` (clamped to the page). */
export function scrollTopForPointer(pointerY, geometry) {
  if (!geometry.visible || geometry.maxOffset <= 0) return 0;
  const offset = Math.min(Math.max(pointerY - geometry.size / 2, 0), geometry.maxOffset);
  return (offset / geometry.maxOffset) * geometry.maxScroll;
}

/** One page step toward `goal`, never past it. */
export function stepToward(scrollTop, goal, clientHeight) {
  const distance = goal - scrollTop;
  const step = Math.min(Math.abs(distance), clientHeight * PAGE_RATIO);
  return scrollTop + Math.sign(distance) * step;
}

/** The scroll position after dragging the thumb `deltaY` pixels from where the drag began. */
export function scrollTopForDrag(startScrollTop, deltaY, geometry) {
  if (!geometry.visible || geometry.maxOffset <= 0) return startScrollTop;
  const next = startScrollTop + (deltaY / geometry.maxOffset) * geometry.maxScroll;
  return Math.min(Math.max(next, 0), geometry.maxScroll);
}

const easeOut = (t) => 1 - (1 - t) ** 3;

/** Install the floating scrollbar when the device suits it. Returns a function that removes it. */
export function installScrollbar(win = window) {
  const doc = win.document;
  const fine = win.matchMedia('(hover: hover) and (pointer: fine)');
  const reduced = win.matchMedia('(prefers-reduced-motion: reduce)');
  let teardown = null;

  function build() {
    const root = doc.documentElement;
    const track = doc.createElement('div');
    track.className = 'ui-sb';
    track.setAttribute('aria-hidden', 'true');
    const thumb = doc.createElement('div');
    thumb.className = 'ui-sb-thumb';
    track.append(thumb);
    doc.body.append(track);
    root.classList.add('has-sb');

    const scroller = () => doc.scrollingElement || root;
    const geometry = () => {
      const s = scroller();
      return thumbGeometry({ scrollTop: s.scrollTop, scrollHeight: s.scrollHeight, clientHeight: root.clientHeight });
    };
    let hideTimer = 0;
    let animation = 0;
    let dragging = false;
    let holding = false;
    let nearEdge = false;

    const paint = () => {
      const g = geometry();
      track.hidden = !g.visible;
      if (!g.visible) return;
      thumb.style.height = `${g.size}px`;
      thumb.style.transform = `translateY(${g.offset}px)`;
    };
    const reveal = () => {
      track.classList.add('is-visible');
      win.clearTimeout(hideTimer);
      hideTimer = win.setTimeout(() => {
        if (!dragging && !holding && !nearEdge) track.classList.remove('is-visible');
      }, HIDE_AFTER_MS);
    };
    const stopAnimation = () => {
      if (animation) win.cancelAnimationFrame(animation);
      animation = 0;
    };
    const animateTo = (to) => {
      stopAnimation();
      const s = scroller();
      const from = s.scrollTop;
      if (reduced.matches || Math.abs(to - from) < 2) {
        s.scrollTop = to;
        return;
      }
      const duration = Math.min(360, 160 + Math.abs(to - from) / 6);
      const began = win.performance.now();
      const frame = (nowMs) => {
        const t = Math.min(1, (nowMs - began) / duration);
        s.scrollTop = from + (to - from) * easeOut(t);
        animation = t < 1 ? win.requestAnimationFrame(frame) : 0;
      };
      animation = win.requestAnimationFrame(frame);
    };

    const onScroll = () => {
      paint();
      reveal();
    };
    const onMove = (event) => {
      const near = win.innerWidth - event.clientX <= 18;
      if (near === nearEdge) return;
      nearEdge = near;
      track.classList.toggle('is-near', near);
      if (near) reveal();
    };

    /* press on the track (above or below the thumb) */
    const onTrackDown = (event) => {
      if (event.button !== 0 || event.target === thumb) return;
      event.preventDefault();
      const pointerY = event.clientY;
      holding = true;
      track.setPointerCapture?.(event.pointerId);
      const goalNow = () => scrollTopForPointer(pointerY, geometry());
      const s = scroller();
      animateTo(stepToward(s.scrollTop, goalNow(), root.clientHeight));
      const holdTimer = win.setTimeout(() => {
        if (!holding) return;
        stopAnimation();
        let last = win.performance.now();
        const loop = (nowMs) => {
          if (!holding) return;
          const goal = goalNow();
          const gap = goal - s.scrollTop;
          const move = Math.min(Math.abs(gap), ((nowMs - last) / 1000) * root.clientHeight * HOLD_SPEED);
          last = nowMs;
          if (Math.abs(gap) < 1) return;
          s.scrollTop += Math.sign(gap) * move;
          animation = win.requestAnimationFrame(loop);
        };
        animation = win.requestAnimationFrame(loop);
      }, HOLD_DELAY_MS);
      const release = () => {
        holding = false;
        win.clearTimeout(holdTimer);
        track.removeEventListener('pointerup', release);
        track.removeEventListener('pointercancel', release);
        reveal();
      };
      track.addEventListener('pointerup', release);
      track.addEventListener('pointercancel', release);
    };

    /* drag the thumb */
    const onThumbDown = (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      stopAnimation();
      dragging = true;
      thumb.classList.add('is-drag');
      thumb.setPointerCapture?.(event.pointerId);
      const startY = event.clientY;
      const startTop = scroller().scrollTop;
      const g = geometry();
      const move = (e) => {
        scroller().scrollTop = scrollTopForDrag(startTop, e.clientY - startY, g);
      };
      const up = () => {
        dragging = false;
        thumb.classList.remove('is-drag');
        thumb.removeEventListener('pointermove', move);
        thumb.removeEventListener('pointerup', up);
        thumb.removeEventListener('pointercancel', up);
        reveal();
      };
      thumb.addEventListener('pointermove', move);
      thumb.addEventListener('pointerup', up);
      thumb.addEventListener('pointercancel', up);
    };

    track.addEventListener('pointerdown', onTrackDown);
    thumb.addEventListener('pointerdown', onThumbDown);
    win.addEventListener('scroll', onScroll, { passive: true });
    win.addEventListener('resize', paint);
    doc.addEventListener('pointermove', onMove, { passive: true });
    const observer = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(paint) : null;
    observer?.observe(doc.body);
    paint();

    return () => {
      stopAnimation();
      win.clearTimeout(hideTimer);
      win.removeEventListener('scroll', onScroll);
      win.removeEventListener('resize', paint);
      doc.removeEventListener('pointermove', onMove);
      observer?.disconnect();
      track.remove();
      root.classList.remove('has-sb');
    };
  }

  const sync = () => {
    if (fine.matches && !teardown) teardown = build();
    else if (!fine.matches && teardown) {
      teardown();
      teardown = null;
    }
  };
  fine.addEventListener?.('change', sync);
  sync();
  return () => {
    fine.removeEventListener?.('change', sync);
    teardown?.();
    teardown = null;
  };
}
