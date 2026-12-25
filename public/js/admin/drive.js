/*
 * Purpose: the "Drive" view of the panel: the connected Google accounts, each with its storage and its list of folders; which folder is
 *   the default; adding, naming, opening and removing folders; adding and removing accounts.
 * Added: v1.2.0 (new folder with a chosen name and place in v1.2.1; the folder chooser with its way-out in v1.3.0; several accounts and a
 *   folder list per account in v1.3.2)
 * Notes: SendTurzo asks Google for one narrow permission only (`drive.file`: files it creates or that are chosen here), and says so on the
 *   screen; a folder's path is shown only as far as that permission can read. Connecting leaves the site and comes back to /admin/#drive=ok
 *   (admin/app.js shows the result). When variables are missing in the Worker the screen names them (names only). Every call goes through
 *   `api.callAdmin`. An account a link depends on cannot be removed, and the screen says why.
 */
import { el, fill, skeleton, errorView, confirmSheet, openSheet, announce, toast } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, driveConnect, driveDisconnect, driveFolder, driveFolderLabel, driveFolderRemove, driveStatus } from '../core/api.js';
import { formatBytes } from '../core/format.js';
import { chooseFolder } from './folder-chooser.js';
import { openFolderSheet } from './folder-sheet.js';

const MESSAGES = { folder_unavailable: 'admin.drive.folderUnavailable', picker_not_configured: 'admin.drive.pickerOff', drive_reconnect: 'admin.drive.reconnectNeeded', drive_unavailable: 'admin.drive.unavailable', drive_not_connected: 'admin.drive.notConnected', account_in_use: 'admin.drive.inUseError', account_is_default: 'admin.drive.isDefaultError', folder_is_default: 'admin.drive.folderIsDefault', too_many_folders: 'admin.drive.tooManyFolders' };

