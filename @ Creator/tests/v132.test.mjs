/*
 * Purpose: tests of what v1.3.2 added to the Worker: the bin, most sends per device, the statistics, the email allow-list, several Drive
 *   accounts with folder lists, and the secret address in the invite answer.
 * Added: v1.3.2
 * Notes: Drive and the database are the fakes of helpers/; everything runs through the real routes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { connectDrive, driveWorld, readyDrive, OWNER } from './helpers/drive-setup.mjs';
import { MAIN_FOLDER } from './helpers/fake-drive.mjs';
import { DOOR_PATH, PIN } from './helpers/fakes.mjs';
import { dayRange } from '../worker/src/routes-admin-stats.js';
import { maskAllowed, normalizeEmail } from '../worker/src/allow.js';

const DAY = 86400;
const DEVICE = 'device-aaaaaaaaaaaaaaaa';
const OTHER = 'device-bbbbbbbbbbbbbbbb';
async function ready(options) {
  const world = await driveWorld(options);
  await readyDrive(world);
  return world;
}
const make = async (world, fields = {}) => (await world.admin('/admin/links/save', { ttl: DAY, ...fields })).body.link;
const info = (world, code, query = '') => world.call(`/link?c=${code}${query}`, { method: 'GET', origin: null });
const begin = (world, code, did = DEVICE, extra = {}) => world.call('/send/start', { body: { code, name: 'Rahim', did, ...extra } });
async function sendOne(world, code, did = DEVICE) {
  const start = await begin(world, code, did);
  const file = await world.call('/file/start', { body: { token: start.body.token, name: 'a.bin', size: 500 } });
  const id = world.drive.complete(file.body.session);
  await world.call('/file/done', { body: { token: start.body.token, key: file.body.key, id } });
  await world.call('/send/end', { body: { token: start.body.token } });
  return start;
}

test('bin: delete moves the link there, restore brings it back, a taken address gets a new one, 28 days ends it', async () => {
  const world = await ready();
  const a = await make(world, { code: 'alpha', label: 'First' });
  await sendOne(world, a.code);
  assert.equal((await world.admin('/admin/links/delete', { code: 'alpha' })).status, 200);
  assert.equal(world.rtdb.getAt('lnk/alpha'), null);
  assert.equal((await info(world, 'alpha')).status, 404);
  let bin = (await world.admin('/admin/bin')).body;
  assert.equal(bin.items.length, 1);
  assert.deepEqual([bin.items[0].code, bin.items[0].label, bin.keepDays], ['alpha', 'First', 28]);
  assert.equal((await world.admin('/admin/links')).body.binned, 1);

  await make(world, { code: 'alpha' });
  const back = (await world.admin('/admin/bin/restore', { id: bin.items[0].id })).body;
  assert.equal(back.restored, 1);
  assert.equal(back.renamed.length, 1);
  assert.equal(world.rtdb.getAt(`lnk/${back.renamed[0].to}/t`), 'First');
  assert.equal((await world.admin('/admin/bin')).body.items.length, 0);

  await world.admin('/admin/links/delete', { code: back.renamed[0].to });
  world.now += 28 * DAY;
  await world.relogin();
  assert.equal((await world.admin('/admin/bin')).body.items.length, 0, 'gone after 28 days');
});

test('bin: removing for good keeps what was sent (v1.4.1) and drops the counts of an address nothing uses; "all" needs no id', async () => {
  const world = await ready();
  await make(world, { code: 'beta' });
  await sendOne(world, 'beta');
  await make(world, { code: 'gamma' });
  await world.admin('/admin/links/delete', { code: 'beta' });
  await world.admin('/admin/links/delete', { code: 'gamma' });
  assert.ok(world.rtdb.getAt('snd/beta'));
  assert.equal((await world.admin('/admin/bin/delete', {})).status, 400);
  const res = (await world.admin('/admin/bin/delete', { all: true })).body;
  assert.equal(res.removed, 2);
  assert.ok(world.rtdb.getAt('snd/beta'));
  assert.equal(world.rtdb.getAt('an/beta'), null);
  assert.equal(world.rtdb.getAt('bin'), null);
});

test('most sends per device: counted per browser, said in the public view, another browser still may', async () => {
  const world = await ready();
  const link = await make(world, { maxPerDevice: 2 });
  assert.equal(link.maxPerDevice, 2);
  const first = await sendOne(world, link.code);
  assert.equal(first.body.again, true);
  const second = await sendOne(world, link.code);
  assert.equal(second.body.again, false, 'the last one does not offer "send more"');
  assert.deepEqual((await info(world, link.code, `&d=${DEVICE}`)).body.device, { max: 2, used: 2 });
  assert.equal((await info(world, link.code, `&d=${DEVICE}`)).body.state, 'device_full');
  const refused = await begin(world, link.code);
  assert.deepEqual([refused.status, refused.body.state], [409, 'device_full']);
  assert.equal((await info(world, link.code, `&d=${OTHER}`)).body.state, 'ready');
  assert.equal((await begin(world, link.code, OTHER)).status, 200);
});

test('a send that filled the link can still add its files (a reload must be able to carry on)', async () => {
  const world = await ready();
  const link = await make(world, { maxSends: 1 });
  const start = await begin(world, link.code);
  assert.equal((await info(world, link.code)).body.state, 'full');
  assert.equal((await world.call('/file/start', { body: { token: start.body.token, name: 'a.bin', size: 5 } })).status, 200);
  assert.equal((await world.call('/send/status', { body: { token: start.body.token } })).body.state, 'ready');
});

test('statistics: visits, people, sends, files and bytes by day; a chosen link only', async () => {
  const world = await ready();
  const a = await make(world, { code: 'stat-a' });
  const b = await make(world, { code: 'stat-b' });
  await info(world, a.code, `&d=${DEVICE}&v=1`);
  await info(world, a.code, `&d=${DEVICE}&v=1`);
  await info(world, a.code, `&d=${DEVICE}`); // a refresh of the page is not a visit
  await info(world, b.code, `&d=${OTHER}&v=1`);
  await sendOne(world, a.code, DEVICE);
  await sendOne(world, b.code, OTHER);
  await sendOne(world, b.code, DEVICE);
  const all = (await world.admin('/admin/stats', { days: 7 })).body;
  assert.equal(all.days.length, 7);
  assert.deepEqual(all.totals, { visits: 3, visitors: 2, sends: 3, senders: 2, files: 3, bytes: 1500 });
  assert.deepEqual(all.days[6].visits, 3);
  assert.equal(all.links.length, 2);
  const one = (await world.admin('/admin/stats', { days: 30, codes: ['stat-a'] })).body;
  assert.deepEqual(one.totals, { visits: 2, visitors: 1, sends: 1, senders: 1, files: 1, bytes: 500 });
  assert.equal((await world.admin('/admin/stats', { days: 0 })).status, 400);
  const stored = JSON.stringify(world.rtdb.getAt('an'));
  assert.ok(!stored.includes(DEVICE) && !stored.includes('203.0.113'), 'no device id and no address is kept');
  assert.deepEqual(dayRange('2026-03-01', 3), ['2026-02-27', '2026-02-28', '2026-03-01']);
});

test('public view: the report address only when the variable is a plain email', async () => {
  const world = await ready();
  const link = await make(world);
  assert.equal((await info(world, link.code)).body.contact, undefined);
  world.env.CONTACT_EMAIL = 'help@example.com';
  assert.equal((await info(world, link.code)).body.contact, 'help@example.com');
  world.env.CONTACT_EMAIL = 'not an address';
  assert.equal((await info(world, link.code)).body.contact, undefined);
});

test('allow list: turning it on adds the person doing it, others are signed out and refused, the way back works', async () => {
  const world = await ready();
  assert.equal(normalizeEmail(' Someone@Example.COM '), 'someone@example.com');
  assert.equal(normalizeEmail('nope'), '');
  assert.equal(maskAllowed('muhtasim@gmail.com'), 'mu***m@gmail.com');
  const invite = (await world.admin('/admin/invite')).body.code;
  const second = { sub: '100000000000000000002', email: 'second@example.com', name: 'Second' };
  const joined = await world.signIn({ ...second, invite, ip: '198.51.100.7' });
  const session = (await world.call('/admin/pin', { body: { pre: joined.body.pre, pin: PIN }, ip: '198.51.100.7' })).body.session;
  assert.ok(session);

  world.now += 2;
  await world.relogin();
  // v1.3.3: adding only saves the address; the switch enforces the list.
  const saved = (await world.admin('/admin/allow/add', { email: 'third@example.com' })).body;
  assert.deepEqual([saved.on, saved.items.length], [false, 1]);
  assert.equal((await world.call('/admin/admins', { bearer: session })).status, 200, 'nobody is signed out while it is off');
  const added = (await world.admin('/admin/allow/toggle', { on: true })).body;
  assert.equal(added.on, true);
  assert.equal(added.items.length, 2);
  assert.ok(added.items[0].me);
  assert.ok(!JSON.stringify(world.rtdb.getAt('allow')).includes('third@'), 'no address is stored');
  assert.equal((await world.call('/admin/admins', { bearer: session })).status, 401, 'not on the list: signed out');
  assert.equal((await world.signIn({ ...second, ip: '198.51.100.8' })).status, 403);
  assert.equal((await world.unlock(OWNER)).status, 200);
  world.env.ADMIN_EMAILS = 'second@example.com';
  assert.equal((await world.signIn({ ...second, ip: '198.51.100.9' })).status, 200, 'the variable is the way back');
  world.env.ADMIN_EMAILS = '';

  await world.relogin();
  const list = (await world.admin('/admin/allow')).body;
  const mine = list.items.find((i) => i.me);
  const other = list.items.find((i) => !i.me);
  assert.equal((await world.admin('/admin/allow/remove', { id: mine.id })).body.error, 'cannot_remove_self');
  assert.equal((await world.admin('/admin/allow/remove', { id: other.id })).status, 200);
  assert.equal((await world.admin('/admin/allow/remove', { id: mine.id })).body.items.length, 0, 'the last entry can go: the list is off');
  assert.equal((await world.signIn({ ...second, ip: '198.51.100.10' })).status, 200);
});

test('invite: the secret address is returned only when ADMIN_PATH matches the stored hash', async () => {
  const world = await ready();
  assert.equal((await world.admin('/admin/invite')).body.addressState, 'off');
  world.env.ADMIN_PATH = `${DOOR_PATH.slice(0, -1)}Z`;
  const wrong = (await world.admin('/admin/invite')).body;
  assert.deepEqual([wrong.addressState, wrong.address], ['mismatch', undefined]);
  world.env.ADMIN_PATH = DOOR_PATH;
  const good = (await world.admin('/admin/invite')).body;
  assert.equal(good.addressState, 'ok');
  assert.ok(good.address.endsWith(`/${DOOR_PATH}`));
});

test('several accounts: folders per account, a link keeps its own, an account in use stays', async () => {
  const world = await ready();
  const first = world.rtdb.getAt('cfg/drive/a');
  const own = await make(world, { folder: MAIN_FOLDER, account: first });
  assert.equal(own.account, first);
  world.drive.sub = '200000000000000000077';
  await connectDrive(world);
  const ids = Object.keys(world.rtdb.getAt('drv'));
  const second = ids.find((id) => id !== first);
  assert.equal((await world.admin('/admin/drive/disconnect', { account: first })).body.error, 'account_in_use');
  const made = (await world.admin('/admin/drive/newfolder', { name: 'Work', account: second, makeDefault: false })).body.folder;
  assert.ok(world.rtdb.getAt(`fol/${second}/${made.id}`));
  assert.equal(world.rtdb.getAt('cfg/drive/a'), first, 'adding a folder does not move the default');
  assert.equal((await world.admin('/admin/drive/folder/label', { account: second, id: made.id, label: 'Client files' })).status, 200);
  assert.equal(world.rtdb.getAt(`fol/${second}/${made.id}/l`), 'Client files');
  // v1.4.0: the default folder may be removed; here active links follow it, so it is held like any folder in use.
  assert.equal((await world.admin('/admin/drive/folder/remove', { account: first, id: MAIN_FOLDER })).body.error, 'folder_in_use');

  const other = await make(world, { folder: made.id, account: second });
  assert.equal(other.account, second);
  const start = await begin(world, other.code);
  assert.equal(start.status, 200, JSON.stringify(start.body));
  const sid = Object.keys(world.rtdb.getAt(`snd/${other.code}`))[0];
  assert.equal(world.rtdb.getAt(`snd/${other.code}/${sid}/da`), second);
  assert.equal((await world.admin('/admin/drive/disconnect', { account: second })).body.error, 'account_in_use');
  await world.admin('/admin/links/delete', { code: other.code });
  // v1.3.4: an archived or binned link does not hold the account; only active links do.
  assert.equal((await world.admin('/admin/drive/disconnect', { account: second })).status, 200);
  assert.equal(Object.keys(world.rtdb.getAt('drv')).length, 1);
});

test('default account: it cannot be removed while another exists; making another folder default ties older links first', async () => {
  const world = await ready();
  const first = world.rtdb.getAt('cfg/drive/a');
  const legacy = await make(world, { folder: MAIN_FOLDER, account: first });
  await world.rtdb.handle(`${world.env.DB_URL}/lnk/${legacy.code}/da.json`, { method: 'DELETE', headers: {} });
  world.drive.sub = '200000000000000000088';
  await connectDrive(world);
  assert.equal(world.rtdb.getAt(`lnk/${legacy.code}/da`), first, 'written down when the second account arrived');
  const second = Object.keys(world.rtdb.getAt('drv')).find((id) => id !== first);
  await world.admin('/admin/links/delete', { code: legacy.code });
  await world.admin('/admin/bin/delete', { all: true });
  assert.equal((await world.admin('/admin/drive/disconnect', { account: first })).body.error, 'account_is_default');
  const made = (await world.admin('/admin/drive/newfolder', { name: 'Second', account: second, makeDefault: true })).body.folder;
  assert.equal(world.rtdb.getAt('cfg/drive/a'), second);
  assert.equal(world.rtdb.getAt('cfg/drive/f'), made.id);
  assert.equal((await world.admin('/admin/drive/disconnect', { account: first })).status, 200);
});
