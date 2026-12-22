/*
 * Purpose: the "Drive" view of the panel: connect or reconnect the owner's Google Drive, see the storage left, choose the main folder
 *   (with the Google Picker or, when it will not open, the panel's own list, the default folder, or a new folder with a name and a place the owner picks), and disconnect.
 * Added: v1.2.0 (new folder with a chosen name and place, and the safe child helpers, in v1.2.1; the folder chooser with its way-out in v1.3.0)
 * Notes: SendTurzo asks Google for one narrow permission only (`drive.file`: files it creates or that are chosen here), and says so on the
 *   screen. Connecting leaves the site and comes back to /admin/#drive=ok (admin/app.js shows the result). When variables are missing in the
 *   Worker the screen names them (names only). Every call goes through `api.callAdmin`.
 */
import { el, fill, skeleton, errorView, confirmSheet, announce, toast } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, driveConnect, driveDisconnect, driveFolder, driveStatus } from '../core/api.js';
import { formatBytes } from '../core/format.js';
import { chooseFolder } from './folder-chooser.js';
import { openFolderSheet } from './folder-sheet.js';

const FOLDER_MESSAGES = { folder_unavailable: 'admin.drive.folderUnavailable', picker_not_configured: 'admin.drive.pickerOff', drive_reconnect: 'admin.drive.reconnectNeeded', drive_unavailable: 'admin.drive.unavailable', drive_not_connected: 'admin.drive.notConnected' };

