/*
 * Purpose: the one "choose a Drive folder" step for the whole panel (Drive view, the new-folder sheet, the link form): it tries Google's
 *   Picker and, when that cannot be used, shows a way out instead of a dead end.
 * Added: v1.3.0
 * Notes: in v1.2.1 a Picker that failed left only a toast, or nothing at all. Now a failure opens a sheet that says what happened in
 *   plain words and offers: try again, pick from the folders SendTurzo already uses (the Worker lists the ones the app made or was given,
 *   `drive.file` allows nothing more), or close. Names of resources the page's CSP refused are shown as a small technical line, so a
 *   blocked host can be read straight from the screen. The sheet and the list are layers of the back navigation (core/ui.js openSheet), so
 *   the back button always works. Resolves with `{id, name}`, or null when the admin closed everything; a 401 from the Worker is passed on
 *   so the panel can lock.
 */
import { el, openSheet, skeleton, announce } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, driveFolders, drivePicker } from '../core/api.js';
import { PickerError, chooseFromDrive } from './picker.js';

const WORKER_MESSAGES = { picker_not_configured: 'admin.drive.pickerOff', drive_reconnect: 'admin.drive.reconnectNeeded', drive_unavailable: 'admin.drive.unavailable', drive_not_connected: 'admin.drive.notConnected', folder_unavailable: 'admin.drive.folderUnavailable' };

/** The words for a failure: a Picker problem, a Worker answer, or anything else. */
export function failureKey(error) {
  if (error instanceof PickerError) return error.code === 'picker_blocked' ? 'admin.chooser.blocked' : error.code === 'picker_timeout' ? 'admin.chooser.timeout' : 'admin.chooser.failed';
  if (error instanceof ApiError && WORKER_MESSAGES[error.code]) return WORKER_MESSAGES[error.code];
  if (error instanceof ApiError && error.code === 'network') return 'admin.chooser.network';
  return 'admin.chooser.failed';
}

/** The folders the app can use, as a list to tap. Resolves with the folder tapped, or null when closed. */
function openFolderList(ctx, api, account) {
  const { t } = ctx;
  return new Promise((resolve) => {
    let done = false;
    let sheet = null;
    const body = el('div', { class: 'adm-chooser' });
    const settle = (value) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    const render = (...nodes) => body.replaceChildren(...nodes.filter(Boolean));
    async function load() {
      render(skeleton(4));
      try {
        const res = await api.callAdmin((token) => driveFolders(token, account));
        if (!res.folders.length) {
          render(el('p', { class: 'adm-person-name', text: t('admin.chooser.listEmptyTitle') }), el('p', { class: 'adm-muted', text: t('admin.chooser.listEmptyText') }));
          return;
        }
        render(
          el('p', { class: 'ui-hint', text: t('admin.chooser.listHint') }),
          el('ul', { class: 'adm-menu' }, res.folders.map((folder) => el('li', {}, el('button', { class: 'adm-menu-item', type: 'button', on: { click: () => { settle({ id: folder.id, name: folder.name }); sheet.close(); } } }, el('span', { class: 'adm-menu-icon' }, icon('folder', { size: 18 })), el('span', { class: 'adm-menu-text' }, el('span', { class: 'adm-menu-label', text: folder.name || t('admin.drive.unnamed') })))))),
        );
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          sheet.close();
          return;
        }
        render(el('p', { class: 'adm-status adm-status-bad', role: 'alert', text: t(failureKey(error)) }), el('div', { class: 'ui-actions' }, el('button', { class: 'ui-btn', type: 'button', on: { click: load } }, icon('rotate', { size: 16 }), t('error.retry'))));
      }
    }
    sheet = openSheet({ title: t('admin.chooser.listTitle'), body, closeLabel: t('common.close'), onClose: () => settle(null) });
    load();
  });
}

/**
 * Try the Google Picker; on a failure show the way-out sheet and keep going until the admin has a folder or closes it.
 * @param {object} ctx shell context
 * @param {{callAdmin: Function}} api
 * @param {string} [account] the Drive account to choose in (v1.3.2); the default one when empty
 * @returns {Promise<{id: string, name: string} | null>}
 */
export async function chooseFolder(ctx, api, account = '') {
  for (;;) {
    let failure;
    try {
      return await chooseFromDrive(ctx, api, drivePicker, account);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) throw error;
      failure = error;
    }
    const next = await openFailureSheet(ctx, api, failure, account);
    if (next.kind === 'picked') return next.folder;
    if (next.kind === 'close') return null;
    // kind === 'retry': loop and open the Picker again
  }
}

/** The way-out sheet. Resolves `{kind: 'retry'|'picked'|'close', folder?}`. */
function openFailureSheet(ctx, api, error, account) {
  const { t } = ctx;
  return new Promise((resolve) => {
    let answer = null;
    let sheet = null;
    const choose = (value) => {
      answer = value;
      sheet.close();
    };
    const blocked = error instanceof PickerError ? error.blocked : [];
    const body = el(
      'div',
      { class: 'adm-chooser' },
      el('p', { class: 'adm-text', role: 'alert', text: t(failureKey(error)) }),
      blocked.length ? el('p', { class: 'adm-tech', text: `${t('admin.chooser.blockedList')} ${blocked.join(', ')}` }) : null,
      el(
        'div',
        { class: 'ui-actions adm-sheet-actions' },
        el('button', { class: 'ui-btn ui-btn-primary', type: 'button', on: { click: () => choose({ kind: 'retry' }) } }, icon('rotate', { size: 16 }), t('admin.chooser.retry')),
        el('button', { class: 'ui-btn', type: 'button', on: { click: async () => {
          const folder = await openFolderList(ctx, api, account);
          if (folder) choose({ kind: 'picked', folder });
        } } }, icon('folder-open', { size: 16 }), t('admin.chooser.useList')),
      ),
      el('p', { class: 'ui-hint', text: t('admin.chooser.newFolderHint') }),
    );
    sheet = openSheet({ title: t('admin.chooser.title'), body, closeLabel: t('common.close'), onClose: () => resolve(answer || { kind: 'close' }) });
    announce(t(failureKey(error)));
  });
}
