/*
 * Purpose: tests of send links: creating (random and custom code, limits, defaults), editing, regenerating, status, delete, the passcode
 *   hash, a folder of its own per link, and the small public view a sender's page gets.
 * Added: v1.2.0 (open time as ttl and extend in v1.2.1)
 * Notes: Drive is the fake from helpers/fake-drive.mjs and is connected through the real routes (helpers/drive-setup.mjs).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { driveWorld, readyDrive } from './helpers/drive-setup.mjs';
import { MAIN_FOLDER } from './helpers/fake-drive.mjs';
import { CODE_ALPHABET, CODE_PATTERN, MAX_LINKS, codeProblem, readLinkFields, stateOf } from '../worker/src/links.js';

const DAY = 86400;
async function ready() {
  const world = await driveWorld();
  await readyDrive(world);
  return world;
}
const save = (world, body) => world.admin('/admin/links/save', body);
const info = (world, code, extra = {}) => world.call(`/link?c=${code}`, { method: 'GET', origin: null, ...extra });

test('codeProblem and readLinkFields: the rules in one place', () => {
  assert.equal(codeProblem('abc123'), null);
  assert.equal(codeProblem('my-link_2'), null);
  for (const code of ['x'.repeat(129), 'ABC123', 'ab cdef', '-abcdef', 'abcdef_', '-', '_', 'a/b/c/d', '', null, 5]) assert.equal(codeProblem(code), 'shape', String(code));
  for (const code of ['a', 'abc12', 'x'.repeat(128)]) assert.equal(codeProblem(code), null, code.slice(0, 8));
  for (const code of ['privacy', 'assets', 'sendturzo', 'manifest', 'admin', 'send', 's']) assert.equal(codeProblem(code), 'reserved', code);
  assert.deepEqual(readLinkFields({}), { value: {} });
  assert.equal(readLinkFields({ days: 0 }).error, 'bad_days');
  assert.equal(readLinkFields({ days: 366 }).error, 'bad_days');
  assert.equal(readLinkFields({ days: 1.5 }).error, 'bad_days');
  assert.equal(readLinkFields({ days: '7' }).error, 'bad_days');
  assert.equal(readLinkFields({ days: 365 }).value.ttl, 365 * 86400, 'whole days still work and become a ttl');
  assert.equal(readLinkFields({ ttl: 299 }).error, 'bad_ttl', 'shorter than 5 minutes');
  assert.equal(readLinkFields({ ttl: 300 }).value.ttl, 300);
  assert.equal(readLinkFields({ ttl: 365 * 86400 }).value.ttl, 365 * 86400);
  assert.equal(readLinkFields({ ttl: 365 * 86400 + 1 }).error, 'bad_ttl');
  for (const bad of [1.5, '600', null, -5, NaN, true]) assert.equal(readLinkFields({ ttl: bad }).error, 'bad_ttl', String(bad));
  assert.equal(readLinkFields({ extend: 1800 }).value.extend, 1800);
  assert.equal(readLinkFields({ extend: 10 }).error, 'bad_ttl');
  assert.equal(readLinkFields({ days: 3, ttl: 600 }).error, 'bad_request', 'only one way to say how long');
  assert.equal(readLinkFields({ ttl: 600, extend: 600 }).error, 'bad_request');
  assert.equal(readLinkFields({ status: 'z' }).error, 'bad_request');
  assert.equal(readLinkFields({ subfolder: 'yes' }).error, 'bad_request');
  assert.equal(readLinkFields({ language: 'fr' }).error, 'bad_request');
  assert.equal(readLinkFields({ passcode: 'abc' }).error, 'bad_passcode');
  assert.equal(readLinkFields({ passcode: 'a'.repeat(33) }).error, 'bad_passcode');
  assert.equal(readLinkFields({ passcode: 'ab\ncd' }).error, 'bad_passcode');
  assert.equal(readLinkFields({ passcode: '' }).value.passcode, null);
  assert.equal(readLinkFields({ label: ' Hello \u0007  world ' }).value.t, 'Hello world');
  assert.equal([...readLinkFields({ label: 'x'.repeat(100) }).value.t].length, 40);
  assert.equal([...readLinkFields({ prefillMessage: 'm'.repeat(500) }).value.pm].length, 200);
  assert.equal(readLinkFields({ folder: '../x' }).error, 'bad_request');
  assert.equal(readLinkFields({ label: 5 }).error, 'bad_request');
  assert.equal(stateOf({ s: 'a', e: 100 }, 99), 'ready');
  assert.equal(stateOf({ s: 'a', e: 100 }, 100), 'expired');
  assert.equal(stateOf({ s: 'p', e: 10 }, 99), 'paused');
  assert.equal(stateOf({ s: 'x', e: 1000 }, 99), 'stopped');
});

test('create: needs Drive and a main folder first; then a random code, 7 days, sensible defaults', async () => {
  const world = await driveWorld();
  assert.equal((await save(world, {})).body.error, 'drive_not_ready');
  assert.equal(world.rtdb.getAt('lnk'), null);
  await readyDrive(world);
  const res = await save(world, {});
  assert.equal(res.status, 200);
  assert.equal(res.body.created, true);
  const link = res.body.link;
  assert.equal(link.code.length, 10);
  assert.ok([...link.code].every((ch) => CODE_ALPHABET.includes(ch)));
  assert.match(link.code, CODE_PATTERN);
  assert.equal(link.expires, world.now + 7 * DAY);
  assert.equal(link.state, 'ready');
  assert.deepEqual({ sub: link.subfolder, again: link.sendAgain, lock: link.lock, rn: link.requireName, rm: link.requireMessage, pw: link.passcode, folder: link.folder, lang: link.language }, { sub: true, again: true, lock: false, rn: false, rm: false, pw: false, folder: null, lang: 'auto' }); // v1.4.1: Auto is the default
  const stored = world.rtdb.getAt(`lnk/${link.code}`);
  assert.equal(stored.s, 'a');
  assert.equal(stored.f, '');
});

test('create with options: every field is stored and shown back; unknown fields are ignored', async () => {
  const world = await ready();
  const res = await save(world, { label: 'Wedding photos', days: 30, subfolder: false, sendAgain: false, prefillName: 'Rahim', prefillMessage: 'From the wedding', lock: true, requireName: true, requireMessage: true, language: 'bn', evil: { a: 1 }, f: 'hack', pw: 'x' });
  assert.equal(res.status, 200);
  const link = res.body.link;
  assert.equal(link.label, 'Wedding photos');
  assert.equal(link.expires, world.now + 30 * DAY);
  assert.deepEqual([link.subfolder, link.sendAgain, link.lock, link.requireName, link.requireMessage, link.language], [false, false, true, true, true, 'bn']);
  assert.equal(link.prefillName, 'Rahim');
  const stored = world.rtdb.getAt(`lnk/${link.code}`);
  assert.equal(stored.f, '');
  assert.equal(stored.pw, '');
  assert.ok(!('evil' in stored));
});

test('custom code: checked for shape, reserved words and clashes; a second admin action cannot take a used one', async () => {
  const world = await ready();
  assert.equal((await save(world, { code: 'wedding-2027' })).body.link.code, 'wedding-2027');
  assert.equal((await save(world, { code: 'wedding-2027' })).body.error, 'code_taken');
  assert.equal((await save(world, { code: 'Wedding' })).body.error, 'bad_code');
  assert.equal((await save(world, { code: '-abc' })).body.error, 'bad_code');
  assert.equal((await save(world, { code: 'privacy' })).body.error, 'reserved_code');
  assert.equal((await save(world, { code: 7 })).status, 400);
  assert.equal(Object.keys(world.rtdb.getAt('lnk')).length, 1);
});

test('edit: only the sent fields change; days restart from now; the code stays', async () => {
  const world = await ready();
  const made = (await save(world, { label: 'First', days: 3, prefillName: 'Rahim' })).body.link;
  world.now += DAY;
  await world.relogin();
  const res = await save(world, { orig: made.code, label: 'Second', days: 10 });
  assert.equal(res.status, 200);
  assert.equal(res.body.created, false);
  assert.equal(res.body.link.code, made.code);
  assert.equal(res.body.link.label, 'Second');
  assert.equal(res.body.link.prefillName, 'Rahim');
  assert.equal(res.body.link.expires, world.now + 10 * DAY);
  const untouched = await save(world, { orig: made.code, lock: true });
  assert.equal(untouched.body.link.expires, world.now + 10 * DAY);
  assert.equal(untouched.body.link.label, 'Second');
  assert.equal((await save(world, { orig: 'nosuchcode' })).status, 404);
  assert.equal((await save(world, { orig: '../x' })).status, 400);
});

test('edit: changing the code moves the link and the old address stops at once; regenerate does the same with a random code', async () => {
  const world = await ready();
  const made = (await save(world, { code: 'first-code', passcode: 'secret1' })).body.link;
  const moved = (await save(world, { orig: 'first-code', code: 'second-code' })).body.link;
  assert.equal(moved.code, 'second-code');
  assert.equal(world.rtdb.getAt('lnk/first-code'), null);
  assert.equal((await info(world, 'first-code')).status, 404);
  assert.equal((await info(world, 'second-code')).status, 200);
  const hashBefore = world.rtdb.getAt('lnk/second-code/pw');
  const fresh = (await save(world, { orig: 'second-code', regenerate: true })).body.link;
  assert.notEqual(fresh.code, 'second-code');
  assert.equal(fresh.code.length, 10);
  assert.equal(world.rtdb.getAt('lnk/second-code'), null);
  assert.equal(world.rtdb.getAt(`lnk/${fresh.code}/pw`), hashBefore, 'the passcode survives a new code');
  assert.equal(fresh.passcode, true);
  assert.ok(made);
  assert.equal((await save(world, { code: fresh.code })).body.error, 'code_taken');
});

test('passcode: only a salted hash is stored, it is never returned, it can be changed and cleared', async () => {
  const world = await ready();
  const link = (await save(world, { passcode: 'open sesame' })).body.link;
  assert.equal(link.passcode, true);
  const stored = world.rtdb.getAt(`lnk/${link.code}`);
  assert.ok(stored.pw.length === 22 && stored.ps.length > 6);
  assert.ok(!JSON.stringify(world.rtdb.data).includes('open sesame'));
  const listed = await world.admin('/admin/links');
  assert.ok(!listed.text.includes(stored.pw) && !listed.text.includes(stored.ps));
  const other = (await save(world, { passcode: 'open sesame' })).body.link;
  assert.notEqual(world.rtdb.getAt(`lnk/${other.code}/pw`), stored.pw, 'the same passcode on two links looks different');
  const changed = await save(world, { orig: link.code, passcode: 'new passcode' });
  assert.notEqual(world.rtdb.getAt(`lnk/${link.code}/pw`), stored.pw);
  assert.equal(world.rtdb.getAt(`lnk/${link.code}/ps`), stored.ps);
  assert.equal(changed.body.link.passcode, true);
  assert.equal((await save(world, { orig: link.code, label: 'kept' })).body.link.passcode, true, 'not sending a passcode keeps it');
  const cleared = await save(world, { orig: link.code, passcode: null });
  assert.equal(cleared.body.link.passcode, false);
  assert.equal(world.rtdb.getAt(`lnk/${link.code}/pw`), '');
  assert.equal((await save(world, { passcode: 'abc' })).body.error, 'bad_passcode');
});

test('folder per link: verified with Drive, its name saved, and back to the default with an empty value', async () => {
  const world = await ready();
  world.drive.folders.set('clientFolder00000001', { id: 'clientFolder00000001', name: 'Client work', mimeType: 'application/vnd.google-apps.folder', trashed: false, parents: [], canAddChildren: true });
  const link = (await save(world, { folder: 'clientFolder00000001' })).body.link;
  assert.deepEqual(link.folder, { id: 'clientFolder00000001', name: 'Client work' });
  assert.equal((await save(world, { orig: link.code, folder: 'missingFolder0000001' })).body.error, 'folder_unavailable');
  assert.equal(world.rtdb.getAt(`lnk/${link.code}/f`), 'clientFolder00000001', 'a refused folder changes nothing');
  assert.equal((await save(world, { orig: link.code, folder: '' })).body.link.folder, null);
  assert.equal(world.rtdb.getAt(`lnk/${link.code}/fn`), '');
  const listed = (await world.admin('/admin/links')).body.links.find((l) => l.code === link.code);
  assert.equal(listed.folder, null);
});

test('list, status and delete: newest first, states follow the clock, pause and stop win over expiry', async () => {
  const world = await ready();
  const a = (await save(world, { label: 'a', days: 1 })).body.link;
  world.now += 10;
  const b = (await save(world, { label: 'b', days: 5 })).body.link;
  let list = (await world.admin('/admin/links')).body;
  assert.deepEqual(list.links.map((l) => l.label), ['b', 'a']);
  assert.equal(list.max, MAX_LINKS);
  assert.equal((await world.admin('/admin/links/status', { code: b.code, status: 'p' })).status, 200);
  world.now += 2 * DAY;
  await world.relogin();
  list = (await world.admin('/admin/links')).body;
  assert.equal(list.links.find((l) => l.code === a.code).state, 'expired');
  assert.equal(list.links.find((l) => l.code === b.code).state, 'paused');
  await world.admin('/admin/links/status', { code: b.code, status: 'x' });
  assert.equal((await world.admin('/admin/links')).body.links.find((l) => l.code === b.code).state, 'stopped');
  await world.admin('/admin/links/status', { code: b.code, status: 'a' });
  assert.equal((await world.admin('/admin/links')).body.links.find((l) => l.code === b.code).state, 'ready');
  assert.equal((await world.admin('/admin/links/status', { code: b.code, status: 'q' })).status, 400);
  assert.equal((await world.admin('/admin/links/status', { code: 'nosuchcode', status: 'a' })).status, 404);
  assert.equal((await world.admin('/admin/links/delete', { code: a.code })).status, 200);
  assert.equal(world.rtdb.getAt(`lnk/${a.code}`), null);
  assert.equal((await world.admin('/admin/links/delete', { code: a.code })).status, 404);
  assert.equal((await world.admin('/admin/links/delete', { code: 'X!' })).status, 400);
});

test('admin routes: no session, a wrong origin or a stranger gets nothing', async () => {
  const world = await ready();
  const made = (await save(world, {})).body.link;
  for (const [path, body] of [['/admin/links', {}], ['/admin/links/save', {}], ['/admin/links/status', { code: made.code, status: 'x' }], ['/admin/links/delete', { code: made.code }]]) {
    assert.equal((await world.call(path, { body })).status, 401, path);
    assert.equal((await world.call(path, { body, bearer: 'x.y' })).status, 401, path);
    assert.equal((await world.call(path, { body, bearer: world.owner, origin: 'https://evil.example' })).status, 403, path);
  }
  assert.ok(world.rtdb.getAt(`lnk/${made.code}`), 'nothing above changed the link');
});

test('limit: at most 200 links', async () => {
  const world = await ready();
  const links = Object.fromEntries(Array.from({ length: MAX_LINKS }, (_, i) => [`link${String(i).padStart(6, '0')}`, { s: 'a', e: world.now + 100, c: 1, u: 1 }]));
  world.rtdb.setAt('lnk', links);
  const res = await save(world, {});
  assert.equal(res.status, 409);
  assert.equal(res.body.error, 'too_many_links');
  assert.equal((await save(world, { orig: 'link000000', label: 'still editable' })).status, 200);
});

test('public view: the few fields a sender needs, nothing about folders, labels, hashes or admins', async () => {
  const world = await ready();
  const made = (await save(world, { label: 'Private label', prefillName: 'Rahim', prefillMessage: 'Hi', lock: true, requireName: true, passcode: 'secret1', language: 'bn', days: 2 })).body.link;
  const res = await info(world, made.code);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true, state: 'ready', expires: world.now + 2 * DAY, opensAt: 0, now: world.now, language: 'bn', note: '', noteClose: true, limits: { fileSize: 0, files: 100, total: 20 * 1024 ** 3 }, passcode: true, prefillName: 'Rahim', prefillMessage: 'Hi', lock: true, requireName: true, requireMessage: false, sendAgain: true });
  for (const secret of ['Private label', MAIN_FOLDER, 'secret1', world.rtdb.getAt(`lnk/${made.code}/pw`), 'owner', 'default-send']) assert.ok(!res.text.includes(secret), secret);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  world.now += 3 * DAY;
  assert.equal((await info(world, made.code)).body.state, 'expired');
  await world.relogin();
  await world.admin('/admin/links/status', { code: made.code, status: 'p' });
  assert.equal((await info(world, made.code)).body.state, 'paused');
  await world.admin('/admin/links/status', { code: made.code, status: 'x' });
  assert.equal((await info(world, made.code)).body.state, 'stopped');
});

test('public view: unknown, malformed and missing codes are the same plain not_found; asking too fast is slowed down', async () => {
  const world = await ready();
  const answers = new Set();
  for (const code of ['nosuchcode1', 'ABC', '', '../x', 'a'.repeat(40)]) {
    const res = await info(world, code);
    assert.equal(res.status, 404, code);
    answers.add(res.text);
  }
  assert.equal(answers.size, 1);
  assert.equal((await world.call('/link', { method: 'GET', origin: null })).status, 404);
  assert.equal((await world.call('/link?c=abcdef', { method: 'POST', body: {} })).status, 405);
  let last;
  for (let i = 0; i < 61; i++) last = await info(world, 'nosuchcode1', { ip: '198.51.100.88' });
  assert.equal(last.status, 429);
});

test('ttl: a link can be open for 30 minutes, 12 hours or any custom time; the end is counted from now', async () => {
  const world = await ready();
  for (const [ttl, label] of [[1800, '30 min'], [43200, '12 h'], [90 * 60, 'custom 90 min'], [15 * DAY, '15 d']]) {
    const res = await save(world, { label, ttl });
    assert.equal(res.status, 200, label);
    assert.equal(res.body.link.expires, world.now + ttl, label);
  }
  assert.equal((await save(world, { label: 'too short', ttl: 120 })).status, 400);
  assert.equal((await save(world, { label: 'too long', ttl: 366 * DAY })).body.error, 'bad_ttl');
  const old = await save(world, { label: 'old way', days: 3 });
  assert.equal(old.body.link.expires, world.now + 3 * DAY, 'the old days field still works');
});

test('ttl on an edit restarts from now: a link that ended is open again at the same address', async () => {
  const world = await ready();
  const made = (await save(world, { label: 'Short', ttl: 1800 })).body.link;
  world.now += 2 * 3600;
  await world.relogin();
  const listed = (await world.admin('/admin/links')).body.links.find((l) => l.code === made.code);
  assert.equal(listed.state, 'expired');
  const reopened = await save(world, { orig: made.code, ttl: 3 * DAY });
  assert.equal(reopened.body.link.code, made.code);
  assert.equal(reopened.body.link.state, 'ready');
  assert.equal(reopened.body.link.expires, world.now + 3 * DAY);
});

test('extend: adds time to the end of an open link, and to now for a link that already ended', async () => {
  const world = await ready();
  const made = (await save(world, { label: 'Open', ttl: DAY })).body.link;
  const end = made.expires;
  const more = await save(world, { orig: made.code, extend: 3600 });
  assert.equal(more.body.link.expires, end + 3600, 'added to the current end, not to now');
  world.now += 2 * DAY;
  await world.relogin();
  const again = await save(world, { orig: made.code, extend: 7 * DAY });
  assert.equal(again.body.link.expires, world.now + 7 * DAY, 'an ended link is reopened from now');
  assert.equal(again.body.link.state, 'ready');
});

test('extend: never past 365 days from now, never on a new link, never together with ttl', async () => {
  const world = await ready();
  const made = (await save(world, { label: 'Long', ttl: 300 * DAY })).body.link;
  const tooFar = await save(world, { orig: made.code, extend: 70 * DAY });
  assert.equal(tooFar.status, 400);
  assert.equal(tooFar.body.error, 'bad_ttl');
  const kept = (await world.admin('/admin/links')).body.links.find((l) => l.code === made.code);
  assert.equal(kept.expires, made.expires, 'a refused extend changes nothing');
  assert.equal((await save(world, { label: 'new', extend: 3600 })).status, 400);
  assert.equal((await save(world, { orig: made.code, extend: 3600, ttl: 3600 })).status, 400);
});

test('v1.3.1: the owner decides whether senders can close the note, and a status change returns the link', async () => {
  const world = await ready();
  const made = await save(world, { ttl: 3600, note: 'Hello' });
  assert.equal(made.body.link.noteClose, true, 'closable unless said otherwise');
  const code = made.body.link.code;
  const edited = await save(world, { orig: code, noteClose: false });
  assert.equal(edited.body.link.noteClose, false);
  assert.equal((await info(world, code)).body.noteClose, false);
  assert.equal((await save(world, { orig: code, noteClose: 'no' })).status, 400);
  const paused = await world.admin('/admin/links/status', { code, status: 'p' });
  assert.equal(paused.body.link.status, 'p');
  assert.equal(paused.body.link.code, code);
});
