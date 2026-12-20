/*
 * Purpose: the SendTurzo logo mark as an SVG element built with the DOM: a rounded tile with a corner arrow (the one mark used for
 *   the favicon, the app icons, the headers and the entry pages).
 * Added: v1.1.0 (replaced the two-page Mirror mark with the corner-arrow tile in v1.2.1)
 * Notes: same geometry as public/icons/icon.svg (viewBox 48, tile radius 11, glyph stroke 3.4 with round caps). Colours come from CSS
 *   classes (ui-mark-tile, ui-mark-glyph in ui.css) that read --accent and --on-accent, so it follows light and dark mode. The old
 *   Mirror mark stays in resources/brand/ only.
 */
const SVG_NS = 'http://www.w3.org/2000/svg';

export function brandMark(size = 48) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.classList.add('ui-mark');
  const tile = document.createElementNS(SVG_NS, 'rect');
  tile.setAttribute('width', '48');
  tile.setAttribute('height', '48');
  tile.setAttribute('rx', '11');
  tile.setAttribute('class', 'ui-mark-tile');
  const glyph = document.createElementNS(SVG_NS, 'g');
  glyph.setAttribute('class', 'ui-mark-glyph');
  glyph.setAttribute('transform', 'translate(8 8) scale(.667)');
  for (const d of ['M9 39V14a5 5 0 0 1 5-5h12', 'M21 27L39 9M28 9h11v11']) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    glyph.append(path);
  }
  svg.append(tile, glyph);
  return svg;
}
