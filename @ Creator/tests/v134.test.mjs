/*
 * Purpose: tests for the Worker rules of v1.3.4: the invite list and lifetimes, the 10 minutes for a first PIN, folders that only
 *   active links hold on to, restoring into a folder that is gone, the folder list after a reconnect, and why a send was the last.
 * Added: v1.3.4
 * Notes: every step runs through the real routes against the fake Google and database.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { driveWorld, connectDrive, readyDrive, OWNER } from './helpers/drive-setup.mjs';
import { MAIN_FOLDER } from './helpers/fake-drive.mjs';
import { PIN } from './helpers/fakes.mjs';

const ready = async () => {
  const world = await driveWorld();
  await readyDrive(world);
  return world;
};
const make = async (world, more = {}) => (await world.admin('/admin/links/save', { ttl: 3600, ...more })).body.link;
const begin = (world, code) => world.call('/send/start', { body: { code, pass: '', name: 'A', message: '', files: 1, bytes: 5, did: 'd'.repeat(22), device: {} } });
const own = async (world) => {
  const account = world.rtdb.getAt('cfg/drive/a');
  const folder = (await world.admin('/admin/drive/newfolder', { name: 'Own', account, makeDefault: false })).body.folder;
  return { account, folder };
};

test('invites: a chosen lifetime, a list by the last four characters, and revoke', async () => {
  const world = await ready();
  assert.equal((await world.admin('/admin/invite', { ttl: 7 })).status, 400);
  const made = (await world.admin('/admin/invite', { ttl: 300 })).body;
  assert.equal(made.exp, world.now + 300);
  const [row] = (await world.admin('/admin/invites')).body.invites;
  assert.equal(row.hint, made.code.slice(-4));
  assert.equal(row.mine, true);
  assert.ok(!JSON.stringify(world.rtdb.data).includes(made.code.replace(/-/g, '')), 'the code itself is stored nowhere');
  assert.equal((await world.admin('/admin/invites/remove', { id: row.id })).status, 200);
  assert.deepEqual((await world.admin('/admin/invites')).body.invites, []);
  assert.equal((await world.signIn({ sub: '100000000000000000009', email: 'n@example.com', invite: made.code })).status, 403);
});

test('invite sign-up: the PIN has to follow within 10 minutes, and nothing is left behind', async () => {
  const world = await ready();
  const made = (await world.admin('/admin/invite', { ttl: 86400 })).body;
  const who = { sub: '100000000000000000009', email: 'n@example.com', invite: made.code };
  const login = await world.signIn(who);
  assert.equal(login.body.exp, world.now + 600);
  world.now += 601;
  assert.equal((await world.call('/admin/pin', { body: { pre: login.body.pre, pin: PIN } })).status, 401);
  assert.equal(world.rtdb.getAt(`adm/${who.sub}`), null);
});

test('folders: only an active link holds a folder or an account', async () => {
  const world = await ready();
  const { account, folder } = await own(world);
  const link = await make(world, { folder: folder.id, account });
  const gone = await world.admin('/admin/drive/folder/remove', { account, id: folder.id });
  assert.deepEqual([gone.status, gone.body.error, gone.body.count], [409, 'folder_in_use', 1]);
  await world.admin('/admin/links/status', { code: link.code, status: 'r' });
  assert.equal((await world.admin('/admin/drive/folder/remove', { account, id: folder.id })).status, 200);
  // restoring needs a folder that is still there
  const back = await world.admin('/admin/links/status', { code: link.code, status: 'a' });
  assert.deepEqual([back.status, back.body.error], [409, 'folder_gone']);
  const moved = await world.admin('/admin/links/status', { code: link.code, status: 'a', folder: MAIN_FOLDER, account });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(moved.body.link.folder.id, MAIN_FOLDER);
});

test('bin: a link whose folder is gone stays until a new folder is chosen', async () => {
  const world = await ready();
  const { account, folder } = await own(world);
  const link = await make(world, { folder: folder.id, account });
  await world.admin('/admin/links/delete', { code: link.code });
  world.drive.folders.get(folder.id).trashed = true;
  const id = (await world.admin('/admin/bin')).body.items[0].id;
  assert.equal((await world.admin('/admin/bin/restore', { id })).body.error, 'folder_gone');
  const all = (await world.admin('/admin/bin/restore', { all: true })).body;
  assert.deepEqual([all.restored, all.blocked.length], [0, 1]);
  const done = await world.admin('/admin/bin/restore', { id, folder: '' });
  assert.equal(done.body.restored, 1);
  assert.equal(world.rtdb.getAt(`lnk/${link.code}/f`), '');
});

test('time ended: reopening checks the folder too', async () => {
  const world = await ready();
  const { account, folder } = await own(world);
  const link = await make(world, { folder: folder.id, account, ttl: 300 });
  world.now += 400;
  await world.relogin();
  await world.admin('/admin/drive/folder/remove', { account, id: folder.id });
  assert.equal((await world.admin('/admin/links/save', { orig: link.code, extend: 3600 })).body.error, 'folder_gone');
  assert.equal((await world.admin('/admin/links/save', { orig: link.code, extend: 3600, folder: '' })).status, 200);
});

test('disconnect keeps the folder list and the default, and both come back with the account', async () => {
  const world = await ready();
  const { account } = await own(world);
  const before = world.rtdb.getAt('cfg/drive');
  assert.equal((await world.admin('/admin/drive/disconnect', { account })).status, 200);
  assert.equal(world.rtdb.getAt('cfg/drive'), null);
  assert.equal(Object.keys(world.rtdb.getAt(`fol/${account}`)).length, 2);
  await connectDrive(world);
  assert.deepEqual(world.rtdb.getAt('cfg/drive'), before);
  const shown = (await world.admin('/admin/drive')).body.accounts[0];
  assert.equal(shown.folders.length, 2);
  assert.equal(shown.folders.filter((f) => f.isDefault).length, 1);
});

test('send: the last allowed send says why', async () => {
  const world = await ready();
  const once = await make(world, { code: 'only-once', sendAgain: false });
  assert.deepEqual([(await begin(world, once.code)).body].map((b) => [b.again, b.why, b.wait]), [[false, 'once', 0]]);
  const hourly = await make(world, { code: 'one-an-hour', maxPerHour: 1 });
  const res = (await begin(world, hourly.code)).body;
  assert.deepEqual([res.again, res.why, res.wait], [false, 'hour', 3600]);
  const full = await make(world, { code: 'one-total', maxSends: 1, maxPerHour: 0 });
  world.now += 61;
  assert.equal((await begin(world, full.code)).body.why, 'full');
  assert.equal(OWNER.sub.length > 0, true);
});
