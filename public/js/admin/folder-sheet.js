/*
 * Purpose: the "New folder" sheet: the name the owner wants and the place it goes (the top of My Drive, or any folder picked in the
 *   Google Picker), the full path it will have, and whether it becomes the default. It replaces the v1.2.0 button that made a folder
 *   called SendTurzo at the top of Drive every time. v1.4.0: without a chosen place it asks before using the top of My Drive; the
 *   default is a box the owner ticks; the path shows as far as the app may read it ("…" stands for folders it was never given).
 * Added: v1.2.1 (the place is chosen with the folder chooser, which has a way out when the Picker fails, in v1.3.0)
 * Notes: used by the Drive view (the new folder joins that account's list, and becomes the default when asked) and by the link form (the
 *   new folder becomes that link's own folder, the default is left alone). The Worker creates the folder, reuses one of the same name in the same place, and checks
 *   the place with Drive; the name rule here (`folderNameProblem`) is the same as the Worker's so the person hears it before sending.
 *   Typed work is "unsaved": closing the sheet with a name typed asks first (the panel's back navigation, core/nav.js).
 */
import { el, openSheet, confirmSheet, toast, announce } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, driveNewFolder, drivePath } from '../core/api.js';
import { chooseFolder } from './folder-chooser.js';

export const FOLDER_NAME = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} _.,()&-]{0,59}$/u;
const ERRORS = { folder_unavailable: 'admin.drive.folderUnavailable', picker_not_configured: 'admin.drive.pickerOff', drive_reconnect: 'admin.drive.reconnectNeeded', drive_unavailable: 'admin.drive.unavailable', drive_not_connected: 'admin.drive.notConnected', bad_request: 'admin.folder.badName' };

/** @returns {'empty'|'long'|'chars'|null} why a folder name cannot be used, or null when it can */
export function folderNameProblem(value) {
  const name = String(value ?? '');
  if (name.trim() === '') return 'empty';
  if ([...name.trim()].length > 60) return 'long';
  if (!FOLDER_NAME.test(name.trim()) || /^\.+$/.test(name.trim())) return 'chars';
  return null;
}

/**
 * @param {object} ctx shell context
 * @param {{callAdmin: Function}} api
 * @param {{account?: string, onCreated: (folder: {id: string, name: string}, info: {reused: boolean}) => void}} options
 */
