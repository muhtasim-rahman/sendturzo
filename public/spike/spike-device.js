/*
 * Purpose: spike S-4, phone behaviour: feature detection, File System Access handles that survive a reload, copying a file
 *   into the origin-private file system, storing a Blob in the browser database, Wake Lock, PWA install state, push and
 *   notification support, and whether the picked image still carries EXIF and GPS.
 * Added: v1.0.0
 * Notes: TEMPORARY, removed in v1.1. Every function takes `win` (the window) so it can be read in one place; they return flat
 *   objects that go straight into the report. No file names or contents are returned, only sizes and yes/no facts.
 */
import { scanImage } from './spike-exif.js';

const MB = 1048576;

export async function detectFeatures(win) {
  const nav = win.navigator;
  const media = (query) => { try { return win.matchMedia(query).matches; } catch { return false; } };
  const estimate = nav.storage && nav.storage.estimate ? await nav.storage.estimate().catch(() => null) : null;
  return {
    showOpenFilePicker: typeof win.showOpenFilePicker === 'function',
    opfs: Boolean(nav.storage && nav.storage.getDirectory),
    opfsWritable: typeof win.FileSystemFileHandle !== 'undefined' && 'createWritable' in win.FileSystemFileHandle.prototype,
    wakeLock: 'wakeLock' in nav,
    serviceWorker: 'serviceWorker' in nav,
    pushManager: 'PushManager' in win,
    notification: 'Notification' in win,
    vibrate: typeof nav.vibrate === 'function',
    webCrypto: Boolean(win.crypto && win.crypto.subtle),
    standalone: media('(display-mode: standalone)'),
    storageQuotaMB: estimate && estimate.quota ? Math.round(estimate.quota / MB) : null,
    storageUsageMB: estimate && estimate.usage ? Math.round(estimate.usage / MB) : null,
    persisted: nav.storage && nav.storage.persisted ? await nav.storage.persisted().catch(() => null) : null,
    connection: nav.connection ? { type: nav.connection.effectiveType || null, downlinkMbps: nav.connection.downlink || null } : null,
    platform: nav.userAgentData ? nav.userAgentData.platform : nav.platform,
    memoryGB: nav.deviceMemory || null,
  };
}

/** Pick a file with the File System Access picker and keep its handle in the browser database. */
export async function pickAndStoreHandle(win, kv) {
  if (typeof win.showOpenFilePicker !== 'function') return { supported: false };
  const [handle] = await win.showOpenFilePicker({ multiple: false });
  await kv.put('fs-handle', handle);
  const file = await handle.getFile();
  return { supported: true, stored: true, size: file.size, next: 'reload the page, then press Check stored handle' };
}

/** After a reload: is the stored handle still there, does it still have permission, can it be read? */
export async function checkStoredHandle(kv, { request = false } = {}) {
  const handle = await kv.get('fs-handle');
  if (!handle) return { found: false };
  const before = await handle.queryPermission({ mode: 'read' });
  let after = before;
  if (request && before !== 'granted') after = await handle.requestPermission({ mode: 'read' });
  let size = null;
  if (after === 'granted') size = (await handle.getFile()).size;
  return { found: true, permissionBefore: before, permissionAfter: after, readable: size !== null, size };
}

/** Copy (up to capBytes of) a file into the origin-private file system and read the size back. */
export async function opfsCopy(win, file, capBytes) {
  const nav = win.navigator;
  if (!nav.storage || !nav.storage.getDirectory) return { supported: false };
  const part = file.size > capBytes ? file.slice(0, capBytes) : file;
  const before = nav.storage.estimate ? (await nav.storage.estimate()).usage : null;
  const root = await nav.storage.getDirectory();
  const handle = await root.getFileHandle('spike-copy.bin', { create: true });
  if (typeof handle.createWritable !== 'function') return { supported: true, writable: false, note: 'createWritable is missing here (needs a worker with a sync handle)' };
  const started = win.performance.now();
  const writable = await handle.createWritable();
  await part.stream().pipeTo(writable);
  const ms = win.performance.now() - started;
  const stored = (await handle.getFile()).size;
  const after = nav.storage.estimate ? (await nav.storage.estimate()).usage : null;
  await root.removeEntry('spike-copy.bin');
  return { supported: true, writable: true, copiedBytes: part.size, storedBytes: stored, sizeMatches: stored === part.size, ms: Math.round(ms), mbPerSecond: Number(((part.size / MB) / (ms / 1000)).toFixed(1)), usageGrewMB: before !== null && after !== null ? Math.round((after - before) / MB) : null, fileWasLargerThanCap: file.size > capBytes };
}

