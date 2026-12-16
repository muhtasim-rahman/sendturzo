/*
 * Purpose: the Mirror logo mark as an SVG element built with the DOM (two mirrored pages and a dotted axis).
 * Added: v1.1.0
 * Notes: same geometry as resources/brand/mirror-logo-light.svg (viewBox 48, stroke 3.4, round caps). Colours come from CSS
 *   classes (ui-mark-left, ui-mark-axis, ui-mark-right in ui.css), so it follows light and dark mode.
 */
const SVG_NS = 'http://www.w3.org/2000/svg';
const PARTS = [
  ['ui-mark-left', 'M6 12a3 3 0 0 1 3-3h6l4 4v23a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3z'],
  ['ui-mark-right', 'M42 12a3 3 0 0 0-3-3h-6l-4 4v23a3 3 0 0 0 3 3h7a3 3 0 0 0 3-3z'],
  ['ui-mark-axis', 'M24 9v30'],
];

export function brandMark(size = 48) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.classList.add('ui-mark');
  for (const [cls, d] of PARTS) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('class', cls);
    svg.append(path);
  }
  return svg;
}
