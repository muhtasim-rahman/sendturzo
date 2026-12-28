/*
 * Purpose: tests for the pure browser helpers v1.3.3 added: the admin page addresses, an own size in MB or GB, the calendar's clock text,
 *   the change against the time before, and history entries carrying addresses.
 * Added: v1.3.3
 * Notes: runs in Node with a small fake history; the screens themselves are checked by hand (docs/TESTING.md).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { adminPath, parseAdminPath } from '../../../public/js/admin/routes.js';
import { ownSize } from '../../../public/js/admin/link-options.js';
import { clock12, readClock } from '../../../public/js/admin/datepicker.js';
import { change } from '../../../public/js/admin/stats.js';
import { createNav } from '../../../public/js/core/nav.js';

test('admin addresses: every page both ways, anything else is the links page', () => {
  for (const [view, screen, code, path] of [
    ['links', '', '', '/admin'],
    ['links', 'new', '', '/admin/new'],
    ['links', 'bin', '', '/admin/bin'],
    ['links', 'edit', 'party-pics', '/admin/edit/party-pics'],
    ['drive', '', '', '/admin/drive'],
    ['stats', '', '', '/admin/analytics'],
    ['account', '', '', '/admin/account'],
  ]) {
    assert.equal(adminPath(view, screen, code), path);
    assert.deepEqual(parseAdminPath(path), { view, screen, code });
  }
  assert.deepEqual(parseAdminPath('/admin/nothing'), { view: 'links', screen: '', code: '' });
  assert.deepEqual(parseAdminPath('/admin/edit/Not A Code'), { view: 'links', screen: '', code: '' });
});

test('own size: MB or GB to bytes, nonsense and more than 5 TB refused', () => {
  assert.equal(ownSize('750', 'MB'), 750 * 1024 ** 2);
  assert.equal(ownSize('1,5', 'GB'), 1.5 * 1024 ** 3);
  for (const bad of ['', '0', '-2', 'abc', '6000000']) assert.equal(ownSize(bad, 'GB'), -1, bad);
});

test('calendar clock text goes both ways', () => {
  assert.equal(clock12(0, 5), '12:05 AM');
  assert.equal(clock12(18, 0), '06:00 PM');
  assert.deepEqual(readClock('12:05 AM'), { h: 0, m: 5 });
  assert.deepEqual(readClock('06:00 PM'), { h: 18, m: 0 });
  assert.equal(readClock('25:00'), null);
});

test('change against the time before', () => {
  assert.equal(change(5, null), null);
  assert.deepEqual(change(5, 0), { kind: 'new', percent: 0 });
  assert.deepEqual(change(9, 10), { kind: 'down', percent: 10 });
  assert.deepEqual(change(15, 10), { kind: 'up', percent: 50 });
});

test('history: screens carry their address, popups keep the one they open on', async () => {
  const seen = [];
  let pop = () => {};
  const history = {
    state: null,
    pushState: (state, _title, url) => seen.push(['push', url]),
    replaceState: (state, _title, url) => seen.push(['replace', url]),
    go: () => setTimeout(() => pop({ state: null }), 0),
    back: () => {},
  };
  const window = { history, addEventListener: (name, fn) => { if (name === 'popstate') pop = fn; }, removeEventListener: () => {} };
  const nav = createNav({ history, win: window });
  nav.init({ homeUrl: '/admin', onExit: () => {} });
  const tab = nav.push({ kind: 'tab', url: '/admin/drive', onPop: () => {} });
  nav.setUrl(tab, '/admin/analytics');
  nav.push({ kind: 'sheet', onPop: () => {} });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(seen, [['replace', '/admin'], ['push', '/admin'], ['push', '/admin/drive'], ['replace', '/admin/analytics'], ['push', undefined]]);
  nav.destroy();
});