export function openFolderSheet(ctx, api, { account = '', onCreated }) {
  const { t } = ctx;
  let parent = null; // {id, name, path?} picked in the Picker, or null for the top of My Drive
  let busy = false;
  let done = false;
  const name = el('input', { id: 'nf-name', class: 'ui-input adm-plain', type: 'text', autocomplete: 'off', maxlength: '60', placeholder: t('admin.folder.namePlaceholder'), 'data-autofocus': true });
  const nameNote = el('p', { class: 'ui-hint', role: 'status' });
  const where = el('div', { class: 'adm-where' });
  const path = el('span', { class: 'adm-path' });
  const asDefault = el('input', { id: 'nf-default', class: 'adm-switch', type: 'checkbox', role: 'switch' });
  const status = el('p', { class: 'adm-status', role: 'status', 'aria-live': 'polite' });
  const create = el('button', { class: 'ui-btn ui-btn-primary', type: 'button', on: { click: () => submit() } }, icon('folder-plus', { size: 16 }), t('admin.folder.create'));

  function paintName() {
    const problem = name.value ? folderNameProblem(name.value) : null;
    nameNote.textContent = problem === 'long' ? t('admin.folder.tooLong') : problem === 'chars' ? t('admin.folder.badName') : t('admin.folder.nameHint');
    nameNote.classList.toggle('adm-status-bad', Boolean(problem));
    paintPath();
  }
  /** v1.4.0: the whole way to the new folder, updated while the name is typed. */
  function paintPath() {
    const above = parent ? parent.path || `… / ${parent.name || t('admin.drive.unnamed')}` : t('admin.folder.root');
    path.textContent = `${above} / ${name.value.trim() || t('admin.folder.pathName')}`;
  }
  function paintWhere() {
    where.replaceChildren(
      el('p', { class: 'adm-person-name adm-where-path' }, icon(parent ? 'folder' : 'cloud', { size: 16 }), path),
      el('div', { class: 'ui-actions' },
        el('button', { class: 'ui-btn', type: 'button', on: { click: pick } }, icon('folder-open', { size: 16 }), t('admin.folder.choosePlace')),
        parent ? el('button', { class: 'ui-btn ui-btn-quiet', type: 'button', on: { click: () => { parent = null; paintWhere(); } } }, t('admin.folder.useTop')) : null,
      ),
    );
    paintPath();
  }
  /** The names above the picked folder, asked for once per choice; without an answer "… / name" stays. */
  async function readPath(chosen) {
    try {
      const res = await api.callAdmin((token) => drivePath(token, { id: chosen.id, ...(account ? { account } : {}) }));
      if (res.path && parent === chosen) {
        chosen.path = res.path;
        paintPath();
      }
    } catch {
      // only the preview: creating the folder does not need it
    }
  }

  async function pick() {
    try {
      const picked = await chooseFolder(ctx, api, account);
      if (picked) {
        parent = picked;
        paintWhere();
        readPath(picked);
      }
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) say(error instanceof ApiError && ERRORS[error.code] ? ERRORS[error.code] : 'admin.drive.pickerFailed');
    }
  }
  const say = (key) => {
    status.textContent = t(key);
    status.classList.add('adm-status-bad');
    announce(t(key));
  };

  async function submit() {
    if (busy) return;
    const trimmed = name.value.trim();
    const problem = folderNameProblem(trimmed);
    if (problem) {
      say(problem === 'empty' ? 'admin.folder.nameNeeded' : problem === 'long' ? 'admin.folder.tooLong' : 'admin.folder.badName');
      name.focus();
      return;
    }
    if (!parent) {
      busy = true; // a second tap while the question is open does nothing
      const yes = await confirmSheet({ title: t('admin.folder.rootTitle'), text: t('admin.folder.rootText', { name: trimmed }), confirmLabel: t('admin.folder.rootConfirm'), cancelLabel: t('common.cancel'), closeLabel: t('common.close') });
      busy = false;
      if (!yes) return;
    }
    busy = true;
    create.disabled = true;
    status.classList.remove('adm-status-bad');
    status.textContent = t('admin.folder.creating');
    try {
      const body = { name: trimmed, makeDefault: asDefault.checked };
      if (account) body.account = account;
      if (parent) body.parentId = parent.id;
      const res = await api.callAdmin((token) => driveNewFolder(token, body));
      done = true;
      sheet.close();
      toast(t(res.reused ? 'admin.folder.reused' : 'admin.folder.created', { name: res.folder.name }), { ms: 4000 });
      onCreated(res.folder, { reused: Boolean(res.reused) });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      say(error instanceof ApiError && ERRORS[error.code] ? ERRORS[error.code] : 'hub.errors.generic');
    } finally {
      busy = false;
      create.disabled = false;
    }
  }

  name.addEventListener('input', paintName);
  name.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      submit();
    }
  });
  paintName();
  paintWhere();
  const body = el(
    'div',
    { class: 'adm-foldersheet' },
    el('div', { class: 'ui-field' }, el('label', { class: 'ui-label', for: 'nf-name', text: t('admin.folder.name') }), name, nameNote),
    el('div', { class: 'ui-field' }, el('p', { class: 'ui-label', text: t('admin.folder.where') }), where),
    el('label', { class: 'adm-switch-row', for: 'nf-default' }, el('span', { class: 'adm-switch-text' }, el('span', { class: 'adm-switch-label', text: t('admin.folder.setDefault') }), el('span', { class: 'ui-hint', text: t('admin.folder.setDefaultHint') })), asDefault),
    status,
    el('div', { class: 'ui-actions adm-sheet-actions' }, create),
  );
  const sheet = openSheet({ title: t('admin.folder.title'), body, closeLabel: t('common.close'), dirty: () => !done && name.value.trim() !== '' });
  return sheet;
}
