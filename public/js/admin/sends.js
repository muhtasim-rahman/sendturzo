/*
 * Purpose: the Sends section: every send, newest first, with filters and paging, and one send in full.
 * Added: v1.4.1
 * Notes: one page is 20 sends. It is read again about every 30 seconds while only the first page is shown (`api.peek`, no activity).
 *   One send opens as a screen of the back navigation; removing its record needs the PIN and never touches Drive. All names,
 *   messages and file names come from senders and are set as text only.
 */
import { el, fill, skeleton, errorView, confirmSheet, toast } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { nav } from '../core/nav.js';
import { ApiError, listSends, readSend, removeSend } from '../core/api.js';
import { formatBytes, formatMoment } from '../core/format.js';
import { createLive } from '../core/live.js';
import { adminPath } from './routes.js';

const STATUSES = ['', 'running', 'done', 'partial', 'failed', 'unfinished'];
const DAY = 86400;
const dayStart = (value) => {
  const [y, m, d] = String(value).split('-').map(Number);
  return y && m && d ? Math.floor(new Date(y, m - 1, d).getTime() / 1000) : 0;
};

export function mountSends(ctx, host, api) {
  const { t } = ctx;
  const wanted = api.takeSends?.() || {};
  const filter = { code: wanted.code || '', status: '', from: '', to: '' };
  let items = [];
  let next = '';
  let total = 0;
  let links = [];
  let pages = 1;
  let turn = 0;
  let layer = null;
  let gone = false;

  const listBox = el('div', {});
  const filterBox = el('div', { class: 'adm-filters' });
  const screen = el('div', {});

  const query = (before = '') => ({ code: filter.code, status: filter.status, from: dayStart(filter.from), to: filter.to ? dayStart(filter.to) + DAY - 1 : 0, before });
  const silent = (error) => error instanceof ApiError && error.status === 401;

  async function load({ more = false, quiet = false } = {}) {
    const mine = ++turn;
    if (!more && !quiet) fill(listBox, skeleton(4));
    try {
      const res = await (quiet ? api.peek : api.callAdmin)((token) => listSends(token, query(more ? next : '')));
      if (gone || mine !== turn) return;
      items = more ? [...items, ...res.items] : res.items;
      pages = more ? pages + 1 : 1;
      next = res.next;
      total = res.total;
      links = res.links;
      paintFilters();
      paintList();
    } catch (error) {
      if (silent(error) || quiet || gone || mine !== turn) return;
      fill(listBox, errorView({ error, title: t('error.title'), text: t('admin.sends.loadFailed'), actionLabel: t('error.retry'), onAction: () => load() }));
    }
  }

  const pill = (status) => el('span', { class: `adm-state adm-st-${status}`, text: t(`admin.sends.status.${status}`) });
  const linkName = (row) => `${row.label || row.code}${row.linkGone ? ` (${t('admin.sends.linkGone')})` : ''}`;
  const fileText = (row) => t('admin.sends.files', { done: row.done, files: row.files, size: formatBytes(row.bytes) });

  function paintFilters() {
    const chips = el(
      'div',
      { class: 'adm-sendchips', role: 'group', 'aria-label': t('admin.sends.statusLabel') },
      STATUSES.map((status) => el('button', { class: 'adm-chipbtn', type: 'button', 'aria-pressed': String(filter.status === status), on: { click: () => { filter.status = status; paintFilters(); load(); } } }, t(status ? `admin.sends.status.${status}` : 'admin.sends.all'))),
    );
    const select = el('select', { class: 'ui-input adm-plain', 'aria-label': t('admin.sends.linkLabel'), on: { change: (e) => { filter.code = e.target.value; load(); } } }, el('option', { value: '', text: t('admin.sends.allLinks') }), links.map((link) => el('option', { value: link.code, text: `${link.label || link.code}${link.gone ? ` (${t('admin.sends.linkGone')})` : ''}` })));
    select.value = filter.code;
    const date = (key) => {
      const input = el('input', { class: 'ui-input', type: 'date', 'aria-label': t(`admin.sends.${key}`), on: { change: (e) => { filter[key] = e.target.value; load(); } } });
      input.value = filter[key];
      return el('label', { class: 'adm-datefield' }, el('span', { class: 'adm-muted', text: t(`admin.sends.${key}`) }), input);
    };
    fill(filterBox, chips, select, el('div', { class: 'adm-dates' }, date('from'), date('to')));
  }

  function paintList() {
    if (!items.length) {
      return fill(listBox, el('div', { class: 'adm-empty' }, el('span', { class: 'adm-empty-icon' }, icon('paper-plane', { size: 26 })), el('p', { class: 'adm-person-name', text: t('admin.sends.emptyTitle') }), el('p', { class: 'adm-muted', text: t('admin.sends.emptyText') })));
    }
    return fill(
      listBox,
      el('p', { class: 'adm-muted', text: t('admin.sends.count', { n: total }) }),
      el(
        'ul',
        { class: 'adm-list' },
        items.map((row) =>
          el(
            'li',
            {},
            el(
              'button',
              { class: 'adm-send', type: 'button', on: { click: () => open(row.id) } },
              el('span', { class: 'adm-run-top' }, el('strong', { text: row.name || t('admin.sends.noName') }), pill(row.status)),
              row.message ? el('span', { class: 'adm-send-msg', text: row.message }) : null,
              el('span', { class: 'adm-muted', text: `${linkName(row)} · ${fileText(row)}` }),
              el('span', { class: 'adm-muted', text: [formatMoment(row.t), row.device, row.place].filter(Boolean).join(' · ') }),
            ),
          ),
        ),
      ),
      next ? el('button', { class: 'ui-btn adm-more', type: 'button', on: { click: (e) => { e.currentTarget.disabled = true; load({ more: true }); } } }, t('admin.sends.more')) : null,
    );
  }

  /* ---------- one send ---------- */
  function close() {
    layer = null;
    fill(host, filterBox, listBox);
    api.setTitle(t('admin.nav.sends'));
  }

  async function open(id) {
    const back = () => (layer ? nav.dismiss(layer) : close());
    fill(screen, skeleton(5));
    fill(host, el('div', { class: 'adm-formhead' }, el('button', { class: 'ui-btn ui-btn-quiet ui-btn-compact', type: 'button', on: { click: back } }, icon('chevron-left', { size: 16 }), t('admin.sends.back'))), screen);
    api.setTitle(t('admin.sends.one'));
    layer = nav.push({ kind: 'screen', url: adminPath('sends'), onPop: close });
    window.scrollTo(0, 0);
    try {
      const { send } = await api.callAdmin((token) => readSend(token, id));
      if (!gone) paintOne(send, back);
    } catch (error) {
      if (!silent(error)) fill(screen, errorView({ error, title: t('error.title'), text: t('admin.sends.loadFailed'), actionLabel: t('error.retry'), onAction: () => { back(); open(id); } }));
    }
  }

  function paintOne(send, back) {
    const row = (label, value) => (value ? el('div', { class: 'adm-kv' }, el('span', { class: 'adm-muted', text: t(`admin.sends.${label}`) }), el('span', { text: value })) : null);
    async function remove() {
      if (!(await confirmSheet({ title: t('admin.sends.deleteTitle'), text: t('admin.sends.deleteText'), confirmLabel: t('admin.sends.delete'), cancelLabel: t('common.cancel'), closeLabel: t('common.close'), danger: true }))) return;
      try {
        await api.callAdmin((token) => removeSend(token, send.id));
        toast(t('admin.sends.deleted'), { ms: 3000 });
        back();
        load();
      } catch (error) {
        if (!silent(error)) toast(t('hub.errors.generic'), { ms: 4000 });
      }
    }
    fill(
      screen,
      el('div', { class: 'adm-run-top' }, el('strong', { class: 'adm-send-name', text: send.name || t('admin.sends.noName') }), pill(send.status)),
      send.message ? el('p', { class: 'adm-send-full', text: send.message }) : null,
      el(
        'div',
        { class: 'adm-card-flat' },
        row('link', linkName(send)),
        row('time', formatMoment(send.t)),
        row('ended', send.ended ? formatMoment(send.ended) : ''),
        row('size', fileText(send)),
        row('device', [send.info.pl, send.info.br].filter(Boolean).join(' · ') || send.device),
        row('place', send.place),
        row('ip', send.ip),
      ),
      send.folder ? el('a', { class: 'ui-btn', href: `https://drive.google.com/drive/folders/${encodeURIComponent(send.folder.id)}`, target: '_blank', rel: 'noopener noreferrer' }, icon('folder-open', { size: 16 }), t('admin.sends.openFolder')) : null,
      send.items.length
        ? el('ul', { class: 'adm-list adm-files' }, send.items.map((file) => el('li', { class: 'adm-filerow' }, icon(file.state === 'done' ? 'circle-check' : file.state === 'failed' ? 'triangle-exclamation' : 'clock', { size: 16, label: t(`admin.sends.file.${file.state}`) }), el('span', { class: 'adm-filename', text: file.name }), el('span', { class: 'adm-muted', text: formatBytes(file.size) }))))
        : el('p', { class: 'adm-muted', text: t('admin.sends.noFiles') }),
      el('button', { class: 'ui-btn ui-btn-danger ui-btn-compact', type: 'button', on: { click: remove } }, icon('trash-can', { size: 14 }), t('admin.sends.delete')),
    );
  }

  fill(host, filterBox, listBox);
  paintFilters();
  load().then(() => {
    if (wanted.id && !gone) open(wanted.id);
  });
  const live = createLive({ idle: Infinity, run: () => (!layer && pages === 1 && !document.activeElement?.closest?.('.adm-filters') && !document.querySelector('.ui-sheet-backdrop') ? load({ quiet: true }) : undefined) });
  return () => {
    gone = true;
    live.stop();
    if (layer) nav.dismiss(layer, { force: true });
  };
}
