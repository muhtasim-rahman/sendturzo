/*
 * Purpose: "where files go" in the link form: one list to choose from (the default folder, or a saved folder of any connected account),
 *   and two buttons to add a folder.
 * Added: v1.3.2
 * Notes: the folder lists come from the Drive status (routes-admin-drive.js). A folder picked in Google's window is put on that account's
 *   list, so it can be chosen again next time. A link on "Default folder" follows the default; a link with its own folder keeps its account.
 */
import { el, fill, toast } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, driveFolder, driveStatus } from '../core/api.js';
import { chooseFolder } from './folder-chooser.js';
import { openFolderSheet } from './folder-sheet.js';

export const folderTitle = (folder, fallback) => (folder.label ? `${folder.label} (${folder.name || fallback})` : folder.name || fallback);
const keyOf = (value) => (value ? `${value.account || ''}|${value.id}` : '');

/**
 * @param {{value: {id: string, name: string, account?: string}|null, onChange: (value: object|null) => void}} options
 * @returns {HTMLElement}
 */
export function folderField(ctx, api, { value, onChange }) {
  const { t } = ctx;
  let current = value;
  let accounts = [];
  const select = el('select', { id: 'lf-folder', class: 'ui-input adm-plain', 'aria-label': t('admin.links.groupFolder') });

  function paint() {
    const main = accounts.find((a) => a.isDefault);
    const mainFolder = main?.folders.find((f) => f.isDefault);
    const options = [el('option', { value: '', text: mainFolder ? t('admin.links.folderDefaultNamed', { name: folderTitle(mainFolder, t('admin.drive.unnamed')) }) : t('admin.links.folderDefault') })];
    let found = !current;
    const groups = accounts
      .filter((a) => a.folders.length)
      .map((a) =>
        el(
          'optgroup',
          { label: a.email || t('admin.drive.account') },
          a.folders.map((f) => {
            const key = keyOf({ account: a.id, id: f.id });
            const same = current && current.id === f.id && (current.account || main?.id) === a.id;
            found ||= Boolean(same);
            return el('option', { value: key, selected: same ? true : null, text: folderTitle(f, t('admin.drive.unnamed')) });
          }),
        ),
      );
    if (!found) options.push(el('option', { value: keyOf(current), selected: true, text: current.name || t('admin.drive.unnamed') }));
    fill(select, options, groups);
  }

  select.addEventListener('change', () => {
    const [account, id] = select.value.split('|');
    if (!select.value) current = null;
    else current = { id, account, name: select.selectedOptions[0].textContent };
    onChange(current);
  });

  async function load() {
    try {
      const status = await api.callAdmin((token) => driveStatus(token));
      accounts = status.accounts || [];
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      accounts = []; // the current choice stays selectable
    }
    paint();
  }

  /** The account of the chosen folder, else the default one. */
  const account = () => current?.account || accounts.find((a) => a.isDefault)?.id || '';
  async function use(folder, owner) {
    current = { id: folder.id, name: folder.name, account: owner };
    onChange(current);
    await load();
  }

  async function pick() {
    try {
      const owner = account();
      const picked = await chooseFolder(ctx, api, owner);
      if (!picked) return;
      await api.callAdmin((token) => driveFolder(token, { id: picked.id, ...(owner ? { account: owner } : {}), makeDefault: false }));
      await use(picked, owner);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) toast(t('admin.drive.folderUnavailable'), { ms: 5000 });
    }
  }
  const create = () => {
    const owner = account();
    openFolderSheet(ctx, api, { account: owner, makeDefault: false, onCreated: (folder) => use(folder, owner) });
  };

  paint();
  load();
  return el(
    'div',
    { class: 'adm-folderfield' },
    select,
    el('div', { class: 'ui-actions' }, el('button', { class: 'ui-btn ui-btn-compact', type: 'button', on: { click: pick } }, icon('folder-open', { size: 14 }), t('admin.links.folderPick')), el('button', { class: 'ui-btn ui-btn-compact', type: 'button', on: { click: create } }, icon('folder-plus', { size: 14 }), t('admin.drive.newFolder'))),
  );
}
