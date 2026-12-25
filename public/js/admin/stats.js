/*
 * Purpose: the Analytics view: visits, people, sends, files and size by day, for every link or a chosen few.
 * Added: v1.3.2
 * Notes: the numbers come from /admin/stats. The chart is a small inline SVG (bars by day, the value of a day on hover or tap); no chart
 *   library and no inline styles (the CSP). "Visitors" and "senders" are different browsers, counted over the whole chosen time, so a total
 *   is not the sum of its days. Counting starts with v1.3.2, and the screen says since when it has data.
 */
import { el, fill, skeleton, errorView, openSheet } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, readStats } from '../core/api.js';
import { formatBytes } from '../core/format.js';

const RANGES = [7, 30, 90, 365];
const METRICS = ['visits', 'visitors', 'sends', 'senders', 'files', 'bytes'];
const SVG = 'http://www.w3.org/2000/svg';

export const valueText = (metric, n) => (metric === 'bytes' ? formatBytes(n) : String(n));
/** A round number at or above `max`, for the top of the chart. */
export function niceTop(max) {
  if (max <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 4, 5, 10].map((m) => m * step).find((n) => n >= max);
}
const dayText = (d) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));

function svg(tag, attrs, ...kids) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  node.append(...kids);
  return node;
}

function chart(days, metric, onPick) {
  const W = 600;
  const H = 180;
  const top = niceTop(Math.max(0, ...days.map((d) => d[metric])));
  const slot = W / days.length;
  const width = Math.max(1, slot * 0.68);
  const bars = days.map((d, i) => {
    const h = d[metric] ? Math.max(2, (d[metric] / top) * (H - 8)) : 0;
    const hit = svg('rect', { class: 'adm-chart-hit', x: i * slot, y: 0, width: slot, height: H });
    const bar = svg('rect', { class: 'adm-chart-bar', x: i * slot + (slot - width) / 2, y: H - h, width, height: h, rx: Math.min(3, width / 2) });
    const g = svg('g', {}, hit, bar, svg('title', {}, `${dayText(d.d)}: ${valueText(metric, d[metric])}`));
    g.addEventListener('pointerenter', () => onPick(d));
    g.addEventListener('click', () => onPick(d));
    return g;
  });
  const lines = [0, 0.5].map((f) => svg('line', { class: 'adm-chart-grid', x1: 0, x2: W, y1: f * (H - 8) + 8, y2: f * (H - 8) + 8 }));
  return el(
    'div',
    { class: 'adm-chart' },
    el('div', { class: 'adm-chart-scale' }, el('span', { text: valueText(metric, top) }), el('span', { text: valueText(metric, metric === 'bytes' ? top / 2 : Math.round(top / 2)) }), el('span', { text: '0' })),
    svg('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': metric }, ...lines, ...bars),
    el('div', { class: 'adm-chart-days' }, el('span', { text: dayText(days[0].d) }), el('span', { text: dayText(days[days.length - 1].d) })),
  );
}

