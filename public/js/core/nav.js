/*
 * Purpose: app-like "back" for the admin panel. Every screen on top of the home screen and every popup is a layer with its own browser
 *   history entry, so the back button closes the top popup first, then the screen under it, and never closes the site by accident.
 *   Back on the home screen shows a hint and only a second press within a short time leaves. A layer with unsaved work asks first.
 * Added: v1.2.1 (pages with their own address in v1.3.3)
 * Notes: the history holds a base entry (depth 0), the home entry (depth 1) and one entry per layer (depth 2 and up). Each entry's
 *   state is `{nav: depth, ep: epoch}`, so a popstate says exactly where the browser went. Browser moves made by this module itself
 *   are announced beforehand (`suppress`) and are not mistaken for the person pressing back. Physical history changes run one at a
 *   time in a queue, so a popup opened right after a screen closed cannot land on the wrong entry. The environment (history, window,
 *   clock) is injected so the whole thing is tested with a fake history (nav.test.mjs). Limits: a browser may skip entries that
 *   were pushed without a tap (Chrome Android), and no web page can stop a switch to another browser tab. Layers belong to the admin
 *   panel only; sender pages never start it.
 */
export const EXIT_WINDOW_MS = 2500;
const TRAVERSE_TIMEOUT_MS = 600;

/**
 * @param {{history: History, win: {addEventListener: Function, removeEventListener: Function}, now?: () => number,
 *   setTimeout?: Function, clearTimeout?: Function}} env
 */
