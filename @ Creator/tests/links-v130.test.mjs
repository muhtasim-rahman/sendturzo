/*
 * Purpose: tests of what v1.3.0 added to send links: the Archived status, the time a link opens, limits, the most-sends count, the note,
 *   the Turnstile site key plumbing and the list of folders for the panel's own chooser.
 * Added: v1.3.0
 * Notes: Drive is the fake from helpers/fake-drive.mjs; everything goes through the real routes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { driveWorld, readyDrive } from './helpers/drive-setup.mjs';
import { limitsOf, publicView, readLinkFields, stateOf } from '../worker/src/links.js';

const DAY = 86400;
async function ready(options) {
  const world = await driveWorld(options);
  await readyDrive(world);
  return world;
}
const save = (world, body) => world.admin('/admin/links/save', body);
const info = (world, code) => world.call(`/link?c=${code}`, { method: 'GET', origin: null });

test('stateOf: archived, scheduled and full, and what wins over what', () => {
  assert.equal(stateOf({ s: 'r', e: 1000 }, 10), 'archived');
  assert.equal(stateOf({ s: 'r', e: 5 }, 10), 'archived', 'archived stays archived after its time ends');
  assert.equal(stateOf({ s: 'a', e: 1000, oa: 500 }, 10), 'scheduled');
  assert.equal(stateOf({ s: 'a', e: 1000, oa: 500 }, 600), 'ready');
  assert.equal(stateOf({ s: 'a', e: 100, oa: 500 }, 600), 'expired');
  assert.equal(stateOf({ s: 'a', e: 1000, ms: 3, sc: 3 }, 10), 'full');
  assert.equal(stateOf({ s: 'a', e: 1000, ms: 3, sc: 2 }, 10), 'ready');
  assert.equal(stateOf({ s: 'a', e: 1000, ms: 0, sc: 99 }, 10), 'ready', '0 means no limit');
  assert.equal(stateOf({ s: 'p', e: 1000, ms: 1, sc: 1 }, 10), 'paused');
});

test('limitsOf: the defaults are no size cap, 100 files and 20 GB', () => {
  assert.deepEqual(limitsOf({}), { fileSize: 0, files: 100, total: 20 * 1024 ** 3 });
  assert.deepEqual(limitsOf({ fs: 1000, fc: 5, ts: 9000 }), { fileSize: 1000, files: 5, total: 9000 });
});

test('readLinkFields: limits, sends, note and opening time are checked', () => {
  const now = 1_000_000;
  assert.deepEqual(readLinkFields({ maxFileSize: 5, maxFiles: 3, maxTotal: 9, maxSends: 2 }, now).value, { fs: 5, fc: 3, ts: 9, ms: 2 });
  for (const bad of [-1, 1.5, '3', null, 2000]) assert.equal(readLinkFields({ maxFiles: bad }, now).error, 'bad_limit', String(bad));
  assert.equal(readLinkFields({ maxSends: 10001 }, now).error, 'bad_limit');
  assert.equal(readLinkFields({ maxFileSize: 5 * 1024 ** 4 + 1 }, now).error, 'bad_limit');
  assert.equal(readLinkFields({ note: ' Please  send\u0007 originals ' }, now).value.nt, 'Please send originals');
  assert.equal([...readLinkFields({ note: 'n'.repeat(500) }, now).value.nt].length, 300);
  assert.equal(readLinkFields({ note: 5 }, now).error, 'bad_request');
  assert.equal(readLinkFields({ opensAt: now + 600 }, now).value.oa, now + 600);
  assert.equal(readLinkFields({ opensAt: 0 }, now).value.oa, 0);
  assert.equal(readLinkFields({ opensAt: now - 99999 }, now).value.oa, now - 99999, 'an old opening time just means open now');
  for (const bad of [-1, 1.5, '5', now + 366 * DAY]) assert.equal(readLinkFields({ opensAt: bad }, now).error, 'bad_opens', String(bad));
  assert.equal(readLinkFields({ status: 'r' }, now).value.s, 'r');
});

test('create with options: the open time counts from the opening time, and the public view shows only what a sender needs', async () => {
  const world = await ready();
  const opens = world.now + 2 * DAY;
  const res = await save(world, { label: 'Opens later', ttl: DAY, opensAt: opens, note: 'Hello sender', maxFiles: 10, maxTotal: 1000, maxFileSize: 500, maxSends: 4 });
  assert.equal(res.status, 200);
  const link = res.body.link;
  assert.equal(link.opensAt, opens);
  assert.equal(link.expires, opens + DAY, 'one day open, counted from when it opens');
  assert.equal(link.state, 'scheduled');
  assert.deepEqual(link.limits, { fileSize: 500, files: 10, total: 1000 });
  assert.equal(link.maxSends, 4);
  const pub = (await info(world, link.code)).body;
  assert.equal(pub.state, 'scheduled');
  assert.equal(pub.opensAt, opens);
  assert.equal(pub.note, 'Hello sender');
  assert.deepEqual(pub.limits, { fileSize: 500, files: 10, total: 1000 });
  assert.ok(!('maxSends' in pub) && !('sends' in pub), 'the sender is not told how many sends the owner allows');
  world.now = opens + 10;
  assert.equal((await info(world, link.code)).body.state, 'ready');
  assert.equal((await info(world, link.code)).body.opensAt, 0, 'once open, no opening time is shown');
});

test('edit: an opening time after the end is refused, and re-saving an old link is fine', async () => {
  const world = await ready();
  const made = (await save(world, { ttl: DAY })).body.link;
  const bad = await save(world, { orig: made.code, opensAt: made.expires + 60 });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, 'bad_opens');
  const ok = await save(world, { orig: made.code, note: 'new note', maxFiles: 7 });
  assert.equal(ok.body.link.note, 'new note');
  assert.equal(ok.body.link.limits.files, 7);
});

test('archive and restore: status r closes the link for senders, who only see it as stopped', async () => {
  const world = await ready();
  const made = (await save(world, { ttl: 7 * DAY })).body.link;
  assert.equal((await world.admin('/admin/links/status', { code: made.code, status: 'r' })).status, 200);
  assert.equal((await info(world, made.code)).body.state, 'stopped');
  const listed = (await world.admin('/admin/links')).body.links.find((l) => l.code === made.code);
  assert.equal(listed.state, 'archived');
  assert.equal(listed.status, 'r');
  await world.admin('/admin/links/status', { code: made.code, status: 'a' });
  assert.equal((await info(world, made.code)).body.state, 'ready');
  assert.equal(publicView({ s: 'r', e: 99999999999 }, 10).state, 'stopped');
});

test('the Turnstile site key is handed to the page only when the variable is set and well formed', async () => {
  const withKey = await ready({ env: { ...(await import('./helpers/drive-setup.mjs')).DRIVE_ENV, TURNSTILE_SITE_KEY: 'site_key-0123456789' } });
  const made = (await save(withKey, { ttl: DAY })).body.link;
  assert.equal((await info(withKey, made.code)).body.turnstileKey, 'site_key-0123456789');
  const without = await ready();
  const made2 = (await save(without, { ttl: DAY })).body.link;
  assert.ok(!('turnstileKey' in (await info(without, made2.code)).body));
  const odd = await ready({ env: { ...(await import('./helpers/drive-setup.mjs')).DRIVE_ENV, TURNSTILE_SITE_KEY: 'bad key!' } });
  const made3 = (await save(odd, { ttl: DAY })).body.link;
  assert.ok(!('turnstileKey' in (await info(odd, made3.code)).body), 'a malformed value is never passed on');
});
