/*
 * Purpose: the "Drive" page of the panel: first every saved folder (drive-folders.js), then the connected Google accounts; which folder is
 *   the default; adding, naming and listing folders; adding and removing accounts.
 * Added: v1.2.0 (new folder with a chosen name and place in v1.2.1; the folder chooser with its way-out in v1.3.0; several accounts and a
 *   folder list per account in v1.3.2; two sections, names and photos, and visible progress in v1.3.3)
 * Notes: SendTurzo asks Google for one narrow permission only (`drive.file`: files it creates or that are chosen here), and says so on the
 *   screen. Nothing here deletes anything in Drive: removing a folder or an account only changes SendTurzo's lists. Connecting leaves the
 *   site and comes back to /admin#drive=ok (admin/app.js shows the result). Every action shows that it is running and why it failed.
 *   Every call goes through `api.callAdmin`. An account a link depends on cannot be removed, and the screen says why.
 */
import { el, fill, skeleton, errorView, confirmSheet, openSheet, announce, toast } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, driveConnect, driveDisconnect, driveFolder, driveFolderLabel, driveFolderRemove, driveFolderUndefault, driveStatus } from '../core/api.js';
import { formatBytes } from '../core/format.js';
import { chooseFolder } from './folder-chooser.js';
import { openFolderSheet } from './folder-sheet.js';
import { avatar } from './avatar.js';
import { accountName } from './folder-field.js';
import { folderList, rowKey } from './drive-folders.js';

const MESSAGES = {
  folder_in_use: 'admin.drive.folderInUseError', folder_unavailable: 'admin.drive.folderUnavailable', picker_not_configured: 'admin.drive.pickerOff', drive_reconnect: 'admin.drive.reconnectNeeded', drive_unavailable: 'admin.drive.unavailable', drive_not_connected: 'admin.drive.notConnected', account_in_use: 'admin.drive.inUseError', account_is_default: 'admin.drive.isDefaultError', too_many_folders: 'admin.drive.tooManyFolders', network: 'admin.drive.network', rate_limited: 'admin.drive.tooFast' };

