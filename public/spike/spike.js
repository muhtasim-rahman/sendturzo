/*
 * Purpose: wires the spike page: buttons to actions, results to the report, errors to the log.
 * Added: v1.0.0
 * Notes: TEMPORARY, removed in v1.1. The logic lives in the other spike-*.js files; this file only connects them to the page.
 *   The Google token stays in memory. The spike key is kept in sessionStorage through spike-store.js so a reload (S-3) keeps it.
 */
import { loadAppConfig, createApiClient, requestGoogleToken } from './spike-api.js';
import { createReport, redact } from './spike-report.js';
import { kv, session } from './spike-store.js';
import { runUpload, runResume, cleanupFolders } from './spike-drive.js';
import * as device from './spike-device.js';

const $ = (id) => document.getElementById(id);
const report = createReport();
const state = { app: null, api: null, clientId: null, token: '', installEvent: null };
const web = (...args) => window.fetch(...args);

function log(line) {
  const out = $('log');
  out.append(`${new Date().toLocaleTimeString()}  ${redact(line)}\n`);
  out.scrollTop = out.scrollHeight;
}

function showReport() {
  $('report').value = report.toText({ version: state.app ? state.app.version : '?', userAgent: navigator.userAgent });
}

const live = { set: (...args) => { report.set(...args); showReport(); } };
const status = (text) => { $('status-connect').textContent = text; };

async function ensureApi() {
  if (!state.app) {
    state.app = await loadAppConfig();
    $('version').textContent = `v${state.app.version}`;
  }
  if (!state.api) state.api = createApiClient({ baseUrl: state.app.api, getKey: () => $('spike-key').value.trim(), fetchFn: web });
  return state.api;
}

/* ---------- connect ---------- */

async function loadConfig() {
  const res = await (await ensureApi()).get('config');
  if (res.status !== 200 || !res.data) return status('The Worker did not accept the key (answered 404). Check SPIKE_KEY in Cloudflare and the key typed here.');
  state.clientId = res.data.clientId;
  return status(`Config loaded. Google client id set: ${Boolean(res.data.clientId)}. Database URL set: ${res.data.dbConfigured}. Service account set: ${res.data.serviceAccountConfigured}.`);
}

async function signIn() {
  if (!state.clientId) await loadConfig();
  if (!state.clientId) return status('GOOGLE_CLIENT_ID is not set as a Cloudflare variable.');
  state.token = await requestGoogleToken(state.clientId);
  return status('Google token received. It stays in memory for about one hour.');
}

async function needToken() {
  if (!state.token) await signIn();
  if (!state.token) throw new Error('sign in with Google first');
  return state.token;
}

async function optionalToken() {
  if (!state.token) await signIn().catch((error) => log(`Sign-in skipped: ${error.message}`));
  return state.token;
}

/* ---------- S-1 to S-3, S-5 ---------- */

const mainFile = () => $('file-main').files[0];
const capBytes = () => Math.max(1, Number($('cap-mb').value) || 200) * 1048576;

async function upload() {
  const api = await ensureApi();
  const token = await needToken();
  await runUpload({ api, fetchFn: web, kv, token, file: mainFile(), chunkSize: Number($('chunk-size').value), stopAfter: Number($('stop-after').value) || 0, report: live, log });
}

async function resume() {
  const api = await ensureApi();
  const token = await optionalToken();
  await runResume({ api, fetchFn: web, kv, token, file: mainFile(), report: live, log });
}

async function cleanup() {
  await cleanupFolders({ api: await ensureApi(), kv, token: await needToken(), log });
}