/** @param {object} ctx @param {HTMLElement} host @param {{callAdmin: Function}} api */
export function mountDrive(ctx, host, api) {
  const { t } = ctx;
  let status = null;
  let busy = false;

  const say = (key, bad = false) => {
    announce(t(key));
    toast(t(key), { ms: bad ? 6000 : 3000 });
  };

  async function load() {
    if (!status) fill(host, skeleton(5));
    try {
      status = await api.callAdmin((token) => driveStatus(token));
      paint();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      fill(host, errorView({ title: t('error.title'), text: t('admin.drive.loadFailed'), actionLabel: t('error.retry'), onAction: load }));
    }
  }

  /** Run one action with the screen held, then show the new state. */
  async function act(fn, done = '') {
    if (busy) return;
    busy = true;
    host.classList.add('is-busy');
    try {
      if ((await fn()) === false) return;
      if (done) say(done);
      await load();
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) say((error instanceof ApiError && MESSAGES[error.code]) || 'hub.errors.generic', true);
    } finally {
      busy = false;
      host.classList.remove('is-busy');
    }
  }

  const connect = () => act(async () => {
    location.assign((await api.callAdmin((token) => driveConnect(token))).url);
    return false;
  });
  const removeAccount = (a) => act(async () => {
    const yes = await confirmSheet({ title: t('admin.drive.removeAccountTitle'), text: t('admin.drive.removeAccountText', { email: a.email }), confirmLabel: t('admin.drive.removeAccount'), cancelLabel: t('common.cancel'), closeLabel: t('common.close'), danger: true });
    if (!yes) return false;
    await api.callAdmin((token) => driveDisconnect(token, a.id));
    status = null;
    return true;
  }, 'admin.drive.disconnected');
  const useDefault = (a) => act(() => api.callAdmin((token) => driveFolder(token, { useDefault: true, account: a.id })), 'admin.drive.folderSaved');
  const pick = (a) => act(async () => {
    const picked = await chooseFolder(ctx, api, a.id);
    if (!picked) return false;
    await api.callAdmin((token) => driveFolder(token, { id: picked.id, account: a.id }));
    return true;
  }, 'admin.drive.folderAdded');
  const create = (a) => openFolderSheet(ctx, api, { account: a.id, makeDefault: !status.folder, onCreated: () => load() });
  const makeDefault = (a, f) => act(() => api.callAdmin((token) => driveFolder(token, { id: f.id, account: a.id, makeDefault: true })), 'admin.drive.defaultSet');
  const removeFolder = (a, f) => act(async () => {
    const yes = await confirmSheet({ title: t('admin.drive.removeFolderTitle'), text: t('admin.drive.removeFolderText'), confirmLabel: t('admin.drive.removeFolder'), cancelLabel: t('common.cancel'), closeLabel: t('common.close'), danger: true });
    if (!yes) return false;
    await api.callAdmin((token) => driveFolderRemove(token, { account: a.id, id: f.id }));
    return true;
  }, 'admin.drive.folderRemoved');

  function rename(a, f) {
    const input = el('input', { class: 'ui-input adm-plain', type: 'text', maxlength: '40', value: f.label, placeholder: f.name, 'aria-label': t('admin.drive.labelTitle'), 'data-autofocus': true });
    const save = () => {
      sheet.close();
      act(() => api.callAdmin((token) => driveFolderLabel(token, { account: a.id, id: f.id, label: input.value })), 'admin.drive.folderSaved');
    };
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') save();
    });
    const sheet = openSheet({ title: t('admin.drive.labelTitle'), closeLabel: t('common.close'), body: el('div', { class: 'adm-foldersheet' }, input, el('p', { class: 'ui-hint', text: t('admin.drive.labelHint') }), el('div', { class: 'ui-actions adm-sheet-actions' }, el('button', { class: 'ui-btn ui-btn-primary', type: 'button', on: { click: save } }, icon('check', { size: 16 }), t('admin.drive.labelSave')))) });
  }

  const button = (label, iconName, onClick, kind = 'compact') => el('button', { class: `ui-btn ui-btn-${kind}`, type: 'button', on: { click: onClick } }, icon(iconName, { size: 14 }), label);
  const iconButton = (label, iconName, onClick) => el('button', { class: 'ui-iconbtn', type: 'button', 'aria-label': label, title: label, on: { click: onClick } }, icon(iconName, { size: 16 }));

  function folderRow(a, f) {
    const name = f.label || f.name || t('admin.drive.unnamed');
    const copy = el('button', { class: 'adm-folderid', type: 'button', title: t('admin.drive.copyId'), on: { click: async () => {
      try {
        await navigator.clipboard.writeText(f.id);
        say('admin.drive.idCopied');
      } catch {
        say('admin.links.copyFailed', true);
      }
    } } }, el('span', { text: f.id }), icon('copy', { size: 12 }));
    return el(
      'li',
      { class: `adm-folderrow${f.isDefault ? ' is-default' : ''}` },
      el('span', { class: 'adm-row-icon' }, icon(f.isDefault ? 'folder-open' : 'folder', { size: 18 })),
      el(
        'div',
        { class: 'adm-row-main' },
        el('p', { class: 'adm-person-name' }, name, f.isDefault ? el('span', { class: 'adm-pill adm-pill-ok', text: t('admin.drive.default') }) : null),
        f.label && f.name ? el('p', { class: 'adm-muted', text: f.name }) : null,
        f.path && f.path !== f.name ? el('p', { class: 'adm-muted adm-path', text: f.path }) : null,
        copy,
      ),
      el(
        'div',
        { class: 'adm-folderactions' },
        el('a', { class: 'ui-iconbtn', href: `https://drive.google.com/drive/folders/${f.id}`, target: '_blank', rel: 'noopener noreferrer', 'aria-label': t('admin.drive.open'), title: t('admin.drive.open') }, icon('arrow-up-right-from-square', { size: 15 })),
        f.isDefault ? null : iconButton(t('admin.drive.makeDefault'), 'circle-check', () => makeDefault(a, f)),
        iconButton(t('admin.drive.labelTitle'), 'pen', () => rename(a, f)),
        f.isDefault ? null : iconButton(t('admin.drive.removeFolder'), 'trash-can', () => removeFolder(a, f)),
      ),
    );
  }

  function quota(a) {
    const q = a.quota;
    if (!q) return null;
    const text = q.limit ? t('admin.drive.quota', { used: formatBytes(q.usage), total: formatBytes(q.limit) }) : t('admin.drive.quotaUnlimited', { used: formatBytes(q.usage) });
    return el('div', { class: 'adm-quota' }, q.limit ? el('progress', { class: 'adm-meter', max: String(q.limit), value: String(Math.min(q.usage, q.limit)), 'aria-label': text }) : null, el('p', { class: 'adm-muted', text }), q.limit && q.usage / q.limit >= 0.9 ? el('p', { class: 'adm-notice', role: 'status', text: t('admin.drive.almostFull') }) : null);
  }

  function accountCard(a) {
    const why = a.inUse ? t('admin.drive.inUse', { count: a.inUse }) : a.isDefault && status.accounts.length > 1 ? t('admin.drive.isDefaultError') : '';
    return el(
      'section',
      { class: 'adm-block adm-account' },
      el('div', { class: 'adm-account-head' }, el('span', { class: 'adm-avatar' }, icon('cloud', { size: 20 })), el('div', { class: 'adm-row-main' }, el('p', { class: 'adm-person-name', text: a.email || t('admin.drive.account') }), el('p', {}, el('span', { class: a.reconnect ? 'adm-pill adm-pill-bad' : 'adm-pill adm-pill-ok', text: t(a.reconnect ? 'admin.drive.stateReconnect' : 'admin.drive.stateOn') })))),
      a.reconnect ? el('div', {}, el('p', { class: 'adm-notice adm-notice-bad', role: 'alert', text: t('admin.drive.reconnectNeeded') }), button(t('admin.drive.reconnect'), 'rotate', connect)) : null,
      a.unavailable ? el('p', { class: 'adm-notice adm-notice-bad', role: 'status', text: t('admin.drive.unavailable') }) : null,
      quota(a),
      a.folders.length ? el('ul', { class: 'adm-folders' }, a.folders.map((f) => folderRow(a, f))) : el('p', { class: 'adm-muted', text: t(status.folder ? 'admin.drive.noFolders' : 'admin.drive.folderNeeded') }),
      a.reconnect
        ? null
        : el('div', { class: 'ui-actions' }, status.picker ? button(t('admin.links.folderPick'), 'folder-open', () => pick(a)) : null, button(t('admin.drive.newFolder'), 'folder-plus', () => create(a)), !status.folder && status.defaultFolder ? button(t('admin.drive.useDefault'), 'folder', () => useDefault(a)) : null),
      el('div', { class: 'adm-account-foot' }, why ? el('p', { class: 'ui-hint', text: why }) : null, el('button', { class: 'ui-btn ui-btn-quiet ui-btn-compact', type: 'button', disabled: why ? true : null, on: { click: () => removeAccount(a) } }, icon('link-slash', { size: 14 }), t('admin.drive.removeAccount'))),
    );
  }

  const section = (heading, ...body) => el('section', { class: 'adm-section' }, el('h2', { class: 'adm-h2', text: heading }), ...body);
  const card = (...children) => el('div', { class: 'adm-card-flat' }, ...children);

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
      el('p', { class: 'adm-muted adm-intro', text: t('admin.drive.defaultNote') }),
      status.accounts.map(accountCard),
      el('div', { class: 'ui-actions' }, button(t('admin.drive.addAccount'), 'plus', connect)),
      el('p', { class: 'ui-hint', text: t('admin.drive.scopeNote') }),
    );
  }

  load();
}
