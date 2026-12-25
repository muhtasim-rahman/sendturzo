/*
 * Purpose: tests for core/nav.js (the admin panel's app-like back navigation) against a fake browser history.
 * Added: v1.2.1
 * Notes: the fake history behaves like a browser: pushState drops the forward entries, go() is asynchronous and fires `popstate`
 *   with the target entry's state. Timers are manual, so a "browser did nothing" case needs no real waiting.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createNav, EXIT_WINDOW_MS } from '../../../public/js/core/nav.js';

const tick = () => new Promise((resolve) => setImmediate(resolve));
const settle = async () => {
  for (let i = 0; i < 6; i++) await tick();
};

function world({ before = 1 } = {}) {
  const listeners = { popstate: [], beforeunload: [] };
  const entries = Array.from({ length: before + 1 }, () => ({ state: null }));
  let index = before;
  const history = {
    get index() { return index; },
    get entries() { return entries; },
    state: () => entries[index].state,
    pushState(state) {
      entries.splice(index + 1);
      entries.push({ state });
      index += 1;
    },
    replaceState(state) {
      entries[index].state = state;
    },
    go(delta) {
      setImmediate(() => {
        const to = index + delta;
        if (to < 0 || to >= entries.length) return; // the browser does nothing
        index = to;
        for (const fn of listeners.popstate) fn({ state: entries[index].state });
      });
    },
    back() {
      this.go(-1);
    },
  };
  const win = {
    addEventListener: (name, fn) => listeners[name].push(fn),
    removeEventListener: (name, fn) => {
      listeners[name] = listeners[name].filter((f) => f !== fn);
    },
  };
  const timers = new Map();
  let nextTimer = 1;
  const clock = { t: 1000 };
  const nav = createNav({
    history,
    win,
    now: () => clock.t,
    setTimeout: (fn) => {
      const id = nextTimer++;
      timers.set(id, fn);
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
  });
  const log = { hints: 0, confirms: 0, answer: true };
  nav.init({
    onExitHint: () => { log.hints += 1; },
    confirmLeave: async () => { log.confirms += 1; return log.answer; },
  });
  const userBack = async () => { history.go(-1); await settle(); };
  const fire = () => { for (const [id, fn] of [...timers]) { timers.delete(id); fn(); } };
  return { nav, history, win, listeners, log, userBack, clock, fire, timers };
}

const layer = (name, calls, extra = {}) => ({ kind: name, onPop: () => calls.push(name), ...extra });

test('init makes a base entry and a home entry on top of the current page', () => {
  const w = world();
  assert.equal(w.history.entries.length, 3);
  assert.deepEqual(w.history.entries.slice(1).map((e) => e.state.nav), [0, 1]);
  assert.equal(w.history.index, 2);
  assert.equal(w.nav.depth(), 0);
});

test('back closes the top popup first, then the screen under it', async () => {
  const w = world();
  const calls = [];
  w.nav.push(layer('screen', calls));
  w.nav.push(layer('sheet', calls));
  await settle();
  assert.equal(w.history.index, 4);
  await w.userBack();
  assert.deepEqual(calls, ['sheet']);
  await w.userBack();
  assert.deepEqual(calls, ['sheet', 'screen']);
  assert.equal(w.history.index, 2);
  assert.equal(w.nav.depth(), 0);
});

test('closing a layer from the page keeps history in step, and the next back does not close anything else', async () => {
  const w = world();
  const calls = [];
  const top = w.nav.push(layer('sheet', calls));
  await settle();
  assert.equal(await w.nav.dismiss(top), true);
  await settle();
  assert.deepEqual(calls, ['sheet']);
  assert.equal(w.history.index, 2, 'back at the home entry');
  await w.userBack();
  assert.equal(w.log.hints, 1, 'the next back is the home-screen back, not a second close');
  assert.deepEqual(calls, ['sheet']);
});

test('back on the home screen shows a hint and stays; a second press inside the window leaves', async () => {
  const w = world();
  await w.userBack();
  assert.equal(w.log.hints, 1);
  assert.equal(w.history.index, 2, 'returned to the home entry');
  w.clock.t += 1000;
  await w.userBack();
  assert.equal(w.log.hints, 1, 'no second hint');
  assert.equal(w.history.index, 0, 'went on to the page before');
});

test('a second press after the window shows the hint again', async () => {
  const w = world();
  await w.userBack();
  w.clock.t += EXIT_WINDOW_MS + 50;
  await w.userBack();
  assert.equal(w.log.hints, 2);
  assert.equal(w.history.index, 2);
});

test('if leaving did nothing (no earlier page) the home entry is restored', async () => {
  const w = world({ before: 0 });
  await w.userBack();
  await w.userBack();
  assert.equal(w.history.index, 0, 'still on the base entry: nothing was before it');
  w.fire(); // the fallback timer
  await settle();
  assert.equal(w.history.index, 1, 'back on the home entry');
  await w.userBack();
  assert.equal(w.log.hints, 2, 'the panel still guards the next back');
});

test('unsaved work: back asks, and "stay" keeps the screen and its history entry', async () => {
  const w = world();
  const calls = [];
  let dirty = true;
  w.nav.push(layer('form', calls, { dirty: () => dirty }));
  await settle();
  w.log.answer = false;
  await w.userBack();
  assert.equal(w.log.confirms, 1);
  assert.deepEqual(calls, []);
  assert.equal(w.nav.depth(), 1);
  assert.equal(w.history.state().nav, 2, 'the form entry is back');
  dirty = false;
  await w.userBack();
  assert.deepEqual(calls, ['form'], 'nothing unsaved any more: it just closes');
  assert.equal(w.log.confirms, 1);
});

test('unsaved work: "leave" closes the screen and lands on the home entry', async () => {
  const w = world();
  const calls = [];
  w.nav.push(layer('form', calls, { dirty: () => true }));
  await settle();
  w.log.answer = true;
  await w.userBack();
  await settle();
  assert.deepEqual(calls, ['form']);
  assert.equal(w.nav.depth(), 0);
  assert.equal(w.history.state().nav, 1);
});

test('dismiss asks about unsaved work and returns false when the person stays', async () => {
  const w = world();
  const calls = [];
  const form = w.nav.push(layer('form', calls, { dirty: () => true }));
  await settle();
  w.log.answer = false;
  assert.equal(await w.nav.dismiss(form), false);
  assert.deepEqual(calls, []);
  assert.equal(await w.nav.dismiss(form, { force: true }), true);
  assert.deepEqual(calls, ['form']);
});

test('a popup opened right after a screen closed lands on the right entry', async () => {
  const w = world();
  const calls = [];
  const form = w.nav.push(layer('form', calls));
  await settle();
  const closing = w.nav.dismiss(form);
  const share = w.nav.push(layer('share', calls));
  await closing;
  await settle();
  assert.equal(w.nav.depth(), 1);
  assert.equal(w.history.state().nav, 2);
  assert.equal(w.history.index, 3);
  await w.userBack();
  assert.deepEqual(calls, ['form', 'share']);
  assert.equal(w.history.state().nav, 1);
  assert.equal(share.depth, 2);
});

test('forward into a layer that is already closed is undone', async () => {
  const w = world();
  const calls = [];
  w.nav.push(layer('sheet', calls));
  await settle();
  await w.userBack();
  assert.equal(w.nav.depth(), 0);
  w.history.go(1);
  await settle();
  assert.equal(w.history.state().nav, 1, 'sent back to the home entry');
  assert.deepEqual(calls, ['sheet']);
});

test('dismissFrom closes a screen and everything above it in one step', async () => {
  const w = world();
  const calls = [];
  w.nav.push(layer('tab', calls));
  w.nav.push(layer('form', calls));
  w.nav.push(layer('sheet', calls));
  await settle();
  assert.equal(await w.nav.dismissFrom(3), true);
  await settle();
  assert.deepEqual(calls, ['sheet', 'form']);
  assert.equal(w.nav.depth(), 1);
  assert.equal(w.history.state().nav, 2);
});

test('the leave-page prompt appears only while something is unsaved', async () => {
  const w = world();
  let dirty = false;
  w.nav.push(layer('form', [], { dirty: () => dirty }));
  const [handler] = w.listeners.beforeunload;
  const event = () => ({ prevented: false, returnValue: undefined, preventDefault() { this.prevented = true; } });
  let e = event();
  handler(e);
  assert.equal(e.prevented, false);
  dirty = true;
  e = event();
  handler(e);
  assert.equal(e.prevented, true);
  assert.equal(w.nav.hasUnsaved(), true);
});

test('entries of another epoch (an old panel run) are ignored', async () => {
  const w = world();
  const calls = [];
  w.nav.push(layer('sheet', calls));
  await settle();
  for (const fn of w.listeners.popstate) fn({ state: { nav: 0, ep: 'old' } });
  assert.deepEqual(calls, []);
  assert.equal(w.nav.depth(), 1);
});

test('destroy removes the listeners and drops the layers', async () => {
  const w = world();
  w.nav.push(layer('sheet', []));
  w.nav.destroy();
  assert.equal(w.listeners.popstate.length, 0);
  assert.equal(w.listeners.beforeunload.length, 0);
  assert.equal(w.nav.isActive(), false);
  assert.equal(w.nav.push(layer('x', [])), null, 'inactive: popups work without history');
});
