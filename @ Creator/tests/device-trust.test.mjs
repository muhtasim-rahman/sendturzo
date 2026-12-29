/*
 * Purpose: tests of "remember this device" and of the invite pre-check: a remembered browser returns without Google but still needs
 *   the PIN, every way a device token can die (forged, expired, removed, signed out everywhere, admin removed), the sliding and the
 *   absolute expiry, the device limit, and that /admin/invite/check consumes nothing and is rate limited.
 * Added: v1.2.0
 * Notes: runs through handle() with the fakes of tests/helpers/fakes.mjs, like admin-flow.test.mjs. The clock is `world.now`.
 */
import { SOFT_FREE } from '../worker/src/lockout.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, PIN } from './helpers/fakes.mjs';
import { deviceLabel, devicesToDrop } from '../worker/src/device-trust.js';
import { POLICY } from '../worker/src/admin-policy.js';
import { b64u } from '../worker/src/crypto-util.js';

const OWNER = { sub: '100000000000000000001', email: 'owner@example.com', name: 'Owner One' };
const SECOND = { sub: '100000000000000000002', email: 'second@example.com', name: 'Second Two' };
const CHROME_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const DAY = 86400;

async function remembered(world, who = OWNER, ua = CHROME_WIN) {
  const res = await world.unlock({ ...who, remember: true, ua });
  assert.equal(res.status, 200);
  assert.ok(res.body.device, 'a device token is handed over');
  return res.body;
}