/** @param {object} ctx @param {HTMLElement} host @param {{callAdmin: Function}} api */
export function mountDrive(ctx, host, api) {
  const { t } = ctx;
  let status = null;
  let busy = false;
  const rows = new Map(); // what is running or failed, per folder or account
  const view = { query: '', account: '' };

  const say = (text, bad = false) => {
    announce(text);
    toast(text, { ms: bad ? 7000 : 3000 });
  };
  /** The reason in words; an unexpected one also carries the server's code, so it can be reported. */
  const reason = (error) => {
    const code = error instanceof ApiError ? error.code : '';
    return MESSAGES[code] ? t(MESSAGES[code]) : t('admin.drive.failed', { code: code || 'error' });
  };

  async function load() {
    if (!status) fill(host, skeleton(5));
    try {
      status = await api.callAdmin((token) => driveStatus(token));
      paint();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      fill(host, errorView({ error, title: t('error.title'), text: t('admin.drive.loadFailed'), actionLabel: t('error.retry'), onAction: load }));
    }
  }

  /** Run one action: the row says it is working, then the new state is shown, or the reason it failed. */
  async function act(key, working, fn, done = '') {
    if (busy) return say(t('admin.drive.busy'), true);
    busy = true;
    rows.set(key, { busy: t(working) });
    paint();
    try {
      const went = await fn();
      rows.delete(key);
      if (went === false) return paint();
      await load();
      if (done) say(t(done));
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return undefined;
      const text = reason(error);
      rows.set(key, { error: text });
      paint();
      say(text, true);
    } finally {
      busy = false;
    }
    return undefined;
  }

  const connect = () => act('connect', 'admin.drive.opening', async () => {
    location.assign((await api.callAdmin((token) => driveConnect(token))).url);
    return false;
  });
  const removeAccount = async (a) => {
    const yes = await confirmSheet({ title: t('admin.drive.removeAccountTitle'), text: t('admin.drive.removeAccountText', { email: a.name || a.email, count: a.folders.length }), confirmLabel: t('admin.drive.removeAccount'), cancelLabel: t('common.cancel'), closeLabel: t('common.close'), danger: true });
    if (!yes) return;
    await act(a.id, 'admin.drive.removingAccount', () => api.callAdmin((token) => driveDisconnect(token, a.id)), 'admin.drive.disconnected');
  };
  const useDefault = (a) => act(a.id, 'admin.drive.adding', () => api.callAdmin((token) => driveFolder(token, { useDefault: true, account: a.id, makeDefault: true })), 'admin.drive.folderSaved');

  /** Ask which account, unless only one can be used. */
  function withAccount(run) {
    const usable = status.accounts.filter((a) => !a.reconnect);
    if (usable.length === 1) return run(usable[0]);
    if (!usable.length) return say(t('admin.drive.reconnectNeeded'), true);
    const sheet = openSheet({
      title: t('admin.drive.whichAccount'),
      closeLabel: t('common.close'),
      anchor: true,
      body: el('ul', { class: 'adm-menu' }, usable.map((a) => el('li', {}, el('button', { class: 'adm-menu-item', type: 'button', on: { click: () => { sheet.close(); run(a); } } }, avatar(a, 32), el('span', { class: 'adm-menu-text' }, el('span', { class: 'adm-menu-label', text: accountName(a, t('admin.drive.account')) }), el('span', { class: 'adm-muted', text: a.email })))))),
    });
    return undefined;
  }
  const pick = () => withAccount((a) => act(a.id, 'admin.drive.adding', async () => {
    const picked = await chooseFolder(ctx, api, a.id);
    if (!picked) return false;
    await api.callAdmin((token) => driveFolder(token, { id: picked.id, account: a.id }));
    return true;
  }, 'admin.drive.folderAdded'));
  const create = () => withAccount((a) => openFolderSheet(ctx, api, { account: a.id, onCreated: () => load() }));

  const actions = {
    makeDefault: (a, f) => act(rowKey(a, f), 'admin.drive.makingDefault', () => api.callAdmin((token) => driveFolder(token, { id: f.id, account: a.id, makeDefault: true })), 'admin.drive.defaultSet'),
    /** v1.4.0: a default folder is optional. */
    async unsetDefault(a, f) {
      const yes = await confirmSheet({ title: t('admin.drive.unsetTitle'), text: t('admin.drive.unsetText'), confirmLabel: t('admin.drive.unsetDefault'), cancelLabel: t('common.cancel'), closeLabel: t('common.close') });
      if (yes) await act(rowKey(a, f), 'admin.drive.saving', () => api.callAdmin((token) => driveFolderUndefault(token)), 'admin.drive.unsetDone');
    },
    async remove(a, f) {
      const yes = await confirmSheet({ title: t('admin.drive.removeFolderTitle'), text: t('admin.drive.removeFolderText'), confirmLabel: t('admin.drive.removeFolder'), cancelLabel: t('common.cancel'), closeLabel: t('common.close') });
      if (yes) await act(rowKey(a, f), 'admin.drive.removing', () => api.callAdmin((token) => driveFolderRemove(token, { account: a.id, id: f.id })), 'admin.drive.folderRemoved');
    },
    async copyId(f) {
      try {
        await navigator.clipboard.writeText(f.id);
        say(t('admin.drive.idCopied'));
      } catch {
        say(t('admin.links.copyFailed'), true);
      }
    },
    rename(a, f) {
      const input = el('input', { class: 'ui-input adm-plain', type: 'text', maxlength: '40', value: f.label, placeholder: f.name, 'aria-label': t('admin.drive.labelTitle'), 'data-autofocus': true });
      const save = () => {
        sheet.close();
        act(rowKey(a, f), 'admin.drive.saving', () => api.callAdmin((token) => driveFolderLabel(token, { account: a.id, id: f.id, label: input.value })), 'admin.drive.folderSaved');
      };
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') save();
      });
      const sheet = openSheet({ title: t('admin.drive.labelTitle'), closeLabel: t('common.close'), anchor: true, body: el('div', { class: 'adm-foldersheet' }, input, el('p', { class: 'ui-hint', text: t('admin.drive.labelHint') }), el('div', { class: 'ui-actions adm-sheet-actions' }, el('button', { class: 'ui-btn ui-btn-primary', type: 'button', on: { click: save } }, icon('check', { size: 16 }), t('admin.drive.labelSave')))) });
    },
  };

  const button = (label, iconName, onClick, kind = 'compact') => el('button', { class: `ui-btn ui-btn-${kind}`, type: 'button', on: { click: onClick } }, icon(iconName, { size: 14 }), label);
  const state = (key) => {
    const running = rows.get(key);
    if (running?.busy) return el('p', { class: 'adm-fcard-state', role: 'status' }, el('span', { class: 'adm-spinner', 'aria-hidden': 'true' }), running.busy);
    return running?.error ? el('p', { class: 'adm-fcard-state adm-status-bad', role: 'alert' }, icon('triangle-exclamation', { size: 13 }), running.error) : null;
  };

  function accountCard(a) {
    const why = a.inUse ? t('admin.drive.inUse', { count: a.inUse }) : a.isDefault && status.folder && status.accounts.length > 1 ? t('admin.drive.isDefaultError') : '';
    const q = a.quota;
    const used = !q ? '' : q.limit ? t('admin.drive.quota', { used: formatBytes(q.usage), total: formatBytes(q.limit) }) : t('admin.drive.quotaUnlimited', { used: formatBytes(q.usage) });
    return el(
      'section',
      { class: 'adm-block adm-account' },
      el(
        'div',
        { class: 'adm-account-head' },
        avatar(a, 44),
        el('div', { class: 'adm-account-who' }, el('p', { class: 'adm-person-name', text: accountName(a, t('admin.drive.account')) }), a.name && a.email ? el('p', { class: 'adm-muted', text: a.email }) : null),
        el('span', { class: a.reconnect ? 'adm-pill adm-pill-bad' : 'adm-pill adm-pill-ok', text: t(a.reconnect ? 'admin.drive.stateReconnect' : 'admin.drive.stateOn') }),
      ),
      a.reconnect ? el('div', {}, el('p', { class: 'adm-notice adm-notice-bad', role: 'alert', text: t('admin.drive.reconnectNeeded') }), button(t('admin.drive.reconnect'), 'rotate', connect)) : null,
      a.unavailable ? el('p', { class: 'adm-notice adm-notice-bad', role: 'status', text: t('admin.drive.unavailable') }) : null,
      used ? el('div', { class: 'adm-quota' }, q.limit ? el('progress', { class: 'adm-meter', max: String(q.limit), value: String(Math.min(q.usage, q.limit)), 'aria-label': used }) : null, el('p', { class: 'adm-muted', text: used }), q.limit && q.usage / q.limit >= 0.9 ? el('p', { class: 'adm-notice', role: 'status', text: t('admin.drive.almostFull') }) : null) : null,
      state(a.id),
      el('div', { class: 'adm-account-foot' }, el('p', { class: 'ui-hint', text: why || t('admin.drive.folderCount', { count: a.folders.length }) }), el('button', { class: 'ui-btn ui-btn-quiet ui-btn-compact', type: 'button', disabled: why ? true : null, on: { click: () => removeAccount(a) } }, icon('link-slash', { size: 14 }), t('admin.drive.removeAccount'))),
    );
  }

  const card = (...children) => el('div', { class: 'adm-card-flat' }, ...children);
  const head = (title, count, ...extra) => el('div', { class: 'adm-dhead' }, el('h2', { class: 'adm-dtitle' }, title, el('span', { class: 'adm-tab-count', text: String(count) })), el('div', { class: 'adm-dactions' }, ...extra));

  function paint() {
    if (!status) return;
    if (!status.configured) {
      fill(host, card(el('p', { class: 'adm-text', text: t('admin.drive.notConfigured') }), el('ul', { class: 'adm-names' }, (status.missing || []).map((name) => el('li', {}, el('code', { text: name })))), el('p', { class: 'adm-muted', text: t('admin.drive.notConfiguredHow') })));
      return;
    }
    if (!status.connected) {
      fill(host, card(el('p', { class: 'adm-text', text: t('admin.drive.intro') }), el('p', { class: 'adm-muted', text: t('admin.drive.scopeNote') }), el('div', { class: 'ui-actions' }, button(t('admin.drive.connect'), 'cloud', connect, 'primary')), state('connect')));
      return;
    }
    const total = status.accounts.reduce((sum, a) => sum + a.folders.length, 0);
    // v1.4.0: having no default folder is fine; only an empty list is pointed out.
    const usable = status.accounts.find((a) => !a.reconnect);
    const needs = !total && usable;
    fill(
      host,
      el(
        'section',
        { class: 'adm-dsec' },
        head(t('admin.drive.foldersTitle'), total, button(t('admin.drive.newFolderShort'), 'folder-plus', create), status.picker ? button(t('admin.drive.addFromDrive'), 'folder-open', pick) : null),
        needs ? el('div', { class: 'adm-notice' }, el('p', { class: 'adm-notice-text', text: t('admin.drive.folderNeeded') }), status.defaultFolder ? button(t('admin.drive.useDefault'), 'folder', () => useDefault(needs)) : null) : el('p', { class: 'ui-hint', text: t(status.folder ? 'admin.drive.defaultNote' : 'admin.drive.noDefaultNote') }),
        folderList(ctx, { accounts: status.accounts, rows, state: view, actions }),
      ),
      el(
        'section',
        { class: 'adm-dsec' },
        head(t('admin.drive.accountsTitle'), status.accounts.length),
        el('div', { class: 'adm-accounts' }, status.accounts.map(accountCard)),
        el('div', { class: 'ui-actions' }, button(t('admin.drive.addAccount'), 'plus', connect)),
        state('connect'),
        el('p', { class: 'ui-hint adm-scope', text: t('admin.drive.scopeNote') }),
      ),
    );
  }

  load();
}