/** @param {object} ctx @param {HTMLElement} host @param {{callAdmin: Function}} api */
export function mountDrive(ctx, host, api) {
  const { t } = ctx;
  let status = null;
  let busy = false;

  const say = (key, bad = false) => {
    announce(t(key));
    toast(t(key), { ms: bad ? 6000 : 3500 });
  };
  const messageKey = (error) => (error instanceof ApiError && FOLDER_MESSAGES[error.code]) || 'hub.errors.generic';

  async function load() {
    fill(host, skeleton(4));
    try {
      status = await api.callAdmin((token) => driveStatus(token));
      paint();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      fill(host, errorView({ title: t('error.title'), text: t('admin.drive.loadFailed'), actionLabel: t('error.retry'), onAction: load }));
    }
  }

  /** Run one action with the buttons held, then show the new state. */
  async function act(fn, failFallback) {
    if (busy) return;
    busy = true;
    host.classList.add('is-busy');
    try {
      await fn();
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) say(failFallback && !(error instanceof ApiError) ? failFallback : messageKey(error), true);
    } finally {
      busy = false;
      host.classList.remove('is-busy');
    }
  }

  const connect = () => act(async () => {
    const res = await api.callAdmin((token) => driveConnect(token));
    location.assign(res.url);
  });

  const disconnect = () => act(async () => {
    const yes = await confirmSheet({ title: t('admin.drive.disconnectTitle'), text: t('admin.drive.disconnectText'), confirmLabel: t('admin.drive.disconnect'), cancelLabel: t('common.cancel'), closeLabel: t('common.close'), danger: true });
    if (!yes) return;
    await api.callAdmin((token) => driveDisconnect(token));
    say('admin.drive.disconnected');
    await load();
  });

  const useDefault = () => act(async () => {
    await api.callAdmin((token) => driveFolder(token, { useDefault: true }));
    say('admin.drive.folderSaved');
    await load();
  });

  const choose = () => act(async () => {
    const picked = await chooseFolder(ctx, api);
    if (!picked) return;
    await api.callAdmin((token) => driveFolder(token, { id: picked.id }));
    say('admin.drive.folderSaved');
    await load();
  }, 'admin.drive.pickerFailed');

  /** The sheet asks for the name and the place; the folder it makes becomes the main folder. */
  const makeFolder = () => {
    openFolderSheet(ctx, api, { makeMain: true, onCreated: () => load() });
  };

  const card = (...children) => el('div', { class: 'adm-card-flat' }, ...children);
  const button = (label, iconName, onClick, kind = '') => el('button', { class: `ui-btn${kind ? ` ui-btn-${kind}` : ''}`, type: 'button', on: { click: onClick } }, icon(iconName, { size: 16 }), label);
  const section = (heading, ...body) => el('section', { class: 'adm-section' }, el('h2', { class: 'adm-h2', text: heading }), ...body);

  function quotaCard() {
    const q = status.quota;
    if (!q) return null;
    const text = q.limit ? t('admin.drive.quota', { used: formatBytes(q.usage), total: formatBytes(q.limit) }) : t('admin.drive.quotaUnlimited', { used: formatBytes(q.usage) });
    return section(
      t('admin.drive.storage'),
      card(
        q.limit ? el('progress', { class: 'adm-meter', max: String(q.limit), value: String(Math.min(q.usage, q.limit)), 'aria-label': text }) : null,
        el('p', { class: 'adm-muted', text }),
        q.limit && q.usage / q.limit >= 0.9 ? el('p', { class: 'adm-notice', role: 'status', text: t('admin.drive.almostFull') }) : null,
      ),
    );
  }

  function folderCard() {
    if (status.folder) {
      return section(
        t('admin.drive.folder'),
        card(
          el('div', { class: 'adm-person' }, el('p', { class: 'adm-person-name' }, icon('folder', { size: 16 }), ' ', status.folder.name || t('admin.drive.unnamed')), el('p', { class: 'adm-muted', text: t('admin.drive.folderNote') })),
          el('div', { class: 'ui-actions' }, status.picker ? button(t('admin.drive.change'), 'folder-open', choose) : null, button(t('admin.drive.newFolder'), 'plus', makeFolder)),
        ),
      );
    }
    return section(
      t('admin.drive.folder'),
      card(
        el('p', { class: 'adm-text', text: t('admin.drive.folderNeeded') }),
        el('div', { class: 'ui-actions' }, status.picker ? button(t('admin.drive.choose'), 'folder-open', choose, 'primary') : null, status.defaultFolder ? button(t('admin.drive.useDefault'), 'folder', useDefault) : null, button(t('admin.drive.newFolder'), 'plus', makeFolder)),
        status.picker ? null : el('p', { class: 'adm-muted', text: t('admin.drive.pickerOff') }),
      ),
    );
  }

  function paint() {
    if (!status.configured) {
      fill(host, section(t('admin.drive.title'), card(el('p', { class: 'adm-text', text: t('admin.drive.notConfigured') }), el('ul', { class: 'adm-names' }, (status.missing || []).map((name) => el('li', {}, el('code', { text: name })))), el('p', { class: 'adm-muted', text: t('admin.drive.notConfiguredHow') }))));
      return;
    }
    if (!status.connected) {
      fill(host, section(t('admin.drive.title'), card(el('p', { class: 'adm-text', text: t('admin.drive.intro') }), el('p', { class: 'adm-muted', text: t('admin.drive.scopeNote') }), el('div', { class: 'ui-actions' }, button(t('admin.drive.connect'), 'cloud', connect, 'primary')))));
      return;
    }
    fill(
      host,
      status.reconnect ? el('p', { class: 'adm-notice adm-notice-bad', role: 'alert', text: t('admin.drive.reconnectNeeded') }) : null,
      status.unavailable ? el('p', { class: 'adm-notice adm-notice-bad', role: 'status', text: t('admin.drive.unavailable') }) : null,
      section(
        t('admin.drive.title'),
        card(
          el('div', { class: 'adm-person' }, el('p', { class: 'adm-person-name' }, t('admin.drive.account'), el('span', { class: status.reconnect ? 'adm-pill adm-pill-bad' : 'adm-pill adm-pill-ok', text: status.reconnect ? t('admin.drive.stateReconnect') : t('admin.drive.stateOn') })), status.email ? el('p', { class: 'adm-muted', text: status.email }) : null),
          el('div', { class: 'ui-actions' }, status.reconnect ? button(t('admin.drive.reconnect'), 'rotate', connect, 'primary') : null, button(t('admin.drive.disconnect'), 'link-slash', disconnect)),
        ),
      ),
      status.reconnect ? null : quotaCard(),
      status.reconnect ? null : folderCard(),
    );
  }

  load();
}