test('deviceLabel: a coarse browser and system label, never the whole user agent', () => {
  assert.equal(deviceLabel(CHROME_WIN), 'Chrome, Windows');
  assert.equal(deviceLabel('Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36'), 'Chrome, Android');
  assert.equal(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'), 'Safari, iOS');
  assert.equal(deviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0'), 'Edge, Windows');
  assert.equal(deviceLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:127.0) Gecko/20100101 Firefox/127.0'), 'Firefox, macOS');
  assert.equal(deviceLabel(null), 'Browser, device');
  assert.equal(deviceLabel('x'.repeat(5000)), 'Browser, device');
  assert.ok(!deviceLabel(CHROME_WIN).includes('537'));
});

test('devicesToDrop: expired children go first, then the least recently used beyond the limit', () => {
  const devices = { a: { e: 100, u: 5 }, b: { e: 900, u: 50 }, c: { e: 900, u: 10 }, d: { e: 900, u: 70 }, bad: 'x' };
  assert.deepEqual(devicesToDrop(devices, 500, 2).sort(), ['a', 'bad', 'c'].sort());
  assert.deepEqual(devicesToDrop({}, 500, 2), []);
  assert.deepEqual(devicesToDrop(null, 500, 2), []);
});

test('remember: only when the page asks, and the database holds a label but no IP and no user agent', async () => {
  const world = await makeWorld();
  const plain = await world.unlock({ ...OWNER });
  assert.equal(plain.status, 200);
  assert.equal(plain.body.device, undefined);
  const withDevice = await remembered(world);
  assert.equal(withDevice.deviceExp, world.now + POLICY.deviceMaxSec);
  const stored = world.rtdb.getAt(`adm/${OWNER.sub}/d`);
  const [only] = Object.values(stored);
  assert.deepEqual(Object.keys(only).sort(), ['c', 'e', 'l', 'u']);
  assert.equal(only.l, 'Chrome, Windows');
  assert.equal(only.e, world.now + POLICY.deviceSec);
  const raw = JSON.stringify(world.rtdb.data);
  assert.ok(!raw.includes('203.0.113.7') && !raw.includes('Mozilla') && !raw.includes(withDevice.device));
});

test('resume: a remembered browser gets a Google-stage proof, but the proof alone opens nothing; the PIN is still needed', async () => {
  const world = await makeWorld();
  const first = await remembered(world);
  world.now += 5 * DAY;
  const res = await world.call('/admin/resume', { body: { device: first.device } });
  assert.equal(res.status, 200);
  assert.equal(res.body.session, undefined);
  assert.equal(res.body.me.n, 'Owner One');
  assert.equal(res.body.exp, world.now + POLICY.preAdminSec);
  // The proof is not a session: no admin route accepts it.
  assert.equal((await world.call('/admin/admins', { bearer: res.body.pre })).status, 401);
  const wrong = await world.call('/admin/pin', { body: { pre: res.body.pre, pin: '000000' } });
  assert.equal(wrong.status, 401);
  const ok = await world.call('/admin/pin', { body: { pre: res.body.pre, pin: PIN } });
  assert.equal(ok.status, 200);
  assert.equal((await world.call('/admin/admins', { bearer: ok.body.session })).status, 200);
});

test('resume: forged, tampered, malformed and unknown tokens all get the same generic answer', async () => {
  const world = await makeWorld();
  const first = await remembered(world);
  const [body, sig] = first.device.split('.');
  const payload = JSON.parse(Buffer.from(body.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
  const tampered = `${b64u(JSON.stringify({ ...payload, sub: SECOND.sub }))}.${sig}`;
  const other = await makeWorld();
  const foreign = (await remembered(other)).device; // signed with the same test key but a different database
  const answers = [];
  for (const device of [tampered, 'abc', `${body}.`, 'a.b.c', foreign, '', 42, null]) {
    const res = await world.call('/admin/resume', { body: { device } });
    answers.push(res.text);
    assert.ok([400, 403].includes(res.status), String(device));
    assert.ok(!res.text.includes('Owner'));
  }
  assert.ok(answers.filter((t) => t.includes('denied')).every((t) => t === answers.find((x) => x.includes('denied'))));
  assert.equal((await world.call('/admin/resume', { body: { device: first.device } })).status, 200);
});

test('resume: a device that is unused for 30 days has expired; use inside the window keeps it alive', async () => {
  const world = await makeWorld();
  const first = await remembered(world);
  world.now += 29 * DAY;
  assert.equal((await world.call('/admin/resume', { body: { device: first.device } })).status, 200);
  world.now += 29 * DAY; // 58 days in total, 29 since the last use: still alive (sliding)
  assert.equal((await world.call('/admin/resume', { body: { device: first.device } })).status, 200);
  world.now += 31 * DAY; // 31 days of silence
  assert.equal((await world.call('/admin/resume', { body: { device: first.device } })).status, 403);
});

test('resume: however often it is used, a device stops working 90 days after it was remembered', async () => {
  const world = await makeWorld();
  const first = await remembered(world);
  for (let day = 20; day < 90; day += 20) {
    world.now += 20 * DAY;
    assert.equal((await world.call('/admin/resume', { body: { device: first.device } })).status, 200, `day ${day}`);
  }
  world.now += 11 * DAY; // day 91
  assert.equal((await world.call('/admin/resume', { body: { device: first.device } })).status, 403);
});

test('resume: signing out everywhere, removing the device and removing the admin each kill the token at once', async () => {
  const world = await makeWorld();
  const owner = await remembered(world);
  const second = await remembered(world, SECOND, undefined).catch(() => null); // not an admin yet: refused
  assert.equal(second, null);

  // sign out everywhere
  world.now += 10;
  assert.equal((await world.call('/admin/revoke', { bearer: owner.session })).status, 200);
  assert.equal(world.rtdb.getAt(`adm/${OWNER.sub}/d`), null);
  assert.equal((await world.call('/admin/resume', { body: { device: owner.device } })).status, 403);

  // a device made after the sign-out works again, and removing that one device kills only it
  world.now += 10;
  const again = await remembered(world);
  const other = (await world.unlock({ ...OWNER, remember: true, ua: 'Mozilla/5.0 (Linux; Android 14) Chrome/126.0 Mobile Safari/537.36' })).body;
  const list = await world.call('/admin/devices', { bearer: again.session });
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.devices.map((d) => d.l).sort(), ['Chrome, Android', 'Chrome, Windows']);
  const mine = JSON.parse(Buffer.from(again.device.split('.')[0].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString()).did;
  assert.equal((await world.call('/admin/devices/remove', { body: { id: mine }, bearer: again.session })).status, 200);
  assert.equal((await world.call('/admin/resume', { body: { device: again.device } })).status, 403);
  assert.equal((await world.call('/admin/resume', { body: { device: other.device } })).status, 200);
});

test('resume: a device made before the admin\'s sign-out time is dead even if its database child somehow survived', async () => {
  const world = await makeWorld();
  const first = await remembered(world);
  world.now += 100;
  world.rtdb.setAt(`adm/${OWNER.sub}/r`, world.now); // the sign-out stamp alone, the child is still there
  assert.ok(world.rtdb.getAt(`adm/${OWNER.sub}/d`));
  assert.equal((await world.call('/admin/resume', { body: { device: first.device } })).status, 403);
  world.now += 100;
  const later = await remembered(world);
  assert.equal((await world.call('/admin/resume', { body: { device: later.device } })).status, 200);
});

test('resume: an admin who is removed loses every remembered device', async () => {
  const world = await makeWorld();
  const owner = await world.unlock(OWNER);
  const invite = await world.call('/admin/invite', { bearer: owner.body.session });
  const joined = await world.unlock({ ...SECOND, invite: invite.body.code, remember: true });
  assert.equal(joined.status, 200);
  assert.ok(joined.body.device);
  assert.equal((await world.call('/admin/resume', { body: { device: joined.body.device } })).status, 200);
  const admins = await world.call('/admin/admins', { bearer: owner.body.session });
  const target = admins.body.admins.find((a) => !a.me);
  assert.equal((await world.call('/admin/admins/remove', { body: { hid: target.hid }, bearer: owner.body.session })).status, 200);
  assert.equal((await world.call('/admin/resume', { body: { device: joined.body.device } })).status, 403);
});

test('devices: an admin sees and removes only their own devices, and at most ten are kept', async () => {
  const world = await makeWorld();
  const owner = await world.unlock(OWNER);
  const invite = await world.call('/admin/invite', { bearer: owner.body.session });
  const second = await world.unlock({ ...SECOND, invite: invite.body.code, remember: true });
  assert.equal(second.status, 200);
  const mineList = await world.call('/admin/devices', { bearer: owner.body.session });
  assert.deepEqual(mineList.body.devices, []);
  const theirs = Object.keys(world.rtdb.getAt(`adm/${SECOND.sub}/d`))[0];
  assert.equal((await world.call('/admin/devices/remove', { body: { id: theirs }, bearer: owner.body.session })).status, 404);
  assert.ok(world.rtdb.getAt(`adm/${SECOND.sub}/d/${theirs}`));
  assert.equal((await world.call('/admin/devices/remove', { body: { id: 'short' }, bearer: owner.body.session })).status, 400);
  assert.equal((await world.call('/admin/devices', { bearer: 'nope' })).status, 401);

  for (let i = 0; i < 12; i++) {
    world.now += 60;
    assert.equal((await world.unlock({ ...OWNER, remember: true, ip: `198.51.100.${i + 1}` })).status, 200);
  }
  assert.equal(Object.keys(world.rtdb.getAt(`adm/${OWNER.sub}/d`)).length, POLICY.deviceMax);
});

test('resume: it is rate limited per address and needs the site origin', async () => {
  const world = await makeWorld();
  const first = await remembered(world);
  assert.equal((await world.call('/admin/resume', { body: { device: first.device }, origin: null })).status, 403);
  assert.equal((await world.call('/admin/resume', { body: { device: first.device }, origin: 'https://evil.example' })).status, 403);
  let last;
  for (let i = 0; i < POLICY.burst.resume + 1; i++) last = await world.call('/admin/resume', { body: { device: 'x' }, ip: '198.51.100.50' });
  assert.equal(last.status, 429);
  assert.equal((await world.call('/admin/resume', { body: { device: first.device }, ip: '198.51.100.51' })).status, 200);
});

test('invite check: a good code says yes, consumes nothing, and the real sign-in still works afterwards', async () => {
  const world = await makeWorld();
  const owner = await world.unlock(OWNER);
  const invite = await world.call('/admin/invite', { bearer: owner.body.session });
  const door = await world.openDoor();
  const before = JSON.stringify(world.rtdb.getAt('inv'));
  const lower = invite.body.code.toLowerCase().replace(/-/g, ' ');
  for (const code of [invite.body.code, lower]) {
    const res = await world.call('/admin/invite/check', { body: { ticket: door.ticket, invite: code } });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { ok: true });
  }
  assert.equal(JSON.stringify(world.rtdb.getAt('inv')), before);
  assert.equal(world.rtdb.getAt('sec'), null);
  const joined = await world.unlock({ ...SECOND, invite: invite.body.code });
  assert.equal(joined.status, 200);
  // Now the code is used up: the check says no, with the same generic answer as for any wrong code.
  const used = await world.call('/admin/invite/check', { body: { ticket: door.ticket, invite: invite.body.code } });
  const wrong = await world.call('/admin/invite/check', { body: { ticket: door.ticket, invite: 'ABCD-EFGH-JKLM' } });
  assert.equal(used.status, 403);
  assert.equal(used.text, wrong.text);
});

test('invite check: needs the door ticket, an expired code looks like a wrong one, and guessing is counted with the sign-in guesses', async () => {
  const world = await makeWorld();
  const owner = await world.unlock(OWNER);
  const invite = await world.call('/admin/invite', { bearer: owner.body.session });
  const door = await world.openDoor();
  assert.equal((await world.call('/admin/invite/check', { body: { ticket: 'nope', invite: invite.body.code } })).status, 403);
  assert.equal((await world.call('/admin/invite/check', { body: { invite: invite.body.code } })).status, 400);
  assert.equal((await world.call('/admin/invite/check', { body: { ticket: door.ticket, invite: invite.body.code }, origin: null })).status, 403);
  world.now += POLICY.inviteSec + 1;
  const fresh = await world.openDoor();
  const expired = await world.call('/admin/invite/check', { body: { ticket: fresh.ticket, invite: invite.body.code } });
  assert.equal(expired.status, 403);
  assert.deepEqual(expired.body, { ok: false, error: 'denied' });
  for (let i = 0; i < SOFT_FREE; i++) {
    world.now += 6;
    await world.call('/admin/invite/check', { body: { ticket: fresh.ticket, invite: 'ABCD-EFGH-JKL2' }, ip: '198.51.100.90' });
  }
  world.now += 6;
  const blocked = await world.call('/admin/invite/check', { body: { ticket: fresh.ticket, invite: 'ABCD-EFGH-JKL2' }, ip: '198.51.100.90' });
  assert.equal(blocked.status, 429);
  assert.ok(blocked.body.retryAfter > 0);
  const signIn = await world.signIn({ ...SECOND, invite: 'ABCD-EFGH-JKL2', ip: '198.51.100.90' });
  assert.equal(signIn.status, 429);
});

test('dark: with a secret missing the new routes are a plain 404 and write nothing', async () => {
  const world = await makeWorld({ without: ['SESSION_KEY'] });
  for (const path of ['/admin/resume', '/admin/invite/check', '/admin/devices', '/admin/devices/remove']) {
    const res = await world.call(path, { body: { device: 'x', id: 'x' } });
    assert.equal(res.status, 404, path);
  }
  assert.equal(world.rtdb.requests, 0);
});
