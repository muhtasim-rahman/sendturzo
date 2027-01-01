/*
 * Purpose: small UI building blocks without a framework: element builder (text only, never markup), skeleton, error view and
 *   error boundary, live announcements, toast, bottom sheet and confirm sheet.
 * Added: v1.1.0 (fill/add and the back-button link for sheets in v1.2.1)
 * Notes: `el()` sets text with textContent and attributes with setAttribute, so user text can never become markup (rule R3).
 *   v1.2.1: put children into a node with `fill()` or `add()`, never with the native replaceChildren()/append() when a child can be
 *   null: the browser turns null into the visible text "null" (that was the "null" bug). The gate refuses that pattern. A sheet is
 *   a layer of the panel's back navigation (core/nav.js) while the panel runs, so the back button closes it first.
 *   Styles come from /css/ui.css; moving a sheet while it is dragged uses element.style (allowed by the strict CSP, which only
 *   blocks style attributes in markup). Every label a person reads is passed in by the caller from the i18n strings.
 */
import { icon } from './icons.js';
import { VERSION } from './version.js';
import { log } from './log.js';
import { nav } from './nav.js';
import { dropLayer, pushLayer, resetLayers } from './page-back.js';
import { enableSheetDrag } from './sheet-drag.js';
import { holdBeside, tappedRect, trackTaps } from './anchor.js';

if (typeof document !== 'undefined') trackTaps();

/** el('button', { class: 'ui-btn', type: 'button', on: { click: fn } }, icon('plus'), 'Add') */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'on') for (const [name, handler] of Object.entries(value)) node.addEventListener(name, handler);
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  append(node, children);
  return node;
}

function append(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
  }
}

export const clear = (node) => node.replaceChildren();

/** Replace what is inside `node`. null, undefined and false are skipped (the native replaceChildren(null) would write "null"). */
export function fill(node, ...children) {
  node.replaceChildren();
  append(node, children);
  return node;
}

/** Add to the end of `node`; same skipping rules as fill(). */
export function add(node, ...children) {
  append(node, children);
  return node;
}

/** Grey placeholder lines shown while something loads. Reduced-motion users get it without the shimmer (CSS). */
export function skeleton(lines = 3) {
  const box = el('div', { class: 'ui-skel', 'aria-hidden': 'true' });
  for (let i = 0; i < lines; i++) box.append(el('span', { class: i === lines - 1 ? 'ui-skel-line ui-skel-short' : 'ui-skel-line' }));
  return box;
}

/** v1.4.1: what went wrong, folded away, with a button that copies it. Holds no address of a link, token or typed text. */
export function errorDetails(error, { details = 'Details', copy = 'Copy details', copied = 'Copied' } = {}) {
  if (!error) return null;
  const lines = [`Code: ${String(error.code || error.name || 'Error').slice(0, 40)}`, error.status ? `Status: ${error.status}` : '', error.request ? `Request: ${error.request}` : '', `Time: ${new Date(error.at || Date.now()).toISOString()}`, `Version: ${VERSION}`].filter(Boolean).join('\n');
  const button = el('button', { class: 'ui-btn ui-btn-compact', type: 'button', text: copy });
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(lines);
      button.textContent = copied;
    } catch {
      button.textContent = copy;
    }
  });
  return el('details', { class: 'ui-details' }, el('summary', { text: details }), el('pre', { text: lines }), button);
}

/** @param {{title: string, text?: string, actionLabel?: string, onAction?: () => void, iconName?: string, error?: object, detailLabels?: object}} options */
export function errorView({ title, text, actionLabel, onAction, iconName = 'triangle-exclamation', error = null, detailLabels }) {
  return el(
    'div',
    { class: 'ui-state', role: 'alert' },
    el('span', { class: 'ui-state-icon' }, icon(iconName, { size: 28 })),
    el('h2', { class: 'ui-state-title', text: title }),
    text ? el('p', { class: 'ui-state-text', text }) : null,
    actionLabel && onAction ? el('button', { class: 'ui-btn ui-btn-primary', type: 'button', on: { click: onAction } }, actionLabel) : null,
    errorDetails(error, detailLabels),
  );
}

/** v1.4.1: the version in small quiet letters. `extra` adds, for example, the server's version when it differs. */
export const versionTag = (extra = '') => el('p', { class: 'ui-version', text: `v${VERSION}${extra}` });

/** Run `render`. When it throws, replace `root` with an error view that offers a retry (rule R5: every screen has a boundary). */
export async function boundary(root, render, labels) {
  const run = async () => {
    try {
      await render();
    } catch (error) {
      log('error', 'render_failed', { reason: String((error && error.name) || 'Error').slice(0, 40) });
      clear(root);
      root.append(errorView({ title: labels.title, text: labels.text, actionLabel: labels.retry, onAction: run, error }));
    }
  };
  await run();
}

/* ---------- announcements and toast ---------- */

let liveRegion = null;

/** Politely read out a short message to screen readers. */
export function announce(text) {
  if (!liveRegion) {
    liveRegion = el('div', { class: 'ui-sr', 'aria-live': 'polite', 'aria-atomic': 'true' });
    document.body.append(liveRegion);
  }
  liveRegion.textContent = '';
  setTimeout(() => {
    liveRegion.textContent = text;
  }, 30);
}

let toastNode = null;

