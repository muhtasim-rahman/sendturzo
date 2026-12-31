/*
 * Purpose: tests of the Drive connection: the encrypted refresh token, the consent address, the callback and its signed state, the
 *   status with the quota, saving the main folder (verified with Drive), the Picker token, creating a folder, and disconnecting.
 * Added: v1.2.0
 * Notes: Google is a fake (helpers/fake-drive.mjs); the Worker, its router and the fake database are the real code paths.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { driveWorld, connectDrive, readyDrive, DRIVE_ENV } from './helpers/drive-setup.mjs';
import { MAIN_FOLDER } from './helpers/fake-drive.mjs';
import { sealToken, openToken } from '../worker/src/token-crypto.js';
import { resetDriveCaches } from '../worker/src/drive-api.js';
import { SITE } from './helpers/fakes.mjs';

const KEY = DRIVE_ENV.TOKEN_KEY;

test('token crypto: round trip, a fresh IV every time, and nothing opens it except the same key and context', async () => {
  const a = await sealToken(KEY, 'refresh-token-1', 'drv:abc');
  const b = await sealToken(KEY, 'refresh-token-1', 'drv:abc');
  assert.notEqual(a, b);
  assert.ok(!a.includes('refresh-token-1'));
  assert.equal(await openToken(KEY, a, 'drv:abc'), 'refresh-token-1');
  assert.equal(await openToken(`${KEY}x`, a, 'drv:abc'), null);
  assert.equal(await openToken(KEY, a, 'drv:other'), null);
  const [v, iv, body] = a.split('.');
  const flipped = `${v}.${iv}.${body.slice(0, -2)}${body.endsWith('AA') ? 'BB' : 'AA'}`;
  assert.equal(await openToken(KEY, flipped, 'drv:abc'), null);
  for (const junk of ['', 'v1', 'v2.a.b', 'v1.a.b', `${a}.extra`, null, undefined, 42]) assert.equal(await openToken(KEY, junk, 'drv:abc'), null);
});

test('not configured: status names the missing variables, the rest say drive_not_configured, strangers get 401', async () => {
  const world = await driveWorld({ env: {}, without: [] });
  const status = await world.admin('/admin/drive');
  assert.equal(status.status, 200);
  assert.deepEqual(status.body, { ok: true, configured: false, missing: ['GOOGLE_CLIENT_SECRET', 'TOKEN_KEY'] });
  for (const path of ['/admin/drive/connect', '/admin/drive/picker', '/admin/drive/folder', '/admin/drive/newfolder']) {
    const res = await world.admin(path, { id: MAIN_FOLDER });
    assert.equal(res.status, 409, path);
    assert.equal(res.body.error, 'drive_not_configured');
  }
  const weak = await driveWorld({ env: { GOOGLE_CLIENT_SECRET: 'x', TOKEN_KEY: 'short' } });
  assert.deepEqual((await weak.admin('/admin/drive')).body.missing, ['TOKEN_KEY too short']);
  const open = await driveWorld();
  for (const path of ['/admin/drive', '/admin/drive/connect', '/admin/drive/disconnect', '/admin/drive/picker', '/admin/drive/folder', '/admin/drive/newfolder']) {
    const body = { id: MAIN_FOLDER };
    assert.equal((await open.call(path, { body })).status, 401, path);
    assert.equal((await open.call(path, { body, bearer: 'nope' })).status, 401, path);
    assert.equal((await open.call(path, { body, bearer: open.owner, origin: null })).status, 403, path);
  }
});

test('connect: the consent address asks for drive.file offline, with the Worker callback and a signed state', async () => {
  const world = await driveWorld();
  const res = await world.admin('/admin/drive/connect');
  assert.equal(res.status, 200);
  const url = new URL(res.body.url);
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  const p = url.searchParams;
  assert.equal(p.get('response_type'), 'code');
  assert.equal(p.get('access_type'), 'offline');
  assert.equal(p.get('prompt'), 'consent select_account');
  assert.equal(p.get('redirect_uri'), 'https://worker.example/admin/drive/callback');
  assert.equal(p.get('scope'), 'openid email https://www.googleapis.com/auth/drive.file');
  assert.ok(p.get('state').split('.').length === 2);
  assert.ok(!res.text.includes(DRIVE_ENV.GOOGLE_CLIENT_SECRET));
});

test('callback: the refresh token is stored sealed, never in the clear; only a masked email is kept', async () => {
  const world = await driveWorld();
  const back = await connectDrive(world);
  assert.equal(back.status, 302);
  assert.equal(back.headers.get('Location'), `${SITE}/admin#drive=ok`);
  assert.equal(back.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(world.drive.seen[0], { redirect: 'https://worker.example/admin/drive/callback', secret: DRIVE_ENV.GOOGLE_CLIENT_SECRET, id: world.env.GOOGLE_CLIENT_ID });
  const raw = JSON.stringify(world.rtdb.data);
  assert.ok(!raw.includes('refresh-token-1') && !raw.includes('drive.owner@example.com'));
  const [id] = Object.keys(world.rtdb.getAt('drv'));
  const record = world.rtdb.getAt(`drv/${id}`);
  assert.equal(record.em, 'd***@example.com');
  assert.equal(await openToken(KEY, record.rt, `drv:${id}`), 'refresh-token-1');
  assert.equal(await openToken(KEY, record.rt, 'drv:other'), null);
  assert.equal(world.rtdb.getAt('cfg/drive/a'), id);
});

test('callback: forged, expired, reused-for-another-admin or empty state is refused and stores nothing', async () => {
  const world = await driveWorld();
  const start = await world.admin('/admin/drive/connect');
  const state = new URL(start.body.url).searchParams.get('state');
  const get = (qs) => world.call(`/admin/drive/callback?${qs}`, { method: 'GET', origin: null });
  for (const qs of ['code=good-code', 'code=good-code&state=', `code=good-code&state=${state.slice(0, -3)}abc`, 'code=good-code&state=a.b']) {
    const res = await get(qs);
    assert.equal(res.status, 302, qs);
    assert.equal(res.headers.get('Location'), `${SITE}/admin#drive=fail`, qs);
  }
  world.now += 601; // the state lasts 10 minutes
  assert.equal((await get(`code=good-code&state=${encodeURIComponent(state)}`)).headers.get('Location'), `${SITE}/admin#drive=fail`);
  assert.equal(world.rtdb.getAt('drv'), null);
  // a state for an admin who has since signed out everywhere is dead too
  await world.relogin();
  const fresh = await world.admin('/admin/drive/connect');
  const state2 = new URL(fresh.body.url).searchParams.get('state');
  world.now += 5;
  await world.admin('/admin/revoke');
  assert.equal((await get(`code=good-code&state=${encodeURIComponent(state2)}`)).headers.get('Location'), `${SITE}/admin#drive=fail`);
  assert.equal(world.rtdb.getAt('drv'), null);
});

test('callback: a refused consent, a bad code and a missing refresh token each end back at /admin/ with a short word', async () => {
  const world = await driveWorld();
  const stateOf = async () => new URL((await world.admin('/admin/drive/connect')).body.url).searchParams.get('state');
  const get = async (qs) => (await world.call(`/admin/drive/callback?${qs}`, { method: 'GET', origin: null })).headers.get('Location');
  assert.equal(await get(`error=access_denied&state=${encodeURIComponent(await stateOf())}`), `${SITE}/admin#drive=denied`);
  assert.equal(await get(`code=bad-code&state=${encodeURIComponent(await stateOf())}`), `${SITE}/admin#drive=fail`);
  world.drive.refresh = undefined; // Google answered without a refresh token
  assert.equal(await get(`code=good-code&state=${encodeURIComponent(await stateOf())}`), `${SITE}/admin#drive=fail`);
  assert.equal(world.rtdb.getAt('drv'), null);
});

test('status: connected account, quota and no folder yet; a revoked token asks to reconnect; Google down says unavailable', async () => {
  const world = await driveWorld();
  assert.deepEqual((await world.admin('/admin/drive')).body, { ok: true, configured: true, connected: false, picker: true, defaultFolder: true, accounts: [] });
  await connectDrive(world);
  const status = (await world.admin('/admin/drive')).body;
  assert.equal(status.connected, true);
  assert.equal(status.email, 'd***@example.com');
  assert.deepEqual(status.quota, { limit: 16106127360, usage: 1073741824 });
  assert.equal(status.folder, null);
  assert.ok(!JSON.stringify(status).includes('refresh'));
  world.drive.killRefresh();
  world.now += 4000; // the cached access token has run out
  await world.relogin();
  const dead = (await world.admin('/admin/drive')).body;
  assert.equal(dead.reconnect, true);
  assert.equal(dead.quota, undefined);
  world.drive.revoked = false;
  world.drive.down = true;
  resetDriveCaches();
  await world.relogin();
  assert.equal((await world.admin('/admin/drive')).body.unavailable, true);
});

test('access token: made once and reused until it is nearly out', async () => {
  const world = await driveWorld();
  await connectDrive(world);
  await world.admin('/admin/drive');
  await world.admin('/admin/drive');
  assert.equal(world.drive.refreshCalls, 1);
  world.now += 3600;
  await world.relogin();
  await world.admin('/admin/drive');
  assert.equal(world.drive.refreshCalls, 2);
});

test('folder: only a folder the app may use is saved; it is the default only when asked, and nothing is made inside it', async () => {
  const world = await driveWorld();
  assert.equal((await world.admin('/admin/drive/folder', { id: MAIN_FOLDER })).body.error, 'drive_not_connected');
  await connectDrive(world);
  const ok = await world.admin('/admin/drive/folder', { id: MAIN_FOLDER });
  assert.equal(ok.status, 200);
  assert.equal(world.rtdb.getAt('cfg/drive')?.f, undefined, 'v1.4.0: adding a folder does not make it the default');
  assert.equal((await world.admin('/admin/drive')).body.folder, null);
  await world.admin('/admin/drive/folder', { id: MAIN_FOLDER, makeDefault: true });
  assert.deepEqual(ok.body.folder, { id: MAIN_FOLDER, name: 'SendTurzo' });
  const cfg = world.rtdb.getAt('cfg/drive');
  assert.equal(cfg.f, MAIN_FOLDER);
  assert.equal(cfg.d, undefined);
  assert.equal(world.drive.created.length, 0, 'no default-send folder any more');
  assert.deepEqual((await world.admin('/admin/drive')).body.folder, { id: MAIN_FOLDER, name: 'SendTurzo' });

  const bad = async (id) => world.admin('/admin/drive/folder', { id });
  world.drive.folders.set('trashedFolder0000001', { id: 'trashedFolder0000001', name: 't', mimeType: 'application/vnd.google-apps.folder', trashed: true, parents: [], canAddChildren: true });
  world.drive.folders.set('readonlyFolder000001', { id: 'readonlyFolder000001', name: 'r', mimeType: 'application/vnd.google-apps.folder', trashed: false, parents: [], canAddChildren: false });
  world.drive.folders.set('plainFile0000000001', { id: 'plainFile0000000001', name: 'f', mimeType: 'text/plain', trashed: false, parents: [], canAddChildren: true });
  for (const id of ['unknownFolder0000001', 'trashedFolder0000001', 'readonlyFolder000001', 'plainFile0000000001']) {
    const res = await bad(id);
    assert.equal(res.status, 400, id);
    assert.equal(res.body.error, 'folder_unavailable');
  }
  for (const id of ['short', 'has space in it ok1', '../../etc/passwd01', 42, null, undefined]) assert.equal((await bad(id)).status, 400);
  assert.equal(world.rtdb.getAt('cfg/drive/f'), MAIN_FOLDER);
});

test('folder: useDefault uses the folder from DEFAULT_FOLDER_ID, and says folder_unavailable while Drive does not let the app see it', async () => {
  const world = await driveWorld();
  await connectDrive(world);
  const ok = await world.admin('/admin/drive/folder', { useDefault: true });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.folder.id, MAIN_FOLDER);
  const hidden = await driveWorld({ env: { ...DRIVE_ENV, DEFAULT_FOLDER_ID: 'notGrantedFolder0001' } });
  await connectDrive(hidden);
  assert.equal((await hidden.admin('/admin/drive/folder', { useDefault: true })).body.error, 'folder_unavailable');
  const none = await driveWorld({ env: { ...DRIVE_ENV, DEFAULT_FOLDER_ID: '' } });
  await connectDrive(none);
  assert.equal((await none.admin('/admin/drive/folder', { useDefault: true })).status, 400);
  assert.equal((await none.admin('/admin/drive/folder', { useDefault: 'yes' })).status, 400);
});

test('picker: a short Google token and the public keys, only when connected and configured', async () => {
  const world = await driveWorld();
  assert.equal((await world.admin('/admin/drive/picker')).body.error, 'drive_not_connected');
  await connectDrive(world);
  const res = await world.admin('/admin/drive/picker');
  assert.equal(res.status, 200);
  assert.equal(res.body.token, world.drive.token);
  assert.equal(res.body.apiKey, DRIVE_ENV.PICKER_API_KEY);
  assert.equal(res.body.appId, world.env.GOOGLE_CLIENT_ID.split('-')[0]);
  assert.equal(res.body.startIn, MAIN_FOLDER);
  assert.ok(!res.text.includes('refresh-token-1') && !res.text.includes(DRIVE_ENV.GOOGLE_CLIENT_SECRET) && !res.text.includes(KEY));
  const noKey = await driveWorld({ env: { ...DRIVE_ENV, PICKER_API_KEY: '' } });
  await connectDrive(noKey);
  assert.equal((await noKey.admin('/admin/drive/picker')).body.error, 'picker_not_configured');
  assert.equal((await noKey.admin('/admin/drive')).body.picker, false);
});

test('new folder: the name the owner typed, at the top of My Drive, the default only when ticked', async () => {
  const world = await driveWorld();
  await connectDrive(world);
  const res = await world.admin('/admin/drive/newfolder', { name: 'Eid photos', makeDefault: true });
  assert.equal(res.status, 200);
  assert.equal(res.body.folder.name, 'Eid photos');
  assert.equal(res.body.reused, false);
  const cfg = world.rtdb.getAt('cfg/drive');
  assert.equal(cfg.f, res.body.folder.id, 'it became the main folder');
  assert.deepEqual(world.drive.folders.get(cfg.f).parents, ['root']);
  const plain = await world.admin('/admin/drive/newfolder', { name: 'Not the default' });
  assert.equal(plain.status, 200);
  assert.equal(world.rtdb.getAt('cfg/drive').f, cfg.f);
});

test('new folder: no name, no folder: the old "SendTurzo at the root every time" is gone', async () => {
  const world = await driveWorld();
  await connectDrive(world);
  assert.equal((await world.admin('/admin/drive/newfolder')).status, 400);
  assert.equal((await world.admin('/admin/drive/newfolder', {})).status, 400);
  assert.equal(world.rtdb.getAt('cfg/drive')?.f, undefined);
});

test('new folder: names of any script are fine, quotes, slashes and padding are not', async () => {
  const world = await driveWorld();
  await connectDrive(world);
  for (const name of ['ঈদের ছবি', 'Reports (2026) - v2', 'a.b_c-d']) {
    const res = await world.admin('/admin/drive/newfolder', { name, makeMain: false });
    assert.equal(res.status, 200, name);
    assert.equal(res.body.folder.name, name);
  }
  for (const name of ["it's", 'a/b', 'a\\b', ' lead', 'trail ', '', '.', '..', 'x'.repeat(61), 42, null, '<b>', 'a\nb']) {
    assert.equal((await world.admin('/admin/drive/newfolder', { name })).status, 400, JSON.stringify(name));
  }
});

test('new folder: inside a folder picked in Google Picker; a folder that cannot be used is refused', async () => {
  const world = await driveWorld();
  await readyDrive(world);
  const parent = world.rtdb.getAt('cfg/drive').f;
  const res = await world.admin('/admin/drive/newfolder', { name: 'Reports', parentId: parent, makeMain: false });
  assert.equal(res.status, 200);
  assert.deepEqual(world.drive.folders.get(res.body.folder.id).parents, [parent]);
  assert.equal(world.rtdb.getAt('cfg/drive').f, parent, 'makeMain false leaves the main folder alone');
  assert.equal((await world.admin('/admin/drive/newfolder', { name: 'Nope', parentId: 'doesNotExist123' })).status, 400);
  assert.equal((await world.admin('/admin/drive/newfolder', { name: 'Nope', parentId: 'bad id' })).status, 400);
});

test('new folder: the same name in the same place is reused, never duplicated', async () => {
  const world = await driveWorld();
  await connectDrive(world);
  const first = await world.admin('/admin/drive/newfolder', { name: 'Archive', makeMain: false });
  const again = await world.admin('/admin/drive/newfolder', { name: 'Archive', makeMain: false });
  assert.equal(again.body.folder.id, first.body.folder.id);
  assert.equal(again.body.reused, true);
});

test('disconnect: Google is told to forget the token and every trace is removed', async () => {
  const world = await driveWorld();
  await readyDrive(world);
  assert.equal((await world.admin('/admin/drive/disconnect')).status, 200);
  assert.equal(world.drive.revoked, true);
  assert.equal(world.rtdb.getAt('drv'), null);
  assert.equal(world.rtdb.getAt('cfg/drive'), null);
  assert.equal((await world.admin('/admin/drive')).body.connected, false);
  assert.equal((await world.admin('/admin/drive/disconnect')).status, 200, 'disconnecting twice is harmless');
});

test('reconnect: the same account keeps its folders, another account is added beside it and the default stays', async () => {
  const world = await driveWorld();
  await readyDrive(world);
  await connectDrive(world);
  assert.equal(world.rtdb.getAt('cfg/drive/f'), MAIN_FOLDER);
  const first = world.rtdb.getAt('cfg/drive/a');
  world.drive.sub = '200000000000000000099';
  await connectDrive(world);
  assert.equal(world.rtdb.getAt('cfg/drive/f'), MAIN_FOLDER);
  assert.equal(world.rtdb.getAt('cfg/drive/a'), first);
  assert.equal(Object.keys(world.rtdb.getAt('drv')).length, 2);
  const status = (await world.admin('/admin/drive')).body;
  assert.equal(status.accounts.length, 2);
  assert.deepEqual(status.accounts.map((a) => a.isDefault), [true, false]);
  assert.equal(status.accounts[0].folders[0].id, MAIN_FOLDER);
});
test('drive routes: refused-too-often addresses are slowed down', async () => {
  const world = await driveWorld();
  let last;
  for (let i = 0; i < 31; i++) last = await world.admin('/admin/drive', {}, { ip: '198.51.100.77' });
  assert.equal(last.status, 429);
  assert.ok(last.body.retryAfter > 0);
});

test('drive routes: with the admin secrets missing they are plain 404s and touch nothing', async () => {
  const { makeWorld } = await import('./helpers/fakes.mjs');
  const world = await makeWorld({ overrides: DRIVE_ENV, without: ['SESSION_KEY'] });
  for (const path of ['/admin/drive', '/admin/drive/connect', '/admin/drive/disconnect', '/admin/drive/picker', '/admin/drive/folder', '/admin/drive/newfolder']) assert.equal((await world.call(path, { body: { id: MAIN_FOLDER } })).status, 404, path);
  assert.equal((await world.call('/admin/drive/callback?code=x&state=y', { method: 'GET', origin: null })).status, 404);
  assert.equal(world.rtdb.requests, 0);
});
