/*
 * Purpose: the Analytics page: visits, people, sends, files and size by day, compared with the time before, for every link or a chosen few.
 * Added: v1.3.2 (rebuilt in v1.3.3: cards with the change, a chart that follows the finger, a searchable link filter, ranked links)
 * Notes: the numbers come from /admin/stats. The chart is chart.js (our own SVG). "Visitors" and "senders" are different browsers,
 *   counted over the whole chosen time, so a total is not the sum of its days. Counting starts with v1.3.2, and the screen says since when
 *   it has data.
 */
import { el, fill, skeleton, errorView } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, readStats } from '../core/api.js';
import { formatBytes } from '../core/format.js';
import { createChart, dayText, niceTop } from './chart.js';
import { openLinkFilter } from './link-filter.js';

export { niceTop };

const RANGES = [7, 30, 90, 365];
const METRICS = ['visits', 'visitors', 'sends', 'senders', 'files', 'bytes'];
const ICONS = { visits: 'eye', visitors: 'user', sends: 'paper-plane', senders: 'user-group', files: 'file', bytes: 'hard-drive' };
const TOP = 8;

export const valueText = (metric, n) => (metric === 'bytes' ? formatBytes(n) : new Intl.NumberFormat('en-US').format(n));

/** How a total moved against the time before: `{kind: 'up'|'down'|'same'|'new', percent}`, or null when there is nothing to compare. */
export function change(now, before) {
  if (before === null || before === undefined) return null;
  if (!before) return now ? { kind: 'new', percent: 0 } : null;
  const percent = Math.round(((now - before) / before) * 100);
  return { kind: percent > 0 ? 'up' : percent < 0 ? 'down' : 'same', percent: Math.abs(percent) };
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
  let showAll = false;
  let chart = null;
  const body = el('div', { class: 'adm-stats' });
  const filters = el('div', { class: 'adm-statbar' });

  async function load() {
    const mine = ++turn;
    body.classList.add('is-loading');
    paintFilters();
    try {
      const res = await api.callAdmin((token) => readStats(token, { days: range, ...(codes.length ? { codes } : {}) }));
      if (mine !== turn || gone) return;
      data = res;
      paint();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      fill(body, errorView({ error, title: t('error.title'), text: t('admin.stats.loadFailed'), actionLabel: t('error.retry'), onAction: load }));
    } finally {
      if (mine === turn) body.classList.remove('is-loading');
    }
  }

  const nameOf = (l) => `${l.label || l.code}${l.gone ? ` (${t('admin.stats.gone')})` : ''}`;

  function paintFilters() {
    const one = codes.length === 1 ? data?.links.find((l) => l.code === codes[0]) : null;
    const chosen = one ? nameOf(one) : codes.length ? t('admin.stats.some', { n: codes.length }) : t('admin.stats.all');
    fill(
      filters,
      el('div', { class: 'adm-ranges', role: 'group', 'aria-label': t('admin.stats.range') }, RANGES.map((n) => el('button', { type: 'button', 'aria-pressed': String(n === range), on: { click: () => { range = n; load(); } } }, t(`admin.stats.ranges.d${n}`)))),
      el('div', { class: 'adm-statpick' }, el('button', { class: `adm-filterbtn${codes.length ? ' is-set' : ''}`, type: 'button', disabled: data ? null : true, on: { click: () => openLinkFilter(ctx, { links: data.links, chosen: codes, nameOf, onApply: (next) => { codes = next; showAll = false; load(); } }) } }, icon('sliders', { size: 14 }), el('span', { text: chosen }), icon('chevron-down', { size: 11 })), codes.length ? el('button', { class: 'ui-iconbtn', type: 'button', 'aria-label': t('admin.stats.clear'), title: t('admin.stats.clear'), on: { click: () => { codes = []; load(); } } }, icon('xmark', { size: 14 })) : null),
    );
  }

  function delta(key) {
    const moved = change(data.totals[key], data.previous?.[key]);
    if (!moved) return el('span', { class: 'adm-delta', text: ' ' });
    const text = moved.kind === 'new' ? t('admin.stats.deltaNew') : moved.kind === 'same' ? '0%' : `${moved.kind === 'up' ? '+' : '−'}${moved.percent}%`;
    return el('span', { class: `adm-delta is-${moved.kind}`, text });
  }

  function linkRows() {
    const shown = data.links.filter((l) => (!codes.length || codes.includes(l.code)) && (l.visits || l.sends || l.files)).sort((a, b) => b[metric] - a[metric] || b.visits - a.visits);
    if (!shown.length) return el('p', { class: 'adm-muted', text: t('admin.stats.none') });
    const most = Math.max(1, ...shown.map((l) => l[metric]));
    const rows = (showAll ? shown : shown.slice(0, TOP)).map((l) => {
      const bar = el('span', { class: 'adm-rank-bar', 'aria-hidden': 'true' });
      bar.style.width = `${Math.round((l[metric] / most) * 100)}%`;
      return el(
        'li',
        { class: 'adm-rank' },
        el('div', { class: 'adm-rank-top' }, el('span', { class: 'adm-rank-name', text: nameOf(l) }), el('strong', { text: valueText(metric, l[metric]) })),
        el('span', { class: 'adm-rank-track' }, bar),
        el('span', { class: 'adm-muted adm-rank-line', text: t('admin.stats.line', { visits: l.visits, sends: l.sends, files: l.files, size: formatBytes(l.bytes) }) }),
      );
    });
    return [el('ul', { class: 'adm-ranks' }, rows), shown.length > TOP ? el('button', { class: 'ui-btn ui-btn-quiet ui-btn-compact', type: 'button', on: { click: () => { showAll = !showAll; paint(); } } }, showAll ? t('admin.stats.less') : t('admin.stats.showAll', { n: shown.length })) : null];
  }

  function paint() {
    paintFilters();
    chart?.destroy();
    chart = createChart({ days: data.days, metric, metrics: METRICS, label: (m) => t(`admin.stats.${m}`), format: valueText });
    const tile = (key) => el('button', { class: 'adm-kpi', type: 'button', 'aria-pressed': String(key === metric), on: { click: () => { metric = key; paint(); } } }, el('span', { class: 'adm-kpi-label' }, icon(ICONS[key], { size: 12 }), t(`admin.stats.${key}`)), el('strong', { text: valueText(key, data.totals[key]) }), delta(key));
    fill(
      body,
      el('div', { class: 'adm-kpis' }, METRICS.map(tile)),
      data.previous ? el('p', { class: 'ui-hint adm-compare', text: t('admin.stats.compare', { n: range }) }) : null,
      el('section', { class: 'adm-block' }, el('h2', { class: 'adm-block-title' }, icon('chart-column', { size: 15 }), t('admin.stats.byDay', { metric: t(`admin.stats.${metric}`) })), chart.element),
      el('section', { class: 'adm-block' }, el('h2', { class: 'adm-block-title' }, icon('link', { size: 15 }), t('admin.stats.perLink')), linkRows()),
      el('p', { class: 'ui-hint', text: data.since ? t('admin.stats.since', { day: dayText(data.since) }) : t('admin.stats.notYet') }),
    );
  }

  fill(host, filters, body);
  fill(body, skeleton(5));
  load();
  return () => {
    gone = true;
    chart?.destroy();
  };
}
