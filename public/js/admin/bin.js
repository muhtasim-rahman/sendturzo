/*
 * Purpose: the Bin tab of the Links page: deleted links wait here for 28 days; put one back or remove it for good, one at a time or all together.
 * Added: v1.3.2
 * Notes: every action asks first. The owner wanted no multi-select: a row has its own two buttons, and two buttons act on everything. A
 *   restored link gets a new address when its old one was taken meanwhile, and the screen says so.
 */
import { el, fill, skeleton, errorView, confirmSheet, toast, announce } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, eraseBin, listBin, restoreBin } from '../core/api.js';
import { chooseAgain } from './folder-again.js';
import { formatSpan, formatRelative } from '../core/format.js';

/**
 * The Bin tab of the Links page (v1.4.1: no screen of its own).
 * @param {object} ctx @param {HTMLElement} host @param {{callAdmin: Function}} api @param {{onChange: () => void, onCount?: (n: number) => void}} options
 */
export function mountBin(ctx, host, api, { onChange, onCount }) {
  const { t } = ctx;
  const body = el('div', {});
  let items = [];
  let busy = false;

  async function load() {
    try {
      items = (await api.callAdmin((token) => listBin(token))).items;
      onCount?.(items.length);
      paint();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      fill(body, errorView({ error, title: t('error.title'), text: t('admin.bin.loadFailed'), actionLabel: t('error.retry'), onAction: load }));
    }
  }

  const ask = (key, danger, params) => confirmSheet({ title: t(`admin.bin.${key}Title`, params), text: t(`admin.bin.${key}Text`, params), confirmLabel: t(`admin.bin.${key}Yes`), cancelLabel: t('common.cancel'), closeLabel: t('common.close'), danger });

  /** v1.4.1: "restore all" comes back 20 at a time, so the panel can show how far it is. */
  async function restoreAll(total) {
    const bar = el('progress', { class: 'adm-progress', max: Math.max(1, total), value: 0 });
    const label = el('p', { class: 'adm-muted', role: 'status', text: t('admin.bin.progress', { done: 0, total }) });
    fill(body, el('div', { class: 'adm-bulk' }, label, bar));
    const sum = { restored: 0, renamed: [], blocked: [] };
    for (;;) {
      const res = await api.callAdmin((token) => restoreBin(token, { all: true, skip: sum.blocked.map((b) => b.id) }));
      sum.restored += res.restored;
      sum.renamed.push(...(res.renamed || []));
      sum.blocked.push(...(res.blocked || []));
      bar.value = sum.restored + sum.blocked.length;
      label.textContent = t('admin.bin.progress', { done: bar.value, total });
      if (!res.more || (!res.restored && !res.blocked?.length)) return sum;
    }
  }

  async function run(key, call, target, danger, params) {
    if (busy || (!('folder' in target) && !(await ask(key, danger, params)))) return;
    busy = true;
    body.classList.add('is-busy');
    try {
      const res = key === 'restoreAll' ? await restoreAll(params.n) : await api.callAdmin((token) => call(token, target));
      const renamed = res.renamed?.length ? res.renamed[0] : null;
      const kept = res.blocked?.length || 0; // v1.3.4: restore all leaves links whose folder is gone
      const message = kept ? t('admin.bin.blocked', { n: kept }) : renamed ? t('admin.bin.renamed', { code: renamed.to }) : t(call === restoreBin ? 'admin.bin.restored' : 'admin.bin.erased');
      toast(message, { ms: renamed || kept ? 7000 : 3000 });
      announce(message);
      onChange();
      await load();
    } catch (error) {
      // v1.3.4: its folder is gone: choose where its files should go, then restore.
      if (error instanceof ApiError && error.code === 'folder_gone' && target.id && !('folder' in target)) {
        const to = await chooseAgain(ctx, api, params.name).catch(() => null);
        busy = false;
        body.classList.remove('is-busy');
        return to ? run(key, call, { ...target, ...to }, danger, params) : undefined;
      }
      if (!(error instanceof ApiError && error.status === 401)) toast(t(error instanceof ApiError && error.code === 'too_many_links' ? 'admin.links.errors.tooMany' : 'hub.errors.generic'), { ms: 5000 });
      if (key === 'restoreAll') await load(); // the progress bar must not stay
    } finally {
      busy = false;
      body.classList.remove('is-busy');
    }
  }

  function row(item) {
    const now = Math.floor(Date.now() / 1000);
    const name = item.label || item.code;
    return el(
      'li',
      { class: 'adm-binrow' },
      el('div', { class: 'adm-row-main' }, el('p', { class: 'adm-person-name', text: name }), el('p', { class: 'adm-link-url', text: `${location.host}/${item.code}` }), el('p', { class: 'adm-muted', text: t('admin.bin.when', { deleted: formatRelative(item.deleted, now, 'en'), left: formatSpan(Math.max(0, item.until - now)) }) })),
      el(
        'div',
        { class: 'ui-actions' },
        el('button', { class: 'ui-btn ui-btn-compact', type: 'button', on: { click: () => run('restore', restoreBin, { id: item.id }, false, { name }) } }, icon('rotate', { size: 14 }), t('admin.bin.restore')),
        el('button', { class: 'ui-btn ui-btn-compact ui-btn-danger', type: 'button', on: { click: () => run('erase', eraseBin, { id: item.id }, true, { name }) } }, icon('trash-can', { size: 14 }), t('admin.bin.erase')),
      ),
    );
  }

  function paint() {
    if (!items.length) {
      fill(body, el('div', { class: 'adm-empty' }, el('span', { class: 'adm-empty-icon' }, icon('trash-can', { size: 26 })), el('p', { class: 'adm-person-name', text: t('admin.bin.emptyTitle') }), el('p', { class: 'adm-muted', text: t('admin.bin.emptyText') })));
      return;
    }
    fill(
      body,
      el('p', { class: 'adm-muted', text: t('admin.bin.hint') }),
      el(
        'div',
        { class: 'ui-actions adm-bin-all' },
        el('button', { class: 'ui-btn ui-btn-compact', type: 'button', on: { click: () => run('restoreAll', restoreBin, { all: true }, false, { n: items.length }) } }, icon('rotate', { size: 14 }), t('admin.bin.restoreAll')),
        el('button', { class: 'ui-btn ui-btn-compact ui-btn-danger', type: 'button', on: { click: () => run('eraseAll', eraseBin, { all: true }, true, { n: items.length }) } }, icon('trash-can', { size: 14 }), t('admin.bin.eraseAll')),
      ),
      el('ul', { class: 'adm-list' }, items.map(row)),
    );
  }

  fill(host, body);
  fill(body, skeleton(3));
  load();
}
