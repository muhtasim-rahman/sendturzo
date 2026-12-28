/*
 * Purpose: the Analytics chart: values by day as bars (up to 31 days) or a line, with a box that follows the pointer or finger and says
 *   everything about that day.
 * Added: v1.3.3 (before, a fixed small chart inside stats.js)
 * Notes: plain SVG drawn at the real width (redrawn when the width changes), so text is never stretched; no chart library. Dragging
 *   sideways on a phone moves the box, up and down still scrolls the page; the arrow keys step through the days.
 */
import { el } from '../core/ui.js';

const SVG = 'http://www.w3.org/2000/svg';
const HEIGHT = 210;
const PAD = { top: 10, right: 6, bottom: 24, left: 44 };

function svg(tag, attrs = {}, ...kids) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  node.append(...kids);
  return node;
}

/** A round number at or above `max`, for the top of the chart. */
export function niceTop(max) {
  if (max <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 4, 5, 10].map((m) => m * step).find((n) => n >= max);
}

export const dayText = (d, long = false) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', ...(long ? { weekday: 'short' } : {}), timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));

/**
 * @param {{days: Array<object>, metric: string, metrics: string[], label: (metric: string) => string, format: (metric: string, n: number) => string}} options
 * @returns {{element: HTMLElement, destroy: () => void}}
 */
export function createChart({ days, metric, metrics, label, format }) {
  const stage = el('div', { class: 'adm-chart-stage' });
  const tip = el('div', { class: 'adm-tip', hidden: true });
  const spoken = el('p', { class: 'ui-sr', 'aria-live': 'polite' });
  const element = el('div', { class: 'adm-chartbox', tabindex: '0', role: 'group', 'aria-label': label(metric) }, stage, tip, spoken);
  const bars = days.length <= 31;
  const top = niceTop(Math.max(0, ...days.map((d) => d[metric])));
  let width = 0;
  let marks = [];
  let guide = null;
  let dot = null;
  let at = -1;

  const inner = () => width - PAD.left - PAD.right;
  const xOf = (i) => PAD.left + (bars ? (i + 0.5) * (inner() / days.length) : days.length === 1 ? inner() / 2 : (i * inner()) / (days.length - 1));
  const yOf = (n) => PAD.top + (1 - n / top) * (HEIGHT - PAD.top - PAD.bottom);

  function draw() {
    const base = yOf(0);
    const ticks = [0, 0.5, 1].map((f) => (metric === 'bytes' ? top * f : Math.round(top * f)));
    const grid = ticks.flatMap((n) => [
      svg('line', { class: 'adm-chart-grid', x1: PAD.left, x2: width - PAD.right, y1: yOf(n), y2: yOf(n) }),
      svg('text', { class: 'adm-chart-text', x: PAD.left - 6, y: yOf(n) + 4, 'text-anchor': 'end' }, format(metric, n)),
    ]);
    const count = Math.min(days.length, width < 420 ? 4 : 6);
    const picks = [...new Set(Array.from({ length: count }, (_, k) => Math.round((k * (days.length - 1)) / Math.max(1, count - 1))))];
    const dates = picks.map((i) => svg('text', { class: 'adm-chart-text', x: xOf(i), y: HEIGHT - 6, 'text-anchor': i === 0 ? 'start' : i === days.length - 1 ? 'end' : 'middle' }, dayText(days[i].d)));
    let shapes;
    if (bars) {
      const slot = inner() / days.length;
      const w = Math.max(2, Math.min(28, slot * 0.66));
      marks = days.map((d, i) => {
        const h = d[metric] ? Math.max(3, base - yOf(d[metric])) : 0;
        return svg('rect', { class: 'adm-chart-bar', x: xOf(i) - w / 2, y: base - h, width: w, height: h, rx: Math.min(4, w / 2) });
      });
      shapes = marks;
    } else {
      marks = [];
      const points = days.map((d, i) => `${xOf(i).toFixed(1)},${yOf(d[metric]).toFixed(1)}`);
      shapes = [svg('path', { class: 'adm-chart-area', d: `M${xOf(0)},${base} L${points.join(' L')} L${xOf(days.length - 1)},${base} Z` }), svg('path', { class: 'adm-chart-line', d: `M${points.join(' L')}` })];
    }
    guide = svg('line', { class: 'adm-chart-guide', y1: PAD.top, y2: base, x1: 0, x2: 0, visibility: 'hidden' });
    dot = svg('circle', { class: 'adm-chart-dot', r: 4.5, cx: 0, cy: 0, visibility: 'hidden' });
    stage.replaceChildren(svg('svg', { width, height: HEIGHT, viewBox: `0 0 ${width} ${HEIGHT}`, 'aria-hidden': 'true' }, ...grid, guide, ...shapes, dot, ...dates));
    if (at >= 0) show(at);
  }

  function show(i, pointer = null) {
    at = Math.max(0, Math.min(days.length - 1, i));
    const day = days[at];
    const x = xOf(at);
    guide.setAttribute('x1', x);
    guide.setAttribute('x2', x);
    guide.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', x);
    dot.setAttribute('cy', yOf(day[metric]));
    dot.setAttribute('visibility', bars ? 'hidden' : 'visible');
    marks.forEach((mark, k) => mark.classList.toggle('is-on', k === at));
    stage.classList.add('is-reading');
    tip.replaceChildren(el('p', { class: 'adm-tip-day', text: dayText(day.d, true) }), ...metrics.map((m) => el('p', { class: `adm-tip-row${m === metric ? ' is-main' : ''}` }, el('span', { text: label(m) }), el('strong', { text: format(m, day[m]) }))));
    tip.hidden = false;
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    const px = pointer ? pointer.x : x;
    const py = pointer ? pointer.y : yOf(day[metric]);
    // Beside the pointer, on the side with room; never outside the chart's width.
    const left = px + 14 + tw <= width ? px + 14 : Math.max(0, px - 14 - tw);
    tip.style.left = `${left}px`;
    tip.style.top = `${Math.max(-th / 2, Math.min(py - th / 2, HEIGHT - th))}px`;
  }

  function hide() {
    at = -1;
    tip.hidden = true;
    stage.classList.remove('is-reading');
    guide?.setAttribute('visibility', 'hidden');
    dot?.setAttribute('visibility', 'hidden');
    marks.forEach((mark) => mark.classList.remove('is-on'));
  }

  function follow(event) {
    const box = stage.getBoundingClientRect();
    const x = event.clientX - box.left;
    const rel = (x - PAD.left) / Math.max(1, inner());
    const i = bars ? Math.floor(rel * days.length) : Math.round(rel * (days.length - 1));
    show(i, { x, y: event.clientY - box.top });
  }
  stage.addEventListener('pointermove', follow);
  stage.addEventListener('pointerdown', follow);
  stage.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'mouse') hide();
  });
  const outside = (event) => {
    if (!element.contains(event.target)) hide();
  };
  document.addEventListener('pointerdown', outside, true);
  element.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') return hide();
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return undefined;
    event.preventDefault();
    show(at < 0 ? days.length - 1 : at + (event.key === 'ArrowLeft' ? -1 : 1));
    spoken.textContent = `${dayText(days[at].d, true)}: ${format(metric, days[at][metric])}`;
    return undefined;
  });

  const watch = new ResizeObserver(() => {
    const next = Math.round(element.clientWidth);
    if (next > 0 && next !== width) {
      width = next;
      draw();
    }
  });
  watch.observe(element);
  return {
    element,
    destroy() {
      watch.disconnect();
      document.removeEventListener('pointerdown', outside, true);
    },
  };
}
