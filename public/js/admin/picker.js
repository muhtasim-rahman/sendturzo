/*
 * Purpose: open the Google Picker so the admin can choose a Drive folder, and hand back the folder's id and name.
 * Added: v1.2.0 (list view, starting place, size and the back button in v1.2.1; load check, blocked-resource report and idle keep-alive in
 *   v1.3.0; fitted to the screen's height and width in v1.3.2, with admin.css)
 * Notes: the Picker is Google's own window, so its inside cannot be restyled; this file sets what Google lets a page set (list view, the
 *   folder it opens in, its size, the language) and makes it a layer of the panel's back navigation, so the back button closes it first. With the `drive.file` scope, choosing a folder in it is what lets SendTurzo use that folder
 *   (the Worker then checks it, routes-admin-drive.js). The script `https://apis.google.com/js/api.js` is loaded only here, only after
 *   the PIN, and the CSP rule for /admin{,/**} names the hosts Google lists for it. The short access token, the API key and the
 *   project number come from the Worker (`/admin/drive/picker`); the key is limited to this site by Google.
 *   v1.3.0: in v1.2.1 a Picker that never finished loading (or loaded without its style sheet, because the page's CSP refused it) left the
 *   panel stuck with Google's window drawn as plain text far down the page. Now every failure is a `PickerError` with a short code
 *   (`picker_failed`, `picker_timeout`, `picker_blocked`) plus the names of the resources the CSP refused while it was open, so
 *   folder-chooser.js can show a way out. The Picker's frame is cross-origin, so while it is open this file sends an `st-active` event every 30 seconds:
 *   browsing inside it counts as activity and does not lock the panel. [verify] on a real device: the exact hosts the Picker needs.
 */
import { nav } from '../core/nav.js';

const SRC = 'https://apis.google.com/js/api.js';
const LOAD_LIMIT_MS = 10000;
let loading = null;

/** A failure of the Picker with a short code. `blocked` lists what the page's CSP refused while it was open (names only, at most 5). */
export class PickerError extends Error {
  constructor(code, blocked = []) {
    super(code);
    this.code = code;
    this.blocked = blocked;
  }
}

function loadScript(timeoutMs) {
  if (window.gapi) return Promise.resolve(window.gapi);
  loading ||= new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new PickerError('picker_timeout')), timeoutMs);
    const script = document.createElement('script');
    script.src = SRC;
    script.async = true;
    script.addEventListener('load', () => {
      clearTimeout(timer);
      if (window.gapi) resolve(window.gapi);
      else reject(new PickerError('picker_failed'));
    });
    script.addEventListener('error', () => {
      clearTimeout(timer);
      script.remove(); // a script that failed is not kept: Try again makes a new one
      reject(new PickerError('picker_failed'));
    });
    document.head.append(script);
  });
  return loading.catch((error) => {
    loading = null; // a failed load may be tried again
    throw error;
  });
}

const loadPickerModule = (gapi, timeoutMs) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new PickerError('picker_timeout')), timeoutMs);
    gapi.load('picker', {
      callback: () => {
        clearTimeout(timer);
        resolve();
      },
      onerror: () => {
        clearTimeout(timer);
        reject(new PickerError('picker_failed'));
      },
    });
  });

/** A short, safe name for something the CSP refused: the directive and the host, never a full address. */
export function describeViolation(event) {
  const directive = String(event.effectiveDirective || event.violatedDirective || '').split(' ')[0];
  let target = String(event.blockedURI || '');
  if (target === 'inline' || target === 'eval' || target === '') target = target || 'inline';
  else {
    try {
      target = new URL(target).host || target;
    } catch {
      target = target.slice(0, 40);
    }
  }
  return `${directive} ${target}`.trim();
}

/** Is Google's dialog drawn without its style sheet? (it then sits in the page flow as plain text) */
const looksUnstyled = () => {
  const dialog = document.querySelector('.picker-dialog');
  return Boolean(dialog) && getComputedStyle(dialog).position === 'static';
};