export function createNav(env) {
  const { history, win } = env;
  const now = env.now || (() => Date.now());
  const later = env.setTimeout || ((fn, ms) => setTimeout(fn, ms));
  const unlater = env.clearTimeout || ((id) => clearTimeout(id));

  let active = false;
  let epoch = '';
  let current = 0;
  let armedAt = 0;
  let homeUrl; // v1.3.3: the address of the home screen
  let hooks = { onExitHint: () => {}, confirmLeave: async () => true };
  /** @type {Array<{depth: number, onPop: () => void, dirty?: () => boolean, kind?: string, url?: string}>} */
  let layers = [];

  /* ---------- the physical history, one change at a time ---------- */
  const ops = [];
  let running = false;
  let waiting = 0; // traversals started by this module whose popstate has not arrived yet
  let release = null;

  async function run() {
    running = true;
    while (ops.length) {
      const op = ops.shift();
      if (op.type === 'push') history.pushState(op.state, '', op.url);
      else if (op.type === 'replace') history.replaceState(op.state, '', op.url);
      else await traverse(op.delta);
    }
    running = false;
  }
  const enqueue = (op) => {
    ops.push(op);
    if (!running) run();
  };
  function traverse(delta) {
    return new Promise((resolve) => {
      waiting += 1;
      const timer = later(() => {
        // The browser did nothing (no such entry): do not keep swallowing real back presses.
        waiting = Math.max(0, waiting - 1);
        release = null;
        resolve();
      }, TRAVERSE_TIMEOUT_MS);
      release = () => {
        unlater(timer);
        release = null;
        resolve();
      };
      history.go(delta);
    });
  }

  /* ---------- helpers ---------- */
  /** The address the screen on top belongs to: the highest layer that has one, else home. */
  const topUrl = () => [...layers].reverse().find((l) => l.url)?.url ?? homeUrl;
  const closeLayers = (list) => {
    for (let i = list.length - 1; i >= 0; i--) {
      layers = layers.filter((l) => l !== list[i]);
      current -= 1;
      try {
        list[i].onPop();
      } catch {
        // a popup that fails to close must not trap the person on this page
      }
    }
  };
  /** v1.4.0: the answer of the top-most unsaved layer: `true`, or the words its question should use. */
  const dirtyAmong = (list) => [...list].reverse().reduce((found, l) => found || (typeof l.dirty === 'function' && l.dirty()), false);

  /* ---------- the browser's own back and forward ---------- */
  function onPopState(event) {
    if (!active) return;
    if (waiting > 0) {
      waiting -= 1;
      if (release) release();
      return;
    }
    const state = event.state;
    if (!state || state.ep !== epoch || !Number.isInteger(state.nav)) return; // an entry that is not ours: leave it alone
    const target = state.nav;
    if (target === current) return;
    if (target > current) {
      // Forward into a layer that is already closed: go back to where the screen is.
      enqueue({ type: 'go', delta: current - target });
      return;
    }
    if (target >= 1) {
      backTo(target);
      return;
    }
    leaveHome();
  }

  async function backTo(target) {
    const removing = layers.filter((l) => l.depth > target);
    const unsaved = dirtyAmong(removing);
    if (unsaved) {
      // Put the entry back first (nothing has changed on screen), then ask.
      enqueue({ type: 'push', state: { nav: current, ep: epoch }, url: topUrl() });
      const ok = await hooks.confirmLeave(unsaved);
      if (!ok) return;
      const still = layers.filter((l) => l.depth > target);
      closeLayers(still);
      enqueue({ type: 'go', delta: -1 });
      return;
    }
    closeLayers(removing);
  }

  function leaveHome() {
    const t = now();
    if (armedAt && t - armedAt <= EXIT_WINDOW_MS && !hasUnsaved()) {
      armedAt = 0;
      // Second press: let the browser go on. If it cannot (nothing before this page), come back to the home entry.
      history.back();
      later(() => {
        if (active && current === 1) enqueue({ type: 'go', delta: 1 });
      }, TRAVERSE_TIMEOUT_MS);
      return;
    }
    armedAt = t;
    enqueue({ type: 'go', delta: 1 });
    hooks.onExitHint();
  }

  const hasUnsaved = () => layers.some((l) => typeof l.dirty === 'function' && l.dirty());

  function onBeforeUnload(event) {
    if (!hasUnsaved()) return undefined;
    event.preventDefault();
    event.returnValue = '';
    return '';
  }

  /* ---------- public ---------- */
  return {
    /** Start for the panel: this entry becomes the base, a new entry becomes the home screen. */
    init(options = {}) {
      if (active) this.destroy();
      hooks = { onExitHint: options.onExitHint || hooks.onExitHint, confirmLeave: options.confirmLeave || hooks.confirmLeave };
      epoch = Math.random().toString(36).slice(2, 10);
      layers = [];
      current = 1;
      armedAt = 0;
      waiting = 0;
      active = true;
      homeUrl = options.homeUrl;
      history.replaceState({ nav: 0, ep: epoch }, '', homeUrl);
      history.pushState({ nav: 1, ep: epoch }, '', homeUrl);
      win.addEventListener('popstate', onPopState);
      win.addEventListener('beforeunload', onBeforeUnload);
    },
    destroy() {
      if (!active) return;
      active = false;
      win.removeEventListener('popstate', onPopState);
      win.removeEventListener('beforeunload', onBeforeUnload);
      layers = [];
      ops.length = 0;
    },
    isActive: () => active,
    /** Number of layers above the home screen. */
    depth: () => layers.length,
    hasUnsaved,
    /** Add a layer (popup or screen). `onPop` removes its UI; `dirty` says whether closing would lose work. Returns the layer or null. */
    push(layer) {
      if (!active) return null;
      current += 1;
      const entry = { ...layer, depth: current };
      layers.push(entry);
      enqueue({ type: 'push', state: { nav: current, ep: epoch }, url: entry.url });
      return entry;
    },
    isOpen: (layer) => Boolean(layer) && layers.includes(layer),
    /** v1.3.3: give an open layer another address (switching between two sections that share one layer). */
    setUrl(layer, url) {
      if (!active || !layers.includes(layer)) return;
      layer.url = url;
      if (layer.depth === current) enqueue({ type: 'replace', state: { nav: current, ep: epoch }, url });
    },
    /** Close this layer and everything above it. Asks first when one of them holds unsaved work. Resolves true when closed. */
    async dismiss(layer, { force = false } = {}) {
      if (!active || !layers.includes(layer)) return true;
      const removing = layers.filter((l) => l.depth >= layer.depth);
      const unsaved = !force && dirtyAmong(removing);
      if (unsaved) {
        const ok = await hooks.confirmLeave(unsaved);
        if (!ok) return false;
      }
      const still = layers.filter((l) => l.depth >= layer.depth);
      if (!still.length) return true;
      closeLayers(still);
      enqueue({ type: 'go', delta: -still.length });
      return true;
    },
    /** Close every layer at `depth` or above (for example when the person switches section). Resolves true when closed. */
    async dismissFrom(depth, { force = false } = {}) {
      const first = layers.find((l) => l.depth >= depth);
      return first ? this.dismiss(first, { force }) : true;
    },
  };
}

/** The one instance the panel uses. It binds to the real history on first use. */
export const nav = createNav({ history: globalThis.history, win: globalThis.window || { addEventListener() {}, removeEventListener() {} } });
