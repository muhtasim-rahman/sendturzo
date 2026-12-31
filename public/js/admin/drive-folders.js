/*
 * Purpose: the "Folders" part of the Drive page: every saved folder of every account in one list, with search, a filter by account, the
 *   account it lives in, and a menu per folder (set or remove default, label, ID, remove from the list).
 * Added: v1.3.3 (the folders were inside each account card before)
 * Notes: drawing only; the actions belong to drive.js, which also keeps what is running or failed per folder (`rows`). Removing a folder
 *   takes it off this list and never touches Drive.
 */
import { el, fill, openSheet } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { avatar } from './avatar.js';
import { accountName, folderTitle } from './folder-field.js';
import { closePopover, isWide, popover, popoverAnchor } from './popover.js';

/** All folders of all accounts, the default first, then by account and name. */
export function allFolders(accounts) {
  return accounts
    .flatMap((account) => account.folders.map((folder) => ({ account, folder })))
    .sort((a, b) => Number(b.folder.isDefault) - Number(a.folder.isDefault) || (a.folder.label || a.folder.name).localeCompare(b.folder.label || b.folder.name));
}

/** Folders matching the search words and, when given, one account. */
export function matching(items, query, accountId) {
  const words = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter(({ account, folder }) => {
    if (accountId && account.id !== accountId) return false;
    const text = `${folder.label} ${folder.name} ${folder.path} ${account.name} ${account.email}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export const rowKey = (account, folder) => `${account.id}|${folder.id}`;

/**
 * @param {{t: Function}} ctx
 * @param {{accounts: Array, rows: Map<string, {busy?: string, error?: string}>, state: {query: string, account: string}, actions: object}} options
 */
export function folderList(ctx, { accounts, rows, state, actions }) {
  const { t } = ctx;
  const items = allFolders(accounts);
  const list = el('ul', { class: 'adm-flist' });
  const empty = el('p', { class: 'adm-muted adm-fempty' });

  function menu(anchor, account, folder) {
    if (popoverAnchor() === anchor) return closePopover();
    let open = null;
    const item = (iconName, label, run) => el('li', {}, el('button', { class: 'adm-menu-item', type: 'button', on: { click: () => { open.close(); run(); } } }, el('span', { class: 'adm-menu-icon' }, icon(iconName, { size: 16 })), el('span', { class: 'adm-menu-text' }, el('span', { class: 'adm-menu-label', text: label }))));
    const body = el(
      'ul',
      { class: 'adm-menu' },
      folder.isDefault ? item('circle-check', t('admin.drive.unsetDefault'), () => actions.unsetDefault(account, folder)) : item('circle-check', t('admin.drive.makeDefault'), () => actions.makeDefault(account, folder)),
      item('pen', t('admin.drive.labelTitle'), () => actions.rename(account, folder)),
      item('copy', t('admin.drive.copyId'), () => actions.copyId(folder)),
      folder.inUse ? el('li', {}, el('p', { class: 'adm-menu-note', text: t('admin.drive.folderInUse', { count: folder.inUse }) })) : item('xmark', t('admin.drive.removeFolder'), () => actions.remove(account, folder)),
    );
    open = isWide() ? popover(anchor, body) : openSheet({ title: folderTitle(folder, t('admin.drive.unnamed')), body, closeLabel: t('common.close'), anchor });
    return open;
  }

  function card({ account, folder }) {
    const name = folderTitle(folder, t('admin.drive.unnamed'));
    const running = rows.get(rowKey(account, folder));
    const more = el('button', { class: 'ui-iconbtn', type: 'button', 'aria-haspopup': 'true', 'aria-expanded': 'false', 'aria-label': t('admin.drive.more', { name }), disabled: running?.busy ? true : null, on: { click: (e) => menu(e.currentTarget, account, folder) } }, icon('ellipsis'));
    return el(
      'li',
      { class: `adm-fcard${folder.isDefault ? ' is-default' : ''}${running?.busy ? ' is-busy' : ''}`, 'aria-busy': running?.busy ? 'true' : null },
      el('span', { class: 'adm-fcard-icon' }, icon(folder.isDefault ? 'folder-open' : 'folder', { size: 16 })),
      el(
        'div',
        { class: 'adm-fcard-main' },
        el('p', { class: 'adm-fcard-name' }, el('span', { text: name }), folder.isDefault ? el('span', { class: 'adm-pill adm-pill-ok', text: t('admin.drive.default') }) : null),
        // v1.3.4: one line under the name: whose Drive, and where in it.
        el('p', { class: 'adm-owner', title: [account.email, folder.path].filter(Boolean).join(', ') }, avatar(account, 16), el('span', { class: 'adm-owner-name', text: accountName(account, t('admin.drive.account')) }), folder.path && folder.path !== folder.name ? el('span', { class: 'adm-muted adm-fcard-path', text: folder.path }) : null, account.reconnect ? el('span', { class: 'adm-pill adm-pill-bad', text: t('admin.drive.stateReconnect') }) : null),
      ),
      el(
        'div',
        { class: 'adm-fcard-actions' },
        el('a', { class: 'ui-iconbtn', href: `https://drive.google.com/drive/folders/${folder.id}`, target: '_blank', rel: 'noopener noreferrer', 'aria-label': t('admin.drive.open'), title: t('admin.drive.open') }, icon('arrow-up-right-from-square', { size: 15 })),
        more,
      ),
      running?.busy ? el('p', { class: 'adm-fcard-state', role: 'status' }, el('span', { class: 'adm-spinner', 'aria-hidden': 'true' }), running.busy) : null,
      running?.error ? el('p', { class: 'adm-fcard-state adm-status-bad', role: 'alert' }, icon('triangle-exclamation', { size: 13 }), running.error) : null,
    );
  }

  function paintList() {
    const shown = matching(items, state.query, state.account);
    fill(list, shown.map(card));
    list.hidden = !shown.length;
    empty.hidden = Boolean(shown.length);
    empty.textContent = t(items.length ? 'admin.drive.noMatch' : 'admin.drive.noFoldersAll');
  }

  let search = null;
  if (items.length > 4 || state.query) {
    const input = el('input', { class: 'ui-input adm-plain', type: 'search', value: state.query, placeholder: t('admin.drive.search'), 'aria-label': t('admin.drive.search'), autocomplete: 'off' });
    input.addEventListener('input', () => {
      state.query = input.value;
      paintList();
    });
    search = el('div', { class: 'adm-search' }, icon('magnifying-glass', { size: 14 }), input);
  }
  let filter = null;
  if (accounts.length > 1) {
    const chip = (id, content) => el('button', { class: 'adm-fchip', type: 'button', 'aria-pressed': String(state.account === id), on: { click: (e) => {
      state.account = id;
      for (const other of e.currentTarget.parentNode.children) other.setAttribute('aria-pressed', String(other === e.currentTarget));
      paintList();
    } } }, content);
    filter = el('div', { class: 'adm-fchips', role: 'group', 'aria-label': t('admin.drive.filterLabel') }, chip('', el('span', { text: t('admin.drive.filterAll') })), accounts.map((a) => chip(a.id, [avatar(a, 20), el('span', { text: accountName(a, t('admin.drive.account')) })])));
  } else state.account = '';

  paintList();
  return [search, filter, list, empty];
}