/** @param {object} ctx @param {HTMLElement} host @param {{callAdmin: Function}} api */
export function mountStats(ctx, host, api) {
  const { t } = ctx;
  let range = 30;
  let codes = []; // [] = every link
  let metric = 'sends';
  let data = null;
  let turn = 0;
  let gone = false;
  const body = el('div', {});
  const filters = el('div', { class: 'adm-toolbar' });

  async function load() {
    const mine = ++turn;
    body.classList.add('is-busy');
    paintFilters();
    try {
      const res = await api.callAdmin((token) => readStats(token, { days: range, ...(codes.length ? { codes } : {}) }));
      if (mine !== turn || gone) return;
      data = res;
      paint();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      fill(body, errorView({ title: t('error.title'), text: t('admin.stats.loadFailed'), actionLabel: t('error.retry'), onAction: load }));
    } finally {
      if (mine === turn) body.classList.remove('is-busy');
    }
  }

  const nameOf = (l) => `${l.label || l.code}${l.gone ? ` (${t('admin.stats.gone')})` : ''}`;
  function chooseLinks() {
    if (!data) return;
    const picked = new Set(codes);
    const all = el('input', { type: 'checkbox', checked: picked.size ? null : true });
    const boxes = data.links.map((l) => {
      const input = el('input', { type: 'checkbox', value: l.code, checked: picked.has(l.code) ? true : null });
      input.addEventListener('change', () => {
        all.checked = !boxes.some((b) => b.input.checked);
      });
      return { input, node: el('label', { class: 'adm-check' }, input, el('span', { text: nameOf(l) })) };
    });
    all.addEventListener('change', () => {
      if (all.checked) for (const b of boxes) b.input.checked = false;
    });
    const apply = el('button', { class: 'ui-btn ui-btn-primary', type: 'button' }, icon('check', { size: 16 }), t('admin.stats.apply'));
    const sheet = openSheet({ title: t('admin.stats.choose'), closeLabel: t('common.close'), body: el('div', { class: 'adm-checks' }, el('label', { class: 'adm-check' }, all, el('strong', { text: t('admin.stats.all') })), boxes.map((b) => b.node), el('div', { class: 'ui-actions adm-sheet-actions' }, apply)) });
    apply.addEventListener('click', () => {
      codes = boxes.filter((b) => b.input.checked).map((b) => b.input.value).slice(0, 200);
      sheet.close();
      load();
    });
  }

  function paintFilters() {
    const one = codes.length === 1 ? data?.links.find((l) => l.code === codes[0]) : null;
    fill(
      filters,
      el('div', { class: 'adm-tabs', role: 'group', 'aria-label': t('admin.stats.range') }, RANGES.map((n) => el('button', { class: 'adm-tab', type: 'button', 'aria-selected': String(n === range), on: { click: () => { range = n; load(); } } }, t(`admin.stats.ranges.d${n}`)))),
      el('button', { class: 'ui-btn ui-btn-compact', type: 'button', on: { click: chooseLinks } }, icon('link', { size: 14 }), one ? nameOf(one) : codes.length ? t('admin.stats.some', { n: codes.length }) : t('admin.stats.all')),
    );
  }

  function paint() {
    paintFilters();
    const readout = el('p', { class: 'adm-muted', role: 'status', text: t('admin.stats.tap') });
    const tile = (key) => el('button', { class: 'adm-tile', type: 'button', 'aria-pressed': String(key === metric), on: { click: () => { metric = key; paint(); } } }, el('span', { text: t(`admin.stats.${key}`) }), el('strong', { text: valueText(key, data.totals[key]) }));
    const shown = data.links.filter((l) => (!codes.length || codes.includes(l.code)) && (l.visits || l.sends || l.files));
    fill(
      body,
      el('div', { class: 'adm-tiles6' }, METRICS.map(tile)),
      el(
        'section',
        { class: 'adm-block' },
        el('h3', { class: 'adm-block-title' }, icon('chart-column', { size: 15 }), t('admin.stats.byDay', { metric: t(`admin.stats.${metric}`) })),
        chart(data.days, metric, (d) => {
          readout.textContent = `${dayText(d.d)}: ${valueText(metric, d[metric])}`;
        }),
        readout,
      ),
      el(
        'section',
        { class: 'adm-block' },
        el('h3', { class: 'adm-block-title' }, icon('list', { size: 15 }), t('admin.stats.perLink')),
        shown.length
          ? el('ul', { class: 'adm-statlist' }, shown.map((l) => el('li', {}, el('span', { class: 'adm-statname', text: nameOf(l) }), el('span', { class: 'adm-muted', text: t('admin.stats.line', { visits: l.visits, sends: l.sends, files: l.files, size: formatBytes(l.bytes) }) }))))
          : el('p', { class: 'adm-muted', text: t('admin.stats.none') }),
      ),
      el('p', { class: 'ui-hint', text: data.since ? t('admin.stats.since', { day: dayText(data.since) }) : t('admin.stats.notYet') }),
    );
  }

  fill(host, filters, body);
  fill(body, skeleton(5));
  load();
  return () => {
    gone = true;
  };
}
