/*
 * Purpose: tests for the Worker rules of v1.4.0: a default folder is optional, links keep working when it is taken away, a reopened
 *   link is open again, and the photo or video link (what is allowed, how it is recognised, who gets it).
 * Added: v1.4.0
 * Notes: every route step runs through the real routes against the fake Google and database; pages the Worker reads are faked hooks.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { driveWorld, readyDrive } from './helpers/drive-setup.mjs';
import { MAIN_FOLDER } from './helpers/fake-drive.mjs';
import { knownMedia, pageMedia, readMediaUrl } from '../worker/src/media.js';

const ready = async () => {
  const world = await driveWorld();
  await readyDrive(world);
  return world;
};
const make = async (world, more = {}) => (await world.admin('/admin/links/save', { ttl: 3600, ...more })).body.link;
const begin = (world, code, pass = '') => world.call('/send/start', { body: { code, pass, name: 'A', message: '', files: 1, bytes: 5, did: 'd'.repeat(22), device: {} } });
const page = (world, host, { type = 'text/html', body = '', status = 200, headers = {} } = {}) =>
  world.hooks.push((url) => (new URL(url).hostname === host ? new Response(body, { status, headers: { 'Content-Type': type, ...headers } }) : null));
const watch = (world, code) => world.call(`/link?c=${code}`, { method: 'GET', origin: null });

test('no default folder: a new link has to name one, and with one it works', async () => {
  const world = await ready();
  assert.equal((await world.admin('/admin/drive/folder/undefault')).status, 200);
  assert.equal((await world.admin('/admin/drive')).body.folder, null);
  const refused = await world.admin('/admin/links/save', { ttl: 3600 });
  assert.equal(refused.body.error, 'folder_required');
  assert.equal(world.rtdb.getAt('lnk'), null, 'nothing half-made is left');
  const account = world.rtdb.getAt('cfg/drive/a');
  const made = await make(world, { folder: MAIN_FOLDER, account });
  assert.equal(made.folder.id, MAIN_FOLDER);
  assert.equal((await begin(world, made.code)).status, 200);
});

test('removing the default: links that followed it keep sending into the same folder', async () => {
  const world = await ready();
  const link = await make(world);
  assert.equal(link.folder, null);
  const res = await world.admin('/admin/drive/folder/undefault');
  assert.equal(res.body.moved, 1);
  assert.equal(world.rtdb.getAt(`lnk/${link.code}/f`), MAIN_FOLDER);
  assert.equal((await begin(world, link.code)).status, 200);
  assert.equal((await world.admin('/admin/drive/folder/undefault')).body.moved, 0, 'a second time does nothing');
});

test('removing the default with many links, also binned ones, takes only a few database writes', async () => {
  const world = await ready();
  const codes = [];
  for (let i = 0; i < 60; i++) codes.push((await make(world)).code);
  world.now += 61; // past the burst window
  const del = await world.admin('/admin/links/delete', { code: codes[0] });
  assert.equal(del.status, 200, JSON.stringify(del.body));
  const before = world.rtdb.writes;
  const res = await world.admin('/admin/drive/folder/undefault');
  assert.equal(res.body.moved, 60);
  assert.ok(world.rtdb.writes - before <= 5, `writes: ${world.rtdb.writes - before}`);
  assert.equal(world.rtdb.getAt(`lnk/${codes[59]}/f`), MAIN_FOLDER);
  const binned = Object.values(world.rtdb.getAt('bin'))[0];
  assert.equal(binned.l.f, MAIN_FOLDER);
  assert.equal(binned.l.da, world.rtdb.getAt('cfg/drive/a'));
});

test('removing the default folder from the list: held by active followers, else gone and asked again on reopen', async () => {
  const world = await ready();
  const account = world.rtdb.getAt('cfg/drive/a');
  const link = await make(world);
  const held = await world.admin('/admin/drive/folder/remove', { account, id: MAIN_FOLDER });
  assert.equal(held.body.error, 'folder_in_use');
  assert.equal(held.body.count, 1);
  await world.admin('/admin/links/status', { code: link.code, status: 'r' });
  assert.equal((await world.admin('/admin/drive/folder/remove', { account, id: MAIN_FOLDER })).status, 200);
  assert.equal(world.rtdb.getAt('cfg/drive').f, undefined);
  assert.equal((await world.admin('/admin/links/status', { code: link.code, status: 'a' })).body.error, 'folder_gone');
  assert.equal((await world.admin('/admin/links/save', { orig: link.code, folder: '' })).body.error, 'folder_required');
});

test('reopening a link that was archived by hand and then ran out makes it open again', async () => {
  const world = await ready();
  const link = await make(world, { ttl: 300 });
  await world.admin('/admin/links/status', { code: link.code, status: 'r' });
  world.now += 400;
  await world.relogin();
  const res = await world.admin('/admin/links/save', { orig: link.code, extend: 3600, status: 'a' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.link.state, 'ready');
});

test('media addresses: only https with a real host name', () => {
  assert.equal(readMediaUrl('http://example.com/a.jpg').href, 'https://example.com/a.jpg');
  assert.equal(readMediaUrl('example.com/a.jpg').href, 'https://example.com/a.jpg');
  for (const bad of ['', '  ', 'ftp://example.com/a', 'javascript:alert(1)', 'data:text/html,x', 'https://127.0.0.1/a.png', 'https://[::1]/a', 'https://localhost/a', 'https://box.local/a', 'https://user:pw@example.com/a', 'https://example.com:8443/a', 'has space.com/a', `https://example.com/${'a'.repeat(700)}`, 42, null]) {
    assert.equal(readMediaUrl(bad), null, String(bad).slice(0, 40));
  }
});

test('media addresses: what an address says by itself', () => {
  const kind = (text) => knownMedia(readMediaUrl(text));
  for (const text of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://youtu.be/dQw4w9WgXcQ', 'https://m.youtube.com/live/dQw4w9WgXcQ']) {
    assert.equal(kind(text).s, 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&playsinline=1', text);
  }
  assert.equal(kind('https://youtu.be/dQw4w9WgXcQ?t=1m30s').s.endsWith('&start=90'), true);
  assert.equal(kind('https://youtube.com/shorts/dQw4w9WgXcQ').p, 1);
  assert.equal(kind('https://drive.google.com/file/d/abcdefghij123456/view?usp=sharing').s, 'https://drive.google.com/file/d/abcdefghij123456/preview');
  assert.equal(kind('https://drive.google.com/open?id=abcdefghij123456').k, 'drive');
  assert.equal(kind('https://drive.google.com/drive/folders/abcdefghij123456'), null);
  assert.equal(kind('https://vimeo.com/123456789').s, 'https://player.vimeo.com/video/123456789');
  assert.equal(kind('https://i.ibb.co/x/photo.JPG').k, 'img');
  assert.equal(kind('https://cdn.example.com/clip.mp4?x=1').k, 'vid');
  assert.equal(kind('https://www.dropbox.com/s/abc/pic.png?dl=0').s, 'https://www.dropbox.com/s/abc/pic.png?raw=1');
  assert.equal(kind('https://ibb.co/AbCd'), null);
});

test('media addresses: a web page names its own picture or video', () => {
  assert.deepEqual(pageMedia('<meta property="og:image" content="https://i.example.com/a.png?x=1&amp;y=2">', 'https://example.com/p'), { k: 'img', s: 'https://i.example.com/a.png?x=1&y=2' });
  assert.equal(pageMedia('<meta content="/v.mp4" property="og:video">', 'https://example.com/p').k, 'vid');
  assert.equal(pageMedia('<meta property="og:video" content="https://player.example.com/x"><meta property="og:image" content="/t.jpg">', 'https://example.com/p').k, 'img', 'a player page is not a video file');
  assert.equal(pageMedia('<meta property="og:image" content="javascript:alert(1)">', 'https://example.com/p'), null);
  assert.equal(pageMedia('<title>x</title>', 'https://example.com/p'), null);
});

test('media on a link: recognised on save, shown to the admin and the sender, removed again', async () => {
  const world = await ready();
  const link = await make(world, { media: 'https://youtu.be/dQw4w9WgXcQ' });
  assert.equal(link.media.kind, 'yt');
  assert.equal(link.media.url, 'https://youtu.be/dQw4w9WgXcQ');
  assert.equal((await watch(world, link.code)).body.media.src, 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&playsinline=1');
  await world.admin('/admin/links/status', { code: link.code, status: 'p' });
  assert.equal((await watch(world, link.code)).body.media, undefined, 'a paused link shows nothing');
  const gone = await world.admin('/admin/links/save', { orig: link.code, status: 'a', media: '' });
  assert.equal(gone.body.link.media, null);
  assert.equal(world.rtdb.getAt(`lnk/${link.code}/mm`), null);
  assert.equal((await world.admin('/admin/links/save', { orig: link.code, media: 'https://127.0.0.1/a.png' })).body.error, 'bad_media');
});

test('media check: the Worker asks an unknown address; a page with no picture is just a link', async () => {
  const world = await ready();
  page(world, 'ibb.co', { body: '<meta property="og:image" content="https://i.ibb.co/x/y.jpg">' });
  page(world, 'raw.example.com', { type: 'image/webp', body: 'x' });
  page(world, 'plain.example.com', { body: '<p>nothing</p>' });
  page(world, 'gone.example.com', { status: 404 });
  const check = async (url) => (await world.admin('/admin/links/media', { url })).body;
  assert.deepEqual((await check('https://ibb.co/AbCd')).media, { kind: 'img', src: 'https://i.ibb.co/x/y.jpg', url: 'https://ibb.co/AbCd', portrait: false });
  assert.equal((await check('https://raw.example.com/photo')).media.kind, 'img');
  assert.equal((await check('https://plain.example.com/')).media.kind, 'link');
  assert.equal((await check('https://gone.example.com/')).media.kind, 'link');
  assert.equal((await check('nonsense')).error, 'bad_media');
  assert.equal((await world.call('/admin/links/media', { body: { url: 'https://ibb.co/AbCd' } })).status, 401, 'only an admin may make the Worker ask');
});

test('media check: a Drive file that is not shared is said so', async () => {
  const world = await ready();
  world.hooks.push((url) => (url.startsWith('https://drive.google.com/thumbnail') ? new Response(null, { status: 302, headers: { Location: url.includes('private') ? 'https://accounts.google.com/ServiceLogin' : 'https://lh3.googleusercontent.com/x' } }) : null));
  const check = async (id) => (await world.admin('/admin/links/media', { url: `https://drive.google.com/file/d/${id}/view` })).body.shared;
  assert.equal(await check('privatefile123456'), false);
  assert.equal(await check('publicfile1234567'), true);
});

test('media of a link with a passcode is given only with the proof', async () => {
  const world = await ready();
  const link = await make(world, { media: 'https://example.com/a.png', passcode: 'open-me' });
  const seen = (await watch(world, link.code)).body;
  assert.deepEqual(seen.media, { locked: true });
  assert.ok(!JSON.stringify(seen).includes('a.png'));
  const ask = (pass) => world.call('/link/media', { body: { code: link.code, pass } });
  assert.equal((await ask('')).body.error, 'passcode_required');
  const token = (await world.call('/link/pass', { body: { code: link.code, passcode: 'open-me' } })).body.token;
  assert.equal((await ask(token)).body.media.src, 'https://example.com/a.png');
  const other = await make(world, { media: 'https://example.com/b.png', passcode: 'second' });
  assert.equal((await world.call('/link/media', { body: { code: other.code, pass: token } })).status, 403, 'a proof belongs to one link');
});
