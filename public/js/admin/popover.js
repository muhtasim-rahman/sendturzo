/*
 * Purpose: a small panel that opens beside a button on a wide screen (the link menu, the folder list, row menus).
 * Added: v1.3.3 (it was inside link-actions.js since v1.2.1)
 * Notes: a press outside, the button again, Escape, resizing or going back closes it. Scrolling inside the panel keeps it open (the
 *   page itself cannot scroll while it is up, core/scroll-lock.js). Only one is open at a time.
 */
let shown = null;

export const closePopover = () => shown?.close();
export const popoverAnchor = () => shown?.anchor || null;

/**
 * @param {HTMLElement} anchor the button it belongs to
 * @param {HTMLElement} box the panel (class adm-pop is added)
 * @param {{match?: boolean}} [options] match: at least as wide as the button
 */
export function popover(anchor, box, { match = false } = {}) {
  closePopover();
  box.classList.add('adm-pop');
  const off = () => {
    if (shown?.anchor === anchor) shown = null;
    box.remove();
    anchor.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', key, true);
    window.removeEventListener('scroll', scrolled, true);
    window.removeEventListener('resize', off);
    window.removeEventListener('popstate', off);
  };
  const outside = (event) => {
    if (box.contains(event.target) || anchor.contains(event.target)) return;
    off();
    // v1.3.4: the tap that closes the menu does only that; it must not also press what lies under it.
    const swallow = (click) => {
      click.stopPropagation();
      click.preventDefault();
    };
    document.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => document.removeEventListener('click', swallow, true), 500);
  };
  const scrolled = (event) => {
    if (!box.contains(event.target)) off();
  };
  const key = (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    off();
    anchor.focus({ preventScroll: true });
  };
  document.body.append(box);
  const at = anchor.getBoundingClientRect();
  if (match) box.style.width = `${Math.max(at.width, 260)}px`;
  const height = box.offsetHeight;
  const below = window.innerHeight - at.bottom - 8;
  box.style.right = `${Math.max(8, document.documentElement.clientWidth - at.right)}px`;
  box.style.top = `${height > below && at.top > below ? Math.max(8, at.top - height - 4) : at.bottom + 4}px`;
  anchor.setAttribute('aria-expanded', 'true');
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', key, true);
  window.addEventListener('scroll', scrolled, true);
  window.addEventListener('resize', off);
  window.addEventListener('popstate', off);
  box.querySelector('input, [aria-selected="true"], button')?.focus({ preventScroll: true });
  shown = { close: off, anchor };
  return shown;
}

/** The width from which menus open beside their button instead of as a bottom sheet (the same as admin.css). */
export const isWide = () => window.matchMedia('(min-width: 640px)').matches;
