/*
 * Purpose: open the Google Picker so the admin can choose a Drive folder, and hand back the folder's id and name.
 * Added: v1.2.0 (list view, starting place, size and the back button in v1.2.1)
 * Notes: the Picker is Google's own window, so its inside cannot be restyled; this file sets what Google lets a page set (list view, the
 *   folder it opens in, its size, the language) and makes it a layer of the panel's back navigation, so the back button closes it first. With the `drive.file` scope, choosing a folder in it is what lets SendTurzo use that folder
 *   (the Worker then checks it, routes-admin-drive.js). The script `https://apis.google.com/js/api.js` is loaded only here, only after
 *   the PIN, and the CSP rule for /admin/** names exactly the hosts Google lists for it. The short access token, the API key and the
 *   project number come from the Worker (`/admin/drive/picker`); the key is limited to this site by Google. Loading has a time limit
 *   so the panel can offer the fallback (a new folder) instead of waiting forever. [verify] on a real device: the exact hosts Google's
 *   Picker needs in the CSP can only be confirmed live.
 */
import { nav } from '../core/nav.js';

const SRC = 'https://apis.google.com/js/api.js';
let loading = null;

function loadScript(timeoutMs) {
  if (window.gapi) return Promise.resolve(window.gapi);
  loading ||= new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('picker_timeout')), timeoutMs);
    const script = document.createElement('script');
    script.src = SRC;
    script.async = true;
    script.addEventListener('load', () => {
      clearTimeout(timer);
      if (window.gapi) resolve(window.gapi);
      else reject(new Error('picker_missing'));
    });
    script.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('picker_failed'));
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
    const timer = setTimeout(() => reject(new Error('picker_timeout')), timeoutMs);
    gapi.load('picker', {
      callback: () => {
        clearTimeout(timer);
        resolve();
      },
      onerror: () => {
        clearTimeout(timer);
        reject(new Error('picker_failed'));
      },
    });
  });

/**
 * @param {{token: string, apiKey: string, appId: string, lang: string, title: string, startIn?: string}} options `startIn` is the folder the Picker
 *   opens in (the owner's default folder when one is set, else the top of My Drive)
 * @returns {Promise<{id: string, name: string} | null>} null when the admin closed the Picker without choosing
 */
export async function pickFolder({ token, apiKey, appId, lang, title, startIn }) {
  const gapi = await loadScript(12000);
  await loadPickerModule(gapi, 12000);
  const { picker } = window.google;
  return new Promise((resolve) => {
    let finished = false;
    let layer = null;
    let built = null;
    const finish = (value) => {
      if (finished) return;
      finished = true;
      resolve(value);
      try {
        built?.setVisible(false);
        built?.dispose();
      } catch {
        // already closed by Google
      }
      if (layer && nav.isOpen(layer)) nav.dismiss(layer, { force: true });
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
        if (data.action === picker.Action.PICKED && data.docs && data.docs[0]) finish({ id: String(data.docs[0].id), name: String(data.docs[0].name || '') });
        else if (data.action === picker.Action.CANCEL) finish(null);
      });
    // Google accepts 566 to 1051 wide and 350 to 650 high; on a phone it fits itself, so only a roomy screen gets a size.
    if (window.innerWidth >= 640 && window.innerHeight >= 420) builder.setSize(Math.min(1051, window.innerWidth - 32), Math.min(650, window.innerHeight - 48));
    built = builder.build();
    layer = nav.push({ kind: 'picker', onPop: () => finish(null) });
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
export async function chooseFromDrive(ctx, api, getPicker) {
  const info = await api.callAdmin((token) => getPicker(token));
  return pickFolder({ token: info.token, apiKey: info.apiKey, appId: info.appId, lang: ctx.lang, title: ctx.t('admin.drive.pickTitle'), startIn: info.startIn });
}
