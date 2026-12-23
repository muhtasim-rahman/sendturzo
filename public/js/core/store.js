/*
 * Purpose: the only door to browser storage (rule R3). Small preferences live in localStorage, per-tab session data
 *   (door ticket, sign-in proof, session token) in sessionStorage. Falls back to memory when storage is blocked.
 * Added: v1.1.0 (`createIdb` for IndexedDB in v1.3.0)
 * Notes: every key gets the prefix `st.`, values are JSON and at most 8 KB. Nothing here is a secret store: session
 *   tokens are short-lived and die with the tab. IndexedDB is here too (v1.3.0, `createIdb`: an unfinished send with its file handles is too big and too structured for the small stores). theme-boot.js is the
 *   one other file that reads localStorage, to set the theme before the first paint.
 */
const PREFIX = 'st.';
const MAX_VALUE_CHARS = 8192;

function pick(kind) {
  try {
    const area = kind === 'session' ? window.sessionStorage : window.localStorage;
    area.setItem(`${PREFIX}probe`, '1');
    area.removeItem(`${PREFIX}probe`);
    return area;
  } catch {
    return null; // blocked (private mode, policy) or not a browser: memory only
  }
}

/** @param {'local'|'session'} kind @param {Storage|null} [areaOverride] a fake storage for tests (null forces memory) */
export function createStore(kind, areaOverride) {
  const memory = new Map();
  let area = areaOverride;
  const backing = () => {
    if (area === undefined) area = pick(kind);
    return area;
  };
  return {
    get(key, fallback = null) {
      let raw = backing() ? safe(() => backing().getItem(PREFIX + key)) : null;
      if (raw === null || raw === undefined) raw = memory.get(key); // also covers a write that storage refused
      if (raw === null || raw === undefined) return fallback;
      try {
        return JSON.parse(raw);
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      const raw = JSON.stringify(value);
      if (raw === undefined || raw.length > MAX_VALUE_CHARS) return false;
      if (backing() && safe(() => (backing().setItem(PREFIX + key, raw), true))) return true;
      memory.set(key, raw);
      return true;
    },
    remove(key) {
      memory.delete(key);
      if (backing()) safe(() => backing().removeItem(PREFIX + key));
    },
    /** Remove every key this store wrote. */
    clear() {
      memory.clear();
      const a = backing();
      if (!a) return;
      safe(() => {
        const keys = [];
        for (let i = 0; i < a.length; i++) if (a.key(i).startsWith(PREFIX)) keys.push(a.key(i));
        keys.forEach((k) => a.removeItem(k));
      });
    },
  };
}

function safe(fn) {
  try {
    return fn();
  } catch {
    return null;
  }
}

export const prefs = createStore('local');
export const session = createStore('session');

/**
 * v1.3.0: a tiny IndexedDB table (one object store, records found by one key). Every call resolves, never throws: when IndexedDB is not there
 * (private browsing, policy, a blocked upgrade) `get` gives null and `put` / `remove` give null, so callers simply cannot remember anything.
 * @param {string} dbName @param {string} storeName @param {string} keyPath the property of a record that is its key
 */
export function createIdb(dbName, storeName, keyPath) {
  const open = () =>
    new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') return resolve(null);
      let req;
      try {
        req = indexedDB.open(dbName, 1);
      } catch {
        return resolve(null);
      }
      req.onupgradeneeded = () => req.result.createObjectStore(storeName, { keyPath });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    });
  async function run(mode, fn) {
    const db = await open();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, mode);
        const request = fn(tx.objectStore(storeName));
        tx.oncomplete = () => {
          db.close();
          resolve(request && 'result' in request ? (request.result ?? true) : true);
        };
        tx.onerror = () => {
          db.close();
          resolve(null);
        };
        tx.onabort = tx.onerror;
      } catch {
        db.close();
        resolve(null); // for example a record that cannot be cloned
      }
    });
  }
  return {
    put: (record) => run('readwrite', (store) => store.put(record)),
    get: async (key) => {
      const found = await run('readonly', (store) => store.get(key));
      return found && found !== true ? found : null;
    },
    remove: (key) => run('readwrite', (store) => store.delete(key)),
    all: async () => {
      const found = await run('readonly', (store) => store.getAll());
      return Array.isArray(found) ? found : [];
    },
  };
}