/** Store (up to capBytes of) a file as a Blob in the browser database and read it back. */
export async function blobStore(win, kv, file, capBytes) {
  const part = file.size > capBytes ? file.slice(0, capBytes) : file;
  const started = win.performance.now();
  await kv.put('blob-test', part);
  const putMs = win.performance.now() - started;
  const back = await kv.get('blob-test');
  const getMs = win.performance.now() - started - putMs;
  const head = back ? new Uint8Array(await back.slice(0, 16).arrayBuffer()) : null;
  await kv.del('blob-test');
  return { storedBytes: part.size, readBackBytes: back ? back.size : null, sizeMatches: Boolean(back) && back.size === part.size, headReadable: Boolean(head && head.length), putMs: Math.round(putMs), getMs: Math.round(getMs), fileWasLargerThanCap: file.size > capBytes };
}

export async function holdWakeLock(win, holdMs = 5000) {
  if (!('wakeLock' in win.navigator)) return { supported: false };
  const lock = await win.navigator.wakeLock.request('screen');
  let releasedEvent = false;
  lock.addEventListener('release', () => { releasedEvent = true; });
  await new Promise((resolve) => win.setTimeout(resolve, holdMs));
  const typeWhileHeld = lock.type;
  await lock.release();
  return { supported: true, acquired: true, type: typeWhileHeld, releasedEventFired: releasedEvent || lock.released === true };
}

/** Ask the active service worker which version it runs. Resolves null after 3 seconds. */
export function serviceWorkerVersion(win) {
  return win.navigator.serviceWorker.ready.then((registration) => new Promise((resolve) => {
    const timer = win.setTimeout(() => resolve(null), 3000);
    const onMessage = (event) => {
      if (event.data && event.data.version) {
        win.clearTimeout(timer);
        win.navigator.serviceWorker.removeEventListener('message', onMessage);
        resolve(event.data.version);
      }
    };
    win.navigator.serviceWorker.addEventListener('message', onMessage);
    registration.active.postMessage('version');
  }));
}

export async function pwaState(win, installPromptSeen) {
  const nav = win.navigator;
  if (!('serviceWorker' in nav)) return { serviceWorker: false };
  await nav.serviceWorker.register('/sw.js');
  const swVersion = await serviceWorkerVersion(win);
  const registration = await nav.serviceWorker.getRegistration();
  return {
    serviceWorker: true,
    registered: Boolean(registration),
    swVersion,
    controllingThisPage: Boolean(nav.serviceWorker.controller),
    manifestLinked: Boolean(win.document.querySelector('link[rel="manifest"]')),
    standalone: win.matchMedia('(display-mode: standalone)').matches,
    installPromptSeen,
  };
}

export async function notificationState(win, { request = false } = {}) {
  if (!('Notification' in win)) return { notification: false, pushManager: 'PushManager' in win };
  const before = win.Notification.permission;
  const after = request && before === 'default' ? await win.Notification.requestPermission() : before;
  return { notification: true, pushManager: 'PushManager' in win, permissionBefore: before, permissionAfter: after, note: 'push subscription itself is tested in v1.4 (needs the FCM key)' };
}

/** Read the first 256 KB of a picked image and report what metadata survived the picker. */
export async function inspectImage(file, originalSizeBytes) {
  const head = new Uint8Array(await file.slice(0, 262144).arrayBuffer());
  const scan = scanImage(head);
  return {
    ...scan,
    sizeBytes: file.size,
    mime: file.type || 'none',
    lastModifiedLooksFresh: Math.abs(Date.now() - file.lastModified) < 120000,
    sizeEqualsOriginal: originalSizeBytes ? file.size === originalSizeBytes : 'original size not given',
  };
}
