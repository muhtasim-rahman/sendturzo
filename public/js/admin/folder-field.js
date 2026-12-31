/*
 * Purpose: "where files go" in the link form: one dropdown of the default folder and every saved folder, grouped by the Drive account
 *   it lives in.
 * Added: v1.3.2 (its own dropdown in v1.3.3; adding folders moved to the Drive page)
 * Notes: the folder lists come from the Drive status (routes-admin-drive.js). On a wide screen the list opens under the button, on a
 *   phone as a sheet. A search box appears when there are more than six folders. A link on "Default folder" follows the default; a link
 *   with its own folder keeps its account. `folderTitle` is the one way a folder's name is written in the panel. v1.4.0: the choice is
 *   always checked against the list: a folder that is no longer on it (or "Default folder" when there is none) is shown as missing and
 *   the form is told, so it cannot quietly stay selected.
 */
import { el, fill, openSheet } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, driveStatus } from '../core/api.js';
import { avatar } from './avatar.js';
import { closePopover, isWide, popover, popoverAnchor } from './popover.js';

export const folderTitle = (folder, fallback) => (folder.label ? `${folder.label} (${folder.name || fallback})` : folder.name || fallback);
export const accountName = (account, fallback) => account.name || account.email || fallback;

/**
 * @param {{value: {id: string, name: string, account?: string}|null, onChange: (value: object|null) => void,
 *   onState?: (state: {missing: boolean}) => void}} options
 * @returns {HTMLElement & {markGone: () => void}} `markGone()`: the server said the chosen folder cannot be used.
 */
export function folderField(ctx, api, { value, onChange, onState = () => {} }) {
  const { t } = ctx;
  let current = value;
  let accounts = [];
  let loaded = false;
  let known = false; // the lists really arrived, so "not on the list" can be trusted
  let gone = false;
  const trigger = el('button', { id: 'lf-folder', class: 'adm-select', type: 'button', 'aria-haspopup': 'listbox', 'aria-expanded': 'false' });

  const main = () => accounts.find((a) => a.isDefault);
  const mainFolder = () => main()?.folders.find((f) => f.isDefault);
  const defaultLabel = () => {
    const folder = mainFolder();
    return folder ? t('admin.links.folderDefaultNamed', { name: folderTitle(folder, t('admin.drive.unnamed')) }) : t('admin.links.folderDefault');
  };
  /** The account and folder a value names, when the lists are loaded. */
  function find(wanted) {
    if (!wanted) return null;
    for (const a of accounts) {
      const folder = a.folders.find((f) => f.id === wanted.id && (wanted.account || main()?.id) === a.id);
      if (folder) return { a, folder };
    }
    return null;
  }

  function paint() {
    const hit = gone ? null : find(current);
    const missing = known && (current ? !hit : gone || !mainFolder());
    const removed = missing && Boolean(current);
    const title = missing ? t(removed ? 'admin.links.folderGone' : 'admin.links.folderChoose') : !current ? defaultLabel() : hit ? folderTitle(hit.folder, t('admin.drive.unnamed')) : current.name || t('admin.drive.unnamed');
    const account = missing ? null : current ? hit?.a : main();
    const sub = removed ? t('admin.links.folderGoneHint', { name: current.name || t('admin.drive.unnamed') }) : account ? accountName(account, t('admin.drive.account')) : loaded ? '' : t('admin.links.folderLoading');
    fill(
      trigger,
      account ? avatar(account, 32) : el('span', { class: 'adm-select-icon' }, icon(removed ? 'triangle-exclamation' : 'folder', { size: 16 })),
      el('span', { class: 'adm-select-text' }, el('span', { class: 'adm-select-title', text: title }), el('span', { class: 'adm-muted', text: sub })),
      icon('chevron-down', { size: 13 }),
    );
    trigger.classList.toggle('is-missing', missing);
    onState({ missing });
  }

  function choose(next) {
    current = next;
    gone = false;
    onChange(current);
    paint();
  }

  function list(close) {
    const items = el('div', { class: 'adm-options', role: 'listbox', 'aria-label': t('admin.links.groupFolder') });
    const option = (selected, iconName, title, sub, pick) =>
      el('button', { class: 'adm-option', type: 'button', role: 'option', 'aria-selected': String(selected), on: { click: () => { close(); pick(); trigger.focus({ preventScroll: true }); } } }, el('span', { class: 'adm-option-icon' }, icon(iconName, { size: 16 })), el('span', { class: 'adm-option-text' }, el('span', { class: 'adm-option-title', text: title }), sub ? el('span', { class: 'adm-muted', text: sub }) : null), selected ? icon('check', { size: 14 }) : null);
    function paintItems(query = '') {
      const q = query.trim().toLowerCase();
      const groups = accounts.map((a) => {
        const owner = accountName(a, t('admin.drive.account'));
        const rows = a.folders.filter((f) => !q || `${f.label} ${f.name} ${f.path} ${owner} ${a.email}`.toLowerCase().includes(q));
        if (!rows.length) return null;
        return el(
          'div',
          { role: 'group', 'aria-label': owner },
          el('p', { class: 'adm-options-head' }, avatar(a, 20), el('span', { text: a.name ? `${a.name} · ${a.email}` : owner })),
          rows.map((f) => {
            const selected = Boolean(current && current.id === f.id && (current.account || main()?.id) === a.id);
            return option(selected, 'folder', folderTitle(f, t('admin.drive.unnamed')), f.path, () => choose({ id: f.id, account: a.id, name: f.name }));
          }),
        );
      });
      const found = groups.filter(Boolean);
      fill(items, q || (known && !mainFolder()) ? null : option(!current, 'circle-check', defaultLabel(), t('admin.links.folderDefaultHint'), () => choose(null)), found, q && !found.length ? el('p', { class: 'adm-muted adm-options-none', text: t('admin.drive.noMatch') }) : null);
    }
    paintItems();
    const total = accounts.reduce((sum, a) => sum + a.folders.length, 0);
    const search = total > 6 ? el('input', { class: 'ui-input adm-plain', type: 'search', placeholder: t('admin.drive.search'), 'aria-label': t('admin.drive.search'), autocomplete: 'off' }) : null;
    search?.addEventListener('input', () => paintItems(search.value));
    const manage = el('button', { class: 'ui-btn ui-btn-quiet ui-btn-compact adm-options-manage', type: 'button', on: { click: () => { close(); api.go('drive'); } } }, icon('cloud', { size: 14 }), t('admin.links.folderManage'));
    return el('div', { class: 'adm-pop-list' }, search, items, manage);
  }

  trigger.addEventListener('click', () => {
    if (popoverAnchor() === trigger) return closePopover();
    if (isWide()) {
      let open = null;
      open = popover(trigger, list(() => open.close()), { match: true });
      return undefined;
    }
    let sheet = null;
    sheet = openSheet({ title: t('admin.links.groupFolder'), body: list(() => sheet.close()), closeLabel: t('common.close') });
    return undefined;
  });

  async function load() {
    try {
      const status = await api.callAdmin((token) => driveStatus(token));
      accounts = status.accounts || [];
      known = true;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      accounts = []; // the current choice stays
    }
    loaded = true;
    paint();
  }

  paint();
  load();
  return Object.assign(el('div', { class: 'adm-folderfield' }, trigger), {
    markGone() {
      gone = true;
      paint();
    },
  });
}
