/*
 * Purpose: tests for the v1.3.1 sender parts that need no browser: what survives a reload, grouped errors, the note, previews and zoom.
 * Added: v1.3.1
 * Notes: the page itself is exercised by hand (and was checked in a headless browser before release); these cover the rules behind it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { COPY_CAP, KEEP_MS, createDraftStore, expiryFor } from '../public/js/send/draft-store.js';
import { groupRefused, shortName } from '../public/js/send/problems.js';
import { fingerprint, isHidden } from '../public/js/send/notice.js';
import { viewFor } from '../public/js/send/preview-kind.js';
import { markdownBlocks, parseCsv, tokenize } from '../public/js/send/render-text.js';
import { columnOf } from '../public/js/send/render-doc.js';
import { zipEntries, zipText } from '../public/js/send/zip-read.js';
import { zoomStep, MAX_ZOOM } from '../public/js/send/zoom.js';
import { visibleIds } from '../public/js/send/sending.js';

const table = (keyName) => {
  const rows = new Map();
  return {
    rows,
    get: async (k) => rows.get(k) || null,
    put: async (v) => (rows.set(v[keyName], v), true),
    remove: async (k) => (rows.delete(k), true),
    all: async () => [...rows.values()],
  };
};
const storeAt = (clock, free = 100 * 1024 ** 3) => {
  const sends = table('code');
  const blobs = table('k');
  return { sends, blobs, store: createDraftStore({ sends, blobs, free: async () => free, now: () => clock.now }) };
};

test('kept for 3 days, or until the link closes if that is sooner', () => {
  assert.equal(expiryFor(0, 1000), 1000 + KEEP_MS);
  assert.equal(expiryFor(2, 1000), 2000);
  assert.equal(expiryFor(10 ** 10, 1000), 1000 + KEEP_MS);
  assert.equal(COPY_CAP, 5 * 1024 ** 3);
});

test('copies are refused past the cap or past half of the free space, and go away with their record', async () => {
  const clock = { now: 1000 };
  const { store, blobs, sends } = storeAt(clock, 100);
  assert.equal(await store.copy('a', '1', { size: 40 }), true);
  assert.equal(await store.copy('a', '2', { size: 60 }), false, 'more than half of what is free');
  assert.equal(await store.copy('a', '3', { size: COPY_CAP }), false);
  await store.save({ code: 'a', files: [{ id: '1' }], exp: 5000 });
  await store.copy('a', '9', { size: 1 }); // nothing points at it
  await store.purge();
  assert.deepEqual([...blobs.rows.keys()], ['a/1'], 'the orphan is gone');
  clock.now = 6000;
  assert.equal(await store.load('a'), null, 'ran out');
  assert.equal(sends.rows.size, 0);
  assert.equal(blobs.rows.size, 0);
});

test('a record from v1.3.0 (no expiry) is still read within 3 days', async () => {
  const clock = { now: 1000 };
  const { store, sends } = storeAt(clock);
  sends.rows.set('a', { code: 'a', files: [], savedAt: 500 });
  assert.ok(await store.load('a'));
  clock.now = 500 + KEEP_MS;
  assert.equal(await store.load('a'), null);
});

test('refused files are grouped by reason, long names keep their ending', () => {
  assert.deepEqual(groupRefused([{ name: 'a', reason: 'too_many_files' }, { name: 'b', reason: 'empty' }, { name: 'c', reason: 'too_many_files' }]), [{ reason: 'too_many_files', names: ['a', 'c'] }, { reason: 'empty', names: ['b'] }]);
  const short = shortName('a-very-long-file-name-that-goes-on-and-on-final.zip', 30);
  assert.equal(short.length, 30);
  assert.ok(short.endsWith('final.zip'));
  assert.equal(shortName('a.zip'), 'a.zip');
});

test('a closed note stays away until its time, and a changed note shows again', () => {
  const entry = { h: fingerprint('hello'), u: 2000 };
  assert.equal(isHidden(entry, 'hello', 1000), true);
  assert.equal(isHidden(entry, 'hello', 2000), false);
  assert.equal(isHidden(entry, 'hello!', 1000), false);
  assert.equal(isHidden(undefined, 'hello', 1000), false);
});

test('which preview a file gets', () => {
  const of = (name, type = '') => viewFor({ name, type });
  assert.equal(of('a.PDF'), 'pdf');
  assert.equal(of('a.md'), 'markdown');
  assert.equal(of('a.tsv'), 'csv');
  assert.equal(of('a.py'), 'code');
  assert.equal(of('Dockerfile'), 'code');
  assert.equal(of('a.txt'), 'text');
  assert.equal(of('a.docx'), 'docx');
  assert.equal(of('a.xlsx'), 'xlsx');
  assert.equal(of('a.apk'), 'zip');
  assert.equal(of('a.jpg', 'image/jpeg'), 'image');
  assert.equal(of('a.rar'), 'none');
});

test('code colouring keeps every character, Markdown and CSV are split correctly', () => {
  const code = 'const a = "x // not"; // yes\n/* b */ 42';
  const parts = tokenize(code, 'js');
  assert.equal(parts.map((p) => p[1]).join(''), code);
  assert.deepEqual(parts.filter((p) => p[0] === 'c').map((p) => p[1]), ['// yes', '/* b */']);
  assert.ok(tokenize('x = 1 # note', 'py').some((p) => p[0] === 'c' && p[1] === '# note'));
  assert.deepEqual(markdownBlocks('# T\n\n- a\n- b\n\n| x | y |\n|---|---|\n| 1 | 2 |').map((b) => b.kind), ['h', 'ul', 'table']);
  assert.deepEqual(parseCsv('a,b\r\n"c, d","e""f"\n'), [['a', 'b'], ['c, d', 'e"f']]);
  assert.equal(columnOf('A1'), 0);
  assert.equal(columnOf('AB12'), 27);
});