async function databaseTest() {
  const api = await ensureApi();
  const runs = [];
  for (let i = 1; i <= 3; i++) {
    const res = await api.post('db');
    runs.push(res.data || { ok: false });
    log(`database call ${i}: ${res.status} ${JSON.stringify(res.data && res.data.wallMs ? res.data.wallMs : res.data)}`);
  }
  const good = runs.every((r) => r.ok && r.authedStatus === 200 && r.anonymousDenied);
  live.set('S-5', good ? 'INFO' : 'FAIL', {
    functional: good,
    authedStatus: runs.at(-1).authedStatus,
    anonymousStatus: runs.at(-1).anonStatus,
    tokenCachedOnLaterCalls: runs.slice(1).every((r) => r.tokenCached),
    wallMsTotal: runs.map((r) => (r.wallMs ? r.wallMs.total : null)),
    cpuFromDashboardMs: $('cpu-note').value.trim() || 'not given yet',
    error: runs.find((r) => !r.ok)?.error || null,
  });
}

/* ---------- S-4 ---------- */

const record = (name, details) => live.set(`S-4:${name}`, 'INFO', details);

async function inspect(inputId, label) {
  const file = $(inputId).files[0];
  if (file) record(`exif-${label}`, await device.inspectImage(file, Number($('exif-original').value) || 0));
}

const ACTIONS = {
  'load-config': loadConfig,
  'sign-in': signIn,
  upload,
  resume,
  cleanup,
  db: databaseTest,
  reload: () => window.location.reload(),
  features: async () => record('features', await device.detectFeatures(window)),
  'fs-pick': async () => record('fs-handle-pick', await device.pickAndStoreHandle(window, kv)),
  'fs-check': async () => record('fs-handle-after-reload', await device.checkStoredHandle(kv)),
  'fs-grant': async () => record('fs-handle-after-reload', await device.checkStoredHandle(kv, { request: true })),
  opfs: async () => record('opfs-copy', await device.opfsCopy(window, mainFile(), capBytes())),
  blob: async () => record('blob-store', await device.blobStore(window, kv, mainFile(), capBytes())),
  wake: async () => record('wake-lock', await device.holdWakeLock(window)),
  pwa: async () => record('pwa', await device.pwaState(window, state.installEvent !== null)),
  install: async () => {
    if (!state.installEvent) return record('install-prompt', { available: false, note: 'no install prompt seen (already installed, or the browser did not offer it)' });
    state.installEvent.prompt();
    const choice = await state.installEvent.userChoice;
    state.installEvent = null;
    return record('install-prompt', { available: true, outcome: choice.outcome });
  },
  push: async () => record('notifications', await device.notificationState(window, { request: true })),
  copy: async () => {
    await navigator.clipboard.writeText($('report').value);
    log('Report copied.');
  },
  clear: () => {
    report.clear();
    showReport();
  },
};

/* ---------- start ---------- */

document.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-action]');
  if (!button || !ACTIONS[button.dataset.action]) return;
  button.disabled = true;
  try {
    await ACTIONS[button.dataset.action]();
  } catch (error) {
    log(`${button.dataset.action} failed: ${error.name}: ${error.message}`);
    report.set(`error:${button.dataset.action}`, 'FAIL', { name: error.name, message: String(error.message).slice(0, 120) });
    showReport();
  } finally {
    button.disabled = false;
  }
});

$('spike-key').addEventListener('input', (event) => session.set('key', event.target.value));
$('file-photo-picker').addEventListener('change', () => inspect('file-photo-picker', 'gallery-picker').catch((e) => log(`exif failed: ${e.message}`)));
$('file-photo-files').addEventListener('change', () => inspect('file-photo-files', 'files-app').catch((e) => log(`exif failed: ${e.message}`)));
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  state.installEvent = event;
  log('The browser offered an install prompt.');
});
window.addEventListener('appinstalled', () => log('App installed.'));

$('spike-key').value = session.get('key');
ensureApi().then(showReport).catch((error) => log(`Could not read app.json: ${error.message}`));
kv.get('resume').then((saved) => { if (saved) log('A saved upload was found. Enter the key, pick the same file and press Resume saved upload.'); }).catch(() => {});
