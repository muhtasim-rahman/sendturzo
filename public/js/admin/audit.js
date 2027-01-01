/*
 * Purpose: the log of admin actions under Account (kept 180 days).
 * Added: v1.4.1
 * Notes: closed until asked for, so the Account page stays light. An action the panel has no words for shows its short code.
 */
import { el, fill, skeleton, errorView } from '../core/ui.js';
import { ApiError, readAudit } from '../core/api.js';
import { formatMoment } from '../core/format.js';

export function mountAudit(ctx, host, api) {
  const { t } = ctx;
  const body = el('div', {});
  let items = [];
  let next = '';

  const name = (action) => {
    const key = `admin.audit.a.${action.replace(/\./g, '_')}`;
    const text = t(key);
    return text === key ? action : text;
  };

  async function load(more = false) {
    if (!more) fill(body, skeleton(3));
    try {
      const res = await api.callAdmin((token) => readAudit(token, more ? next : ''));
      items = more ? [...items, ...res.items] : res.items;
      next = res.next;
      paint();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      fill(body, errorView({ error, title: t('error.title'), text: t('admin.audit.loadFailed'), actionLabel: t('error.retry'), onAction: () => load() }));
    }
  }

  function paint() {
    fill(
      body,
      items.length
        ? el('ul', { class: 'adm-list' }, items.map((line) => el('li', { class: 'adm-auditrow' }, el('p', { class: 'adm-person-name', text: `${name(line.action)}${line.target ? `: ${line.target}` : ''}` }), el('p', { class: 'adm-muted', text: [line.who, formatMoment(line.t)].filter(Boolean).join(' · ') }))))
        : el('p', { class: 'adm-muted', text: t('admin.audit.empty') }),
      next ? el('button', { class: 'ui-btn ui-btn-compact adm-more', type: 'button', on: { click: () => load(true) } }, t('admin.sends.more')) : null,
    );
  }

  const open = el('button', { class: 'ui-btn ui-btn-compact', type: 'button', on: { click: () => { open.remove(); load(); } } }, t('admin.audit.show'));
  fill(host, el('h2', { id: 'audit-title', class: 'adm-h2', text: t('admin.audit.title') }), el('p', { class: 'ui-hint', text: t('admin.audit.hint') }), open, body);
}