/** A one-entry zip with no compression, built by hand. */
function storedZip(name, text) {
  const n = new TextEncoder().encode(name);
  const d = new TextEncoder().encode(text);
  const local = new Uint8Array(30 + n.length + d.length);
  const lv = new DataView(local.buffer);
  lv.setUint32(0, 0x04034b50, true);
  lv.setUint16(26, n.length, true);
  local.set(n, 30);
  local.set(d, 30 + n.length);
  const dir = new Uint8Array(46 + n.length);
  const cv = new DataView(dir.buffer);
  cv.setUint32(0, 0x02014b50, true);
  cv.setUint32(20, d.length, true);
  cv.setUint32(24, d.length, true);
  cv.setUint16(28, n.length, true);
  dir.set(n, 46);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint32(12, dir.length, true);
  ev.setUint32(16, local.length, true);
  return new Blob([local, dir, end]);
}

test('a zip is listed and one entry read; something else is refused', async () => {
  const zip = storedZip('a/b.txt', 'hello');
  const [entry] = await zipEntries(zip);
  assert.equal(entry.name, 'a/b.txt');
  assert.equal(await zipText(zip, entry), 'hello');
  await assert.rejects(() => zipText(zip, entry, 2), /too_big/);
  await assert.rejects(() => zipEntries(new Blob(['not a zip at all, just text'])), /not_zip/);
});

test('zoom stays between 1 and the maximum and keeps the picture in its box', () => {
  const one = zoomStep({ scale: 1, x: 0, y: 0 }, 50, 50, 2, 100, 100);
  assert.deepEqual(one, { scale: 2, x: -50, y: -50 });
  assert.equal(zoomStep(one, 0, 0, 100, 100, 100).scale, MAX_ZOOM);
  assert.deepEqual(zoomStep(one, 10, 10, 0.2, 100, 100), { scale: 1, x: 0, y: 0 });
});

test('the folded list shows what moves or failed, and the next two', () => {
  const files = ['done', 'uploading', 'failed', 'queued', 'queued', 'queued'].map((state, i) => ({ id: String(i), state }));
  assert.deepEqual([...visibleIds(files)], ['1', '2', '3', '4']);
});