/** A bar at the bottom with a message and one optional action. Replaces any toast already shown. */
export function toast(text, { actionLabel, onAction, ms = 0 } = {}) {
  toastNode?.remove();
  const bar = el('div', { class: 'ui-toast', role: 'status' }, el('span', { class: 'ui-toast-text', text }));
  if (actionLabel && onAction) {
    bar.append(el('button', { class: 'ui-btn ui-btn-quiet', type: 'button', on: { click: () => { bar.remove(); onAction(); } } }, actionLabel));
  }
  document.body.append(bar);
  toastNode = bar;
  if (ms > 0) setTimeout(() => bar.remove(), ms);
  return bar;
}

/* ---------- sheet ---------- */

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

/**
 * A bottom sheet on a phone, a centred dialog on a wide screen (v1.4.0: or, with `anchor`, a compact card beside a button). Esc, the backdrop, the close button, a downward drag and the
 * browser's back button close it. `dirty` (optional) says that closing would lose typed work: the panel then asks first.
 * @param {{title: string, body: Node, closeLabel: string, onClose?: () => void, dirty?: () => boolean}} options
 * @returns {{close: () => void, element: HTMLElement}}
 */
export function openSheet({ title, body, closeLabel, onClose, dirty, className = '', anchor = false }) {
  // v1.4.0: `anchor` (true: the control just tapped) makes it a compact card beside that control instead of a sheet or a dialog.
  const at = anchor === true ? tappedRect() : anchor?.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor || null;
  let letGo = null;
  const opener = document.activeElement;
  const app = document.getElementById('app');
  const titleId = `sheet-title-${Math.random().toString(36).slice(2, 8)}`;
  const panel = el(
    'div',
    { class: `ui-sheet ${anchor ? 'is-pop' : ''} ${className}`.replace(/\s+/g, ' ').trim(), role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
    el('div', { class: 'ui-sheet-grip', 'aria-hidden': 'true' }, el('span')),
    el('div', { class: 'ui-sheet-head' }, el('h2', { id: titleId, class: 'ui-sheet-title', text: title }), el('button', { class: 'ui-iconbtn', type: 'button', 'aria-label': closeLabel, on: { click: () => close() } }, icon('xmark'))),
    el('div', { class: 'ui-sheet-body' }, body),
  );
  const backdrop = el('div', { class: anchor ? 'ui-sheet-backdrop is-anchored' : 'ui-sheet-backdrop' }, panel);
  let closed = false;
  let layer = null;
  let pageLayer = null;

  /** The sheet leaves the screen (called by close(), or by the navigation when the back button was pressed). */
  function finish() {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey, true);
    letGo?.();
    backdrop.remove();
    if (!document.querySelector('.ui-sheet-backdrop')) app?.removeAttribute('inert'); // another sheet may still be open underneath
    if (opener && typeof opener.focus === 'function') opener.focus();
    onClose?.();
  }

  /** The person closes it (X, Esc, backdrop, drag, or a button inside). While the panel runs this also steps the history back. */
  function close() {
    if (closed) return;
    if (layer && nav.isOpen(layer)) nav.dismiss(layer);
    else if (pageLayer) dropLayer(pageLayer);
    else finish();
  }

  function onKey(event) {
    // v1.3.2: a sheet can open above a sheet (the date popup); only the top one listens to keys.
    if ([...document.querySelectorAll('.ui-sheet-backdrop')].pop() !== backdrop) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'Tab') {
      const items = [...panel.querySelectorAll(FOCUSABLE)];
      if (!items.length) return;
      const first = items[0];
      const last = items.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  }

  // v1.3.4: closed on the click, not on the first touch: the backdrop used to be gone before the click arrived, which then hit the page.
  let pressed = false;
  backdrop.addEventListener('pointerdown', (event) => {
    pressed = event.target === backdrop;
  });
  backdrop.addEventListener('click', (event) => {
    if (pressed && event.target === backdrop) close();
    pressed = false;
  });
  if (!anchor) enableSheetDrag(panel, close);
  document.addEventListener('keydown', onKey, true);
  app?.setAttribute('inert', '');
  document.body.append(backdrop);
  if (anchor) letGo = holdBeside(panel, at);
  layer = nav.push({ kind: 'sheet', onPop: finish, dirty });
  if (!layer) pageLayer = pushLayer(finish); // pages without the panel's navigation: back still closes the popup first
  (panel.querySelector('[data-autofocus]') || panel.querySelector(FOCUSABLE))?.focus();
  return { close, element: panel };
}

/** Ask before something destructive. Resolves true only when the person confirms. */
export function confirmSheet({ title, text, confirmLabel, cancelLabel, closeLabel, danger = false }) {
  return new Promise((resolve) => {
    let answer = false;
    const body = el(
      'div',
      { class: 'ui-confirm' },
      el('p', { class: 'ui-confirm-text', text }),
      el(
        'div',
        { class: 'ui-actions' },
        el('button', { class: 'ui-btn', type: 'button', on: { click: () => sheet.close() }, 'data-autofocus': true }, cancelLabel),
        el('button', { class: danger ? 'ui-btn ui-btn-danger' : 'ui-btn ui-btn-primary', type: 'button', on: { click: () => { answer = true; sheet.close(); } } }, confirmLabel),
      ),
    );
    const sheet = openSheet({ title, body, closeLabel, className: 'is-confirm', anchor: true, onClose: () => resolve(answer) });
  });
}

/** Remove every open sheet and toast, and make the page interactive again. Used when the admin panel locks. */
export function closeOverlays() {
  for (const node of document.querySelectorAll('.ui-sheet-backdrop, .ui-toast')) node.remove();
  resetLayers();
  document.getElementById('app')?.removeAttribute('inert');
}
