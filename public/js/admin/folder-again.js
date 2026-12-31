/*
 * Purpose: a link is being brought back but its folder is gone (account disconnected, folder taken off the list or deleted in Drive):
 *   choose where its files should go now.
 * Added: v1.3.4
 */
import { el, openSheet } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { driveStatus } from '../core/api.js';
import { allFolders } from './drive-folders.js';
import { accountName, folderTitle } from './folder-field.js';

/** @returns {Promise<{folder: string, account: string}|null>} `folder: ''` means the default folder; null when the person closes it. */
export async function chooseAgain(ctx, api, name) {
  const { t } = ctx;
  const status = await api.callAdmin((token) => driveStatus(token));
  const items = allFolders((status.accounts || []).filter((a) => !a.reconnect));
  return new Promise((resolve) => {
    let picked = null;
    const option = (iconName, title, note, value) =>
      el('li', {}, el('button', { class: 'adm-menu-item', type: 'button', on: { click: () => { picked = value; sheet.close(); } } }, el('span', { class: 'adm-menu-icon' }, icon(iconName, { size: 18 })), el('span', { class: 'adm-menu-text' }, el('span', { class: 'adm-menu-label', text: title }), el('span', { class: 'adm-muted', text: note }))));
    const choices = [
      status.folder ? option('folder-open', t('admin.folder.useDefault'), status.folder.name, { folder: '', account: '' }) : null,
      ...items.map(({ account, folder }) => option('folder', folderTitle(folder, t('admin.drive.unnamed')), accountName(account, t('admin.drive.account')), { folder: folder.id, account: account.id })),
    ].filter(Boolean);
    const body = el('div', {}, el('p', { class: 'adm-text', text: t(choices.length ? 'admin.folder.goneText' : 'admin.folder.goneNone', { name }) }), el('ul', { class: 'adm-menu' }, choices));
    const sheet = openSheet({ title: t('admin.folder.goneTitle'), body, closeLabel: t('common.close'), anchor: true, onClose: () => resolve(picked) });
  });
}
