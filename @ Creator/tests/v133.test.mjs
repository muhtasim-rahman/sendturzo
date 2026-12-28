/*
 * Purpose: tests for what v1.3.3 added to the Worker: the allow-list switch and Gmail spelling rule, admin photos, Drive accounts limited
 *   to admins, the hourly per-device limit, the passcode lookup, the `auto` language, and that nothing ever deletes anything in Drive.
 * Added: v1.3.3
 * Notes: the same fake Google, database and Drive as the other Worker tests; the clock is moved by `world.now`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PIN } from './helpers/fakes.mjs';
import { OWNER, driveWorld, readyDrive, connectDrive } from './helpers/drive-setup.mjs';
import { canonicalEmail } from '../worker/src/allow.js';
import { hourUse } from '../worker/src/sends.js';

const NEW = { sub: '100000000000000000009', email: 'new.person@gmail.com', name: 'New Person' };
const DEVICE = 'device-aaaaaaaaaaaaaaaa';
const OTHER = 'device-bbbbbbbbbbbbbbbb';

async function ready() {
  const world = await driveWorld();
  await readyDrive(world);
  return world;
}
const make = async (world, extra = {}) => (await world.admin('/admin/links/save', extra)).body.link;
const info = (world, code, did = DEVICE) => world.call(`/link?c=${code}&d=${did}`, { method: 'GET' });
const begin = (world, code, did = DEVICE) => world.call('/send/start', { body: { code, name: 'Rahim', ...(did ? { did } : {}) } });
async function join(world, person, ip = '198.51.100.7') {
  const invite = (await world.admin('/admin/invite')).body.code;
  const login = await world.signIn({ ...person, invite, ip });
  if (login.status !== 200) return login;
  return world.call('/admin/pin', { body: { pre: login.body.pre, pin: PIN }, ip });
}

test('Gmail spelling: dots and +tag name the same account, other domains keep them', () => {
  assert.equal(canonicalEmail('New.Person+x@GoogleMail.com'), 'newperson@gmail.com');
  assert.equal(canonicalEmail('first.last@example.com'), 'first.last@example.com');
});

test('allow list: a dotted Gmail account may join when the list has the plain spelling, and still needs an invite', async () => {
  const world = await ready();
  await world.admin('/admin/allow/add', { email: 'newperson@gmail.com' });
  assert.equal((await world.admin('/admin/allow/toggle', { on: true })).body.on, true);
  assert.equal((await world.signIn({ ...NEW, ip: '198.51.100.8' })).status, 403, 'listed is not the same as invited');
  assert.equal((await join(world, NEW)).status, 200);
});

test('allow list: off keeps the entries and restricts nobody; removing the last entry while on switches it off', async () => {
  const world = await ready();
  await world.admin('/admin/allow/add', { email: 'somebody@example.com' });
  await world.admin('/admin/allow/toggle', { on: true });
  assert.equal((await join(world, NEW)).status, 403);
  const off = (await world.admin('/admin/allow/toggle', { on: false })).body;
  assert.deepEqual([off.on, off.items.length], [false, 2]);
  assert.equal((await join(world, NEW)).status, 200);

  await world.admin('/admin/allow/toggle', { on: true });
  const list = (await world.admin('/admin/allow')).body;
  const mine = list.items.find((i) => i.me);
  assert.equal((await world.admin('/admin/allow/remove', { id: mine.id })).body.error, 'cannot_remove_self');
  for (const item of list.items.filter((i) => !i.me)) await world.admin('/admin/allow/remove', { id: item.id });
  const gone = (await world.admin('/admin/allow/remove', { id: mine.id })).body;
  assert.deepEqual([gone.on, gone.items.length], [false, 0]);
  assert.equal((await world.admin('/admin/allow/add', { email: 'x@example.com' })).body.on, false, 'a new entry does not switch it on');
});

test('allow list: a list saved before v1.3.3 (no switch value) is still enforced', async () => {
  const world = await ready();
  world.rtdb.setAt('allow/abcdefghijklmnopqrstuv', { m: 'ol***d@example.com', c: 1 });
  assert.equal((await world.admin('/admin/allow')).body.on, true);
});

test('admin photo: kept from Google sign-in and listed; another host is dropped', async () => {
  const world = await ready();
  const photo = 'https://lh3.googleusercontent.com/a/abc=s96-c';
  assert.equal((await world.unlock({ ...OWNER, claims: { picture: photo } })).body.me.p, photo);
  await world.relogin();
  assert.equal((await world.admin('/admin/admins')).body.admins[0].p, photo, 'a sign-in without a picture keeps the old one');
  await world.unlock({ ...OWNER, claims: { picture: 'https://evil.example/x.png' } });
  await world.relogin();
  assert.equal((await world.admin('/admin/admins')).body.admins[0].p, photo);
});

test('Drive: only an admin account can be added; the variable lifts that; a known account can always reconnect', async () => {
  const world = await driveWorld();
  world.env.DRIVE_ANY_ACCOUNT = '';
  const back = (res) => res.headers.get('Location').split('#drive=')[1];
  assert.equal(back(await connectDrive(world)), 'notadmin');
  assert.equal(world.rtdb.getAt('drv'), null);
  world.drive.sub = OWNER.sub;
  assert.equal(back(await connectDrive(world)), 'ok');
  world.drive.sub = '300000000000000000001';
  assert.equal(back(await connectDrive(world)), 'notadmin');
  world.env.DRIVE_ANY_ACCOUNT = 'true';
  assert.equal(back(await connectDrive(world)), 'ok');
  world.env.DRIVE_ANY_ACCOUNT = '';
  assert.equal(back(await connectDrive(world)), 'ok', 'reconnecting an account that is already there');
});

test('hourly limit: 10 by default, the link may set another, a full device waits and another device may still send', async () => {
  assert.deepEqual(hourUse({ a: 100, b: 3000, c: 3700 }, 3800, 2), { used: 2, again: 6600 });
  const world = await ready();
  assert.equal((await make(world, { code: 'default-one' })).maxPerHour, 10);
  const link = await make(world, { code: 'two-an-hour', maxPerHour: 2 });
  assert.equal((await begin(world, link.code)).body.again, true);
  assert.equal((await begin(world, link.code)).body.again, false);
  const view = (await info(world, link.code)).body;
  assert.equal(view.state, 'device_wait');
  assert.equal(view.again, world.now + 3600);
  const refused = await begin(world, link.code);
  assert.deepEqual([refused.status, refused.body.state, refused.body.retryAfter], [409, 'device_wait', 3600]);
  assert.equal((await begin(world, link.code, OTHER)).status, 200);
  world.now += 3601;
  assert.equal((await info(world, link.code)).body.state, 'ready');
  assert.equal((await begin(world, link.code)).status, 200);
  assert.equal(Object.keys(world.rtdb.getAt(`dvh/${link.code}`)).length, 2);
});

test('hourly limit: 0 means none', async () => {
  const world = await ready();
  const link = await make(world, { code: 'no-hour', maxPerHour: 0 });
  for (let i = 0; i < 12; i++) {
    world.now += 60; // one send folder name per minute
    assert.equal((await begin(world, link.code)).status, 200);
  }
  assert.equal(world.rtdb.getAt(`dvh/${link.code}`), null);
});

test('passcode: the admin can look it up, it is sealed in the database, and clearing removes it', async () => {
  const world = await ready();
  const link = await make(world, { code: 'locked-one', passcode: 'open-sesame' });
  assert.equal(link.passcodeViewable, true);
  assert.ok(!JSON.stringify(world.rtdb.getAt('lnk')).includes('open-sesame'));
  assert.equal((await world.admin('/admin/links/passcode', { code: link.code })).body.passcode, 'open-sesame');
  const moved = (await world.admin('/admin/links/save', { orig: link.code, code: 'locked-two' })).body.link;
  assert.equal((await world.admin('/admin/links/passcode', { code: moved.code })).body.passcode, 'open-sesame', 'still opens after a new address');
  assert.equal((await world.call('/admin/links/passcode', { body: { code: moved.code } })).status, 401);
  const cleared = (await world.admin('/admin/links/save', { orig: moved.code, passcode: null })).body.link;
  assert.deepEqual([cleared.passcode, cleared.passcodeViewable], [false, false]);
  assert.equal((await world.admin('/admin/links/passcode', { code: moved.code })).body.passcode, null);
});

test('language: auto is stored and told to the sender page', async () => {
  const world = await ready();
  const link = await make(world, { code: 'auto-lang', language: 'auto' });
  assert.equal(link.language, 'auto');
  assert.equal((await info(world, link.code)).body.language, 'auto');
});

test('statistics: the period just before is totalled too', async () => {
  const world = await ready();
  const link = await make(world, { code: 'stat-prev' });
  await begin(world, link.code);
  world.now += 8 * 86400;
  await world.relogin();
  const res = (await world.admin('/admin/stats', { days: 7 })).body;
  assert.deepEqual([res.totals.sends, res.previous.sends], [0, 1]);
});

test('Drive: no code path deletes or trashes anything', () => {
  const dir = new URL('../worker/src/', import.meta.url);
  for (const name of fs.readdirSync(dir).filter((f) => /^(drive|routes-admin-drive|routes-send)/.test(f))) {
    const code = fs.readFileSync(new URL(name, dir), 'utf8');
    assert.ok(!/method:\s*['"](DELETE|PATCH)['"]/.test(code), `${name} has a DELETE or PATCH call`);
    assert.ok(!/trashed:\s*true|emptyTrash/.test(code), `${name} trashes something`);
  }
});
