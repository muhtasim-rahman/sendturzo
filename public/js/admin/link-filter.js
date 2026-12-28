/*
 * Purpose: the "Links to show" sheet of Analytics: search, "All links", and a tick per link with its numbers.
 * Added: v1.3.3 (replaces the plain checkbox list)
 * Notes: nothing changes until "Show". No tick means every link. The list comes from the numbers already on screen.
 */
import { el, fill, openSheet } from '../core/ui.js';
import { icon } from '../core/icons.js';

/**
 * @param {{t: Function}} ctx
 * @param {{links: Array<{code: string, label: string, gone: boolean, visits: number, sends: number}>, chosen: string[], nameOf: Function, onApply: (codes: string[]) => void}} options
 */
export function openLinkFilter(ctx, { links, chosen, nameOf, onApply }) {
  const { t } = ctx;
  const picked = new Set(chosen);
  const list = el('ul', { class: 'adm-picks' });
  const apply = el('button', { class: 'ui-btn ui-btn-primary', type: 'button' });
  const tick = () => el('span', { class: 'adm-tick', 'aria-hidden': 'true' }, icon('check', { size: 11 }));
  const allButton = el('button', { class: 'adm-pick', type: 'button', on: { click: () => { picked.clear(); paint(); } } }, tick(), el('span', { class: 'adm-pick-text' }, el('strong', { text: t('admin.stats.all') })));
  let query = '';

  function paint() {
    const q = query.trim().toLowerCase();
    allButton.setAttribute('aria-pressed', String(picked.size === 0));
    const shown = links.filter((l) => !q || `${l.label} ${l.code}`.toLowerCase().includes(q));
    fill(
      list,
      shown.map((l) =>
        el(
          'li',
          {},
          el(
            'button',
            { class: 'adm-pick', type: 'button', 'aria-pressed': String(picked.has(l.code)), on: { click: () => { if (picked.has(l.code)) picked.delete(l.code); else picked.add(l.code); paint(); } } },
            tick(),
            el('span', { class: 'adm-pick-text' }, el('span', { class: 'adm-pick-name', text: nameOf(l) }), el('span', { class: 'adm-muted', text: `/${l.code}` })),
            el('span', { class: 'adm-pick-num adm-muted', text: t('admin.stats.pickNumbers', { visits: l.visits, sends: l.sends }) }),
          ),
        ),
      ),
      shown.length ? null : el('li', { class: 'adm-muted adm-picks-none', text: t('admin.stats.noLink') }),
    );
    fill(apply, icon('check', { size: 16 }), picked.size ? t('admin.stats.applyCount', { n: picked.size }) : t('admin.stats.applyAll'));
  }

  const search = el('input', { class: 'ui-input adm-plain', type: 'search', placeholder: t('admin.stats.search'), 'aria-label': t('admin.stats.search'), autocomplete: 'off' });
  search.addEventListener('input', () => {
    query = search.value;
    paint();
  });
  const sheet = openSheet({
    title: t('admin.stats.choose'),
    closeLabel: t('common.close'),
    body: el('div', { class: 'adm-filter' }, links.length > 5 ? search : null, allButton, list, el('div', { class: 'adm-filter-foot' }, apply)),
  });
  apply.addEventListener('click', () => {
    sheet.close();
    onApply([...picked].slice(0, 200));
  });
  paint();
  return sheet;
}
