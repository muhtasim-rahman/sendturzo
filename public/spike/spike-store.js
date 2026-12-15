/*
 * Purpose: the only storage the spike touches: an IndexedDB key-value store for the resume record and the file handle,
 *   and a small session helper that keeps the spike key across a page reload (cleared when the tab closes).
 * Added: v1.0.0
 * Notes: TEMPORARY, removed in v1.1 (the real store.js replaces it). Listed in the gate's storage allow-list.
 */
const DB_NAME = 'sendturzo-spike';
const STORE = 'kv';

function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run(mode, action) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = action(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request ? request.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export const kv = {
  put: (key, value) => run('readwrite', (store) => store.put(value, key)),
  get: (key) => run('readonly', (store) => store.get(key)),
  del: (key) => run('readwrite', (store) => store.delete(key)),
};

export const session = {
  get(key) {
    try { return sessionStorage.getItem(`spike:${key}`) || ''; } catch { return ''; }
  },
  set(key, value) {
    try { sessionStorage.setItem(`spike:${key}`, value); } catch { /* storage may be blocked; the spike still works */ }
  },
};
