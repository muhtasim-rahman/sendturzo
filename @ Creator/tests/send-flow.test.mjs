/*
 * Purpose: tests of the sender's routes end to end against the fake Drive and fake database: passcode, start, folder, files, limits,
 *   closed links, integrity, finishing, and what is (and is not) stored.
 * Added: v1.3.0
 * Notes: the bytes themselves never pass through the Worker, so a test "uploads" with `drive.complete(session)`, which makes the file the
 *   real Drive would hold after the browser sent every chunk.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { driveWorld, readyDrive } from './helpers/drive-setup.mjs';
import { MAIN_FOLDER } from './helpers/fake-drive.mjs';
import { SITE } from './helpers/fakes.mjs';
import { sendFolderName } from '../worker/src/sends.js';

async function ready(options) {
  const world = await driveWorld(options);
  await readyDrive(world);
  return world;
}
const post = (world, path, body, extra = {}) => world.call(path, { body, ...extra });
const makeLink = async (world, fields = {}) => (await world.admin('/admin/links/save', { ttl: 86400, ...fields })).body.link;
const begin = (world, link, extra = {}, call = {}) => post(world, '/send/start', { code: link.code, name: 'Rahim', message: 'Hello', device: { pl: 'Win32', sw: 1280, sh: 720, ln: ['en'], tz: 'Asia/Dhaka', cn: '4g' }, ...extra }, call);
const addFile = (world, token, extra = {}) => post(world, '/file/start', { token, name: 'photo.jpg', size: 1000, type: 'image/jpeg', modified: 1_700_000_000_000, ...extra });

test('a full send: start, folder, file session, done, end, and what is recorded', async () => {
  const world = await ready();
  const link = await makeLink(world);
  const start = await begin(world, link, {}, { cf: { country: 'BD', region: 'Rangpur', city: 'Saidpur', asOrganization: 'Net', timezone: 'Asia/Dhaka', latitude: '25.7', postalCode: '5310' }, ua: 'TestAgent/1.0' });
  assert.equal(start.status, 200, JSON.stringify(start.body));
  assert.deepEqual(start.body.limits, { fileSize: 0, files: 100, total: 20 * 1024 ** 3 });
  assert.equal(start.body.chunk, 8 * 1024 * 1024);
  const folderName = sendFolderName('Rahim', world.now, undefined);
  const made = [...world.drive.folders.values()].find((f) => f.name === folderName);
  assert.ok(made, 'a folder for this send was made');
  assert.deepEqual(made.parents, [world.rtdb.getAt('cfg/drive/f')], 'inside the default folder');

  const file = await addFile(world, start.body.token);
  assert.equal(file.status, 200, JSON.stringify(file.body));
  const session = world.drive.sessions.get(file.body.session);
  assert.deepEqual({ name: session.name, parents: session.parents, size: session.size, mime: session.mime, origin: session.origin }, { name: 'photo.jpg', parents: [made.id], size: 1000, mime: 'image/jpeg', origin: SITE }, "the sender's Origin is forwarded to Drive");
  assert.equal(session.modified, new Date(1_700_000_000_000).toISOString());

  const id = world.drive.complete(file.body.session);
  assert.equal((await post(world, '/file/done', { token: start.body.token, key: file.body.key, id })).status, 200);
  const end = await post(world, '/send/end', { token: start.body.token });
  assert.deepEqual(end.body, { ok: true, files: 1, bytes: 1000 });

  const sid = Object.keys(world.rtdb.getAt(`snd/${link.code}`))[0];
  const rec = world.rtdb.getAt(`snd/${link.code}/${sid}`);
  assert.equal(rec.st, 1);
  assert.equal(rec.n, 'Rahim');
  assert.equal(rec.ms, 'Hello');
  assert.equal(rec.fi, made.id);
  assert.deepEqual(rec.g, { c: 'BD', r: 'Rangpur', y: 'Saidpur', o: 'Net', z: 'Asia/Dhaka' });
  assert.deepEqual(rec.d, { pl: 'Win32', sw: 1280, sh: 720, ln: 'en', tz: 'Asia/Dhaka', cn: '4g', ua: 'TestAgent/1.0' });
  assert.equal(rec.ip, '203.0.113.7');
  assert.equal(rec.f[file.body.key].st, 1);
  assert.equal(rec.f[file.body.key].id, id);
  const dump = JSON.stringify(world.rtdb.getAt('snd'));
  assert.ok(!dump.includes('upload_id') && !dump.includes('latitude') && !dump.includes('5310'), 'no session address, no coordinates, no postal code is stored');
  assert.equal(world.rtdb.getAt(`lnk/${link.code}/sc`), 1, 'the link counts one send');
});

test('a link without a send folder uses its own folder directly; two sends in one minute get _2', async () => {
  const world = await ready();
  const link = await makeLink(world, { subfolder: false });
  const start = await begin(world, link);
  const file = await addFile(world, start.body.token);
  assert.deepEqual(world.drive.sessions.get(file.body.session).parents, [world.rtdb.getAt('cfg/drive/f')]);
  const other = await makeLink(world);
  await begin(world, other);
  await begin(world, other);
  const names = [...world.drive.folders.values()].map((f) => f.name);
  assert.ok(names.includes(sendFolderName('Rahim', world.now, undefined)));
  assert.ok(names.includes(sendFolderName('Rahim', world.now, undefined, 2)));
});

test('routes need the site origin and a good token; other tokens are not send tokens', async () => {
  const world = await ready();
  const link = await makeLink(world);
  assert.equal((await begin(world, link, {}, { origin: null })).status, 403);
  assert.equal((await begin(world, link, {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await addFile(world, 'nope')).status, 401);
  assert.equal((await addFile(world, world.owner)).status, 401, 'an admin session is not a send token');
  assert.equal((await post(world, '/send/status', { token: 'x' })).status, 401);
  assert.equal((await post(world, '/send/start', { code: 'nosuchcode1' })).status, 404);
  assert.equal((await post(world, '/send/start', { code: 5 })).status, 400);
});

test('closed links start nothing: paused, stopped, archived, expired, not yet open, full', async () => {
  const world = await ready();
  const link = await makeLink(world);
  for (const [status, state] of [['p', 'paused'], ['x', 'stopped'], ['r', 'stopped']]) {
    await world.admin('/admin/links/status', { code: link.code, status });
    const res = await begin(world, link);
    assert.equal(res.status, 409, status);
    assert.deepEqual([res.body.error, res.body.state], ['closed', state], 'an archived link looks stopped');
  }
  await world.admin('/admin/links/status', { code: link.code, status: 'a' });
  const later = await makeLink(world, { opensAt: world.now + 3600, ttl: 86400 });
  assert.equal((await begin(world, later)).body.state, 'scheduled');
  const one = await makeLink(world, { maxSends: 1 });
  assert.equal((await begin(world, one)).status, 200);
  assert.equal((await begin(world, one)).body.state, 'full');
  world.now += 2 * 86400;
  assert.equal((await begin(world, link)).body.state, 'expired');
});

test('the send that fills a link can still finish: full stops only new sends', async () => {
  const world = await ready();
  const one = await makeLink(world, { maxSends: 1 });
  const start = await begin(world, one);
  assert.equal(start.status, 200);
  assert.equal((await begin(world, one)).body.state, 'full', 'a second sender is turned away');
  assert.equal((await post(world, '/send/status', { token: start.body.token })).body.state, 'ready', 'the first sender is not');
  const file = await addFile(world, start.body.token);
  assert.equal(file.status, 200, 'and can still add its files');
});

test('Pause reaches a running send: no new file, status says so, finishing is still recorded', async () => {
  const world = await ready();
  const link = await makeLink(world);
  const start = await begin(world, link);
  const first = await addFile(world, start.body.token);
  assert.equal((await post(world, '/send/status', { token: start.body.token })).body.state, 'ready');
  await world.admin('/admin/links/status', { code: link.code, status: 'p' });
  assert.equal((await post(world, '/send/status', { token: start.body.token })).body.state, 'paused');
  const refused = await addFile(world, start.body.token, { name: 'second.jpg' });
  assert.deepEqual([refused.status, refused.body.error, refused.body.state], [409, 'closed', 'paused']);
  const id = world.drive.complete(first.body.session);
  assert.equal((await post(world, '/file/done', { token: start.body.token, key: first.body.key, id })).status, 200, 'what was already sent is still recorded');
  assert.equal((await post(world, '/send/end', { token: start.body.token })).body.files, 1);
  await world.admin('/admin/links/delete', { code: link.code });
  assert.equal((await post(world, '/send/status', { token: start.body.token })).body.state, 'invalid');
});

test('the name and message: required ones are enforced, locked prefills win, text is cleaned', async () => {
  const world = await ready();
  const need = await makeLink(world, { requireName: true, requireMessage: true });
  assert.equal((await begin(world, need, { name: '  ', message: 'x' })).body.error, 'name_required');
  assert.equal((await begin(world, need, { name: 'A', message: '' })).body.error, 'message_required');
  const locked = await makeLink(world, { prefillName: 'Fixed Name', prefillMessage: 'Fixed note', lock: true });
  const res = await begin(world, locked, { name: 'Someone else', message: 'other' });
  assert.equal(res.status, 200);
  const rec = Object.values(world.rtdb.getAt(`snd/${locked.code}`))[0];
  assert.deepEqual([rec.n, rec.ms], ['Fixed Name', 'Fixed note']);
});

test('a passcode link: wrong guesses are counted and slowed, the right one gives a token tied to this passcode', async () => {
  const world = await ready();
  const link = await makeLink(world, { passcode: 'open sesame' });
  assert.equal((await begin(world, link)).body.error, 'passcode_required');
  assert.equal((await begin(world, link, { pass: 'forged' })).status, 403);
  const wrong = await post(world, '/link/pass', { code: link.code, passcode: 'nope' });
  assert.deepEqual([wrong.status, wrong.body.error], [403, 'wrong_passcode']);
  const right = await post(world, '/link/pass', { code: link.code, passcode: 'open sesame' });
  assert.equal(right.status, 200);
  assert.equal((await begin(world, link, { pass: right.body.token })).status, 200);
  const other = await makeLink(world, { passcode: 'another one' });
  assert.equal((await begin(world, other, { pass: right.body.token })).status, 403, 'a token is only good for its own link');
  await world.admin('/admin/links/save', { orig: link.code, passcode: 'changed pass' });
  assert.equal((await begin(world, link, { pass: right.body.token })).status, 403, 'changing the passcode ends every earlier proof');
  const open = await makeLink(world);
  assert.deepEqual((await post(world, '/link/pass', { code: open.code, passcode: 'x' })).body, { ok: true, token: '' });
});

test('too many wrong passcodes slow the guesser down (and only that address and link)', async () => {
  const world = await ready();
  const link = await makeLink(world, { passcode: 'open sesame' });
  let last;
  for (let i = 0; i < 12; i++) last = await post(world, '/link/pass', { code: link.code, passcode: `guess ${i}` });
  assert.equal(last.status, 429);
  assert.ok(Number(last.headers.get('Retry-After')) > 0);
  const elsewhere = await post(world, '/link/pass', { code: link.code, passcode: 'open sesame' }, { ip: '198.51.100.9' });
  assert.equal(elsewhere.status, 200, 'another address is not blocked');
});

test('limits are enforced at every file: size, count, total; a retried file is not counted twice', async () => {
  const world = await ready();
  const link = await makeLink(world, { maxFileSize: 2000, maxFiles: 2, maxTotal: 3000 });
  const start = await begin(world, link);
  const t = start.body.token;
  assert.equal((await addFile(world, t, { size: 2001 })).body.error, 'too_large');
  assert.equal((await addFile(world, t, { size: 0 })).body.error, 'bad_size');
  assert.equal((await addFile(world, t, { size: 'big' })).status, 400);
  const a = await addFile(world, t, { size: 2000 });
  assert.equal(a.status, 200);
  assert.equal((await addFile(world, t, { size: 1500 })).body.error, 'too_big_total');
  const retry = await addFile(world, t, { size: 2000, retryOf: a.body.key });
  assert.equal(retry.status, 200, 'the retry replaces the first try instead of adding to it');
  assert.equal(world.rtdb.getAt(`snd/${link.code}/${Object.keys(world.rtdb.getAt(`snd/${link.code}`))[0]}/f/${a.body.key}/st`), 3);
  assert.equal((await addFile(world, t, { size: 500 })).status, 200);
  assert.equal((await addFile(world, t, { size: 10 })).body.error, 'too_many_files');
  const big = await makeLink(world, { maxFiles: 5 });
  assert.equal((await begin(world, big, { files: 6 })).body.error, 'too_many_files');
});

test('integrity: a file whose size or tag does not match is refused and marked failed', async () => {
  const world = await ready();
  const link = await makeLink(world);
  const start = await begin(world, link);
  const f = await addFile(world, start.body.token, { size: 1000 });
  const short = world.drive.complete(f.body.session, { size: 999 });
  const res = await post(world, '/file/done', { token: start.body.token, key: f.body.key, id: short });
  assert.deepEqual([res.status, res.body.error], [409, 'integrity']);
  const sid = Object.keys(world.rtdb.getAt(`snd/${link.code}`))[0];
  assert.equal(world.rtdb.getAt(`snd/${link.code}/${sid}/f/${f.body.key}/st`), 2);
  const g = await addFile(world, start.body.token, { size: 1000 });
  const wrongTag = world.drive.complete(g.body.session, { tag: 'someone.else' });
  assert.equal((await post(world, '/file/done', { token: start.body.token, key: g.body.key, id: wrongTag })).body.error, 'integrity');
  assert.equal((await post(world, '/file/done', { token: start.body.token, key: 'nokeyhere', id: short })).status, 404);
  assert.equal((await post(world, '/file/done', { token: start.body.token, key: g.body.key, id: 'a/b' })).status, 400);
  const h = await addFile(world, start.body.token, { size: 1000 });
  const good = world.drive.complete(h.body.session);
  assert.equal((await post(world, '/file/done', { token: start.body.token, key: h.body.key, id: good })).status, 200);
  assert.equal((await post(world, '/file/done', { token: start.body.token, key: h.body.key, id: good })).status, 200, 'asking twice is fine');
  const end = await post(world, '/send/end', { token: start.body.token });
  assert.deepEqual([end.body.files, end.body.bytes], [1, 1000]);
  assert.equal((await post(world, '/send/end', { token: start.body.token })).body.files, 1, 'ending twice answers the same');
  assert.equal((await addFile(world, start.body.token)).body.error, 'send_ended');
});

test('a send with no finished file ends as failed, and a Drive outage is reported, not hidden', async () => {
  const world = await ready();
  const link = await makeLink(world);
  const start = await begin(world, link);
  world.drive.downPath = 'upload';
  const down = await addFile(world, start.body.token);
  assert.deepEqual([down.status, down.body.error], [502, 'drive_unavailable']);
  world.drive.downPath = null;
  assert.equal((await post(world, '/send/end', { token: start.body.token })).body.files, 0);
  const sid = Object.keys(world.rtdb.getAt(`snd/${link.code}`))[0];
  assert.equal(world.rtdb.getAt(`snd/${link.code}/${sid}/st`), 2);
});

test('the folder list for the panel: the folders the app can use, sign-in needed', async () => {
  const world = await ready();
  const res = await world.admin('/admin/drive/folders');
  assert.equal(res.status, 200);
  assert.ok(res.body.folders.some((f) => f.id === MAIN_FOLDER && f.name === 'SendTurzo'));
  assert.equal((await post(world, '/admin/drive/folders', {})).status, 401);
});