/**
 * @param {{token: string, apiKey: string, appId: string, lang: string, title: string, startIn?: string}} options `startIn` is the folder the Picker
 *   opens in (the owner's default folder when one is set, else the top of My Drive)
 * @returns {Promise<{id: string, name: string} | null>} null when the admin closed the Picker without choosing; rejects with PickerError
 */
export async function pickFolder({ token, apiKey, appId, lang, title, startIn }) {
  const gapi = await loadScript(LOAD_LIMIT_MS);
  await loadPickerModule(gapi, LOAD_LIMIT_MS);
  const { picker } = window.google;
  return new Promise((resolve, reject) => {
    let finished = false;
    let layer = null;
    let built = null;
    const blocked = [];
    const onViolation = (event) => {
      const text = describeViolation(event);
      if (!blocked.includes(text) && blocked.length < 5) blocked.push(text);
    };
    document.addEventListener('securitypolicyviolation', onViolation);
    const keepAlive = setInterval(() => document.dispatchEvent(new Event('st-active')), 30000);
    let loadTimer = null;
    const finish = (value, error = null) => {
      if (finished) return;
      finished = true;
      clearTimeout(loadTimer);
      clearInterval(keepAlive);
      document.removeEventListener('securitypolicyviolation', onViolation);
      try {
        built?.setVisible(false);
        built?.dispose();
      } catch {
        // already closed by Google
      }
      // A window that failed to style itself can leave its pieces in the page: take them away.
      for (const node of document.querySelectorAll('.picker-dialog-bg, .picker-dialog')) node.remove();
      if (layer && nav.isOpen(layer)) nav.dismiss(layer, { force: true });
      if (error) reject(error);
      else resolve(value);
    };
    const view = new picker.DocsView(picker.ViewId.FOLDERS)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(true)
      .setMimeTypes('application/vnd.google-apps.folder')
      .setMode(picker.DocsViewMode.LIST)
      .setParent(startIn || 'root');
    const builder = new picker.PickerBuilder()
      .addView(view)
      .setOAuthToken(token)
      .setDeveloperKey(apiKey)
      .setAppId(appId)
      .setTitle(title)
      .setLocale(lang)
      .setCallback((data) => {
        if (data.action === picker.Action.LOADED) {
          clearTimeout(loadTimer);
          if (looksUnstyled()) finish(null, new PickerError('picker_blocked', blocked));
        } else if (data.action === picker.Action.PICKED && data.docs && data.docs[0]) finish({ id: String(data.docs[0].id), name: String(data.docs[0].name || '') });
        else if (data.action === picker.Action.CANCEL) finish(null);
      });
    // Google accepts 566 to 1051 wide and 350 to 650 high; admin.css keeps the window inside the screen when that is smaller.
    builder.setSize(Math.round(Math.min(900, Math.max(566, window.innerWidth - 48))), Math.round(Math.min(560, Math.max(350, window.innerHeight * 0.78))));
    built = builder.build();
    layer = nav.push({ kind: 'picker', onPop: () => finish(null) });
    // If Google never says it has loaded, do not leave the panel waiting: report it and let the chooser offer another way.
    loadTimer = setTimeout(() => finish(null, new PickerError(blocked.length ? 'picker_blocked' : 'picker_timeout', blocked)), LOAD_LIMIT_MS);
    built.setVisible(true);
  });
}

/**
 * The whole "choose a Drive folder" step for a panel screen: ask the Worker for the short token and keys, open the Picker.
 * @param {object} ctx shell context
 * @param {{callAdmin: Function}} api
 * @param {(token: string) => Promise<object>} getPicker the `drivePicker` call (passed in so this file stays free of the API module)
 * @returns {Promise<{id: string, name: string} | null>}
 */
export async function chooseFromDrive(ctx, api, getPicker, account = '') {
  const info = await api.callAdmin((token) => getPicker(token, account));
  return pickFolder({ token: info.token, apiKey: info.apiKey, appId: info.appId, lang: ctx.lang, title: ctx.t('admin.drive.pickTitle'), startIn: info.startIn });
}
