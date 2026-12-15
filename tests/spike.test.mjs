/*
 * Purpose: tests for the spike harness: EXIF scanner, report redaction, API client, and the upload/resume logic run
 *   against a fake Google Drive (with and without a readable Range header).
 * Added: v1.0.0
 * Notes: no network. The fake Drive follows the resumable-upload rules: chunk must start at the stored offset, 308 with
 *   Range while incomplete, 200 with JSON when complete.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { scanImage } from '../public/spike/spike-exif.js';
import { redact, createReport, formatEntry } from '../public/spike/spike-report.js';
import { createApiClient } from '../public/spike/spike-api.js';
import { uploadFromOffset, summarizeChunks, evaluateS2, evaluateIntegrity, queryOffset, runUpload, runResume, cleanupFolders, sha256Hex } from '../public/spike/spike-drive.js';

/* ---------- EXIF ---------- */

function buildJpeg({ gps = true, coords = true, exif = true }) {
  if (!exif) return Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xda, 0x00, 0x02]);
  const t = Buffer.alloc(112);
  t.write('II', 0, 'latin1'); t.writeUInt16LE(42, 2); t.writeUInt32LE(8, 4);
  const entry = (at, tag, type, count, value) => { t.writeUInt16LE(tag, at); t.writeUInt16LE(type, at + 2); t.writeUInt32LE(count, at + 4); t.writeUInt32LE(value, at + 8); };
  t.writeUInt16LE(gps ? 3 : 2, 8);
  entry(10, 0x010f, 2, 6, 50);
  entry(22, 0x8769, 4, 1, 56);
  if (gps) entry(34, 0x8825, 4, 1, 94);
  t.write('Pixel\0', 50, 'latin1');
  t.writeUInt16LE(1, 56); entry(58, 0x9003, 2, 20, 74);
  t.write('2026:12:14 08:30:00\0', 74, 'latin1');
  t.writeUInt16LE(coords ? 1 : 0, 94); if (coords) entry(96, 0x0002, 5, 3, 0);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), t]);
  const header = Buffer.from([0xff, 0xd8, 0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255]);
  return new Uint8Array(Buffer.concat([header, body, Buffer.from([0xff, 0xda, 0x00, 0x02])]));
}

test('exif: JPEG with make, date and GPS coordinates', () => {
  const r = scanImage(buildJpeg({}));
  assert.deepEqual([r.format, r.hasExif, r.hasGps, r.hasGpsCoords, r.make, r.dateTimeOriginal], ['jpeg', true, true, true, 'Pixel', '2026:12:14 08:30:00']);
});

test('exif: GPS block present but empty, GPS absent, no EXIF at all', () => {
  assert.deepEqual(['hasGps', 'hasGpsCoords'].map((k) => scanImage(buildJpeg({ coords: false }))[k]), [true, false]);
  assert.equal(scanImage(buildJpeg({ gps: false })).hasGps, false);
  const none = scanImage(buildJpeg({ exif: false }));
  assert.deepEqual([none.format, none.hasExif, none.hasGps], ['jpeg', false, false]);
});

test('exif: truncated data does not throw, other formats are probed approximately', () => {
  const cut = buildJpeg({}).subarray(0, 40);
  assert.equal(scanImage(cut).hasExif, true);
  const png = scanImage(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]));
  assert.deepEqual([png.format, png.approximate, png.hasExif], ['png', true, false]);
  assert.equal(scanImage(Uint8Array.from([1, 2, 3])).format, 'unknown');
});

/* ---------- report ---------- */

test('report: redacts session URLs, tokens and long opaque strings', () => {
  const url = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=AAAA';
  assert.equal(redact(`a ${url} b`), 'a <session-url> b');
  assert.equal(redact('t ya29.a0AfH6SMBx_yz-123 end'), 't <token> end');
  assert.equal(redact('Authorization: Bearer abc.def-123'), 'Authorization: Bearer <token>');
  assert.equal(redact(`k ${'x'.repeat(60)}`), 'k <redacted>');
  assert.equal(redact('plain text 12345'), 'plain text 12345');
});

test('report: entries are sorted and formatted', () => {
  const report = createReport();
  report.set('S-2', 'PASS', { diffMs: 0 });
  report.set('S-1', 'FAIL', { statuses: { 308: 2 }, step: 'chunk' });
  const text = report.toText({ version: '1.0.0', userAgent: 'UA', now: new Date('2026-12-15T10:00:00Z') });
  assert.equal(text, ['SendTurzo spike report, app v1.0.0', 'Time: 2026-12-15T10:00:00.000Z', 'Device: UA', 'S-1 FAIL statuses={"308":2} step=chunk', 'S-2 PASS diffMs=0'].join('\n'));
  assert.equal(formatEntry('X', 'INFO'), 'X INFO');
  report.clear();
  assert.equal(report.has('S-1'), false);
});

/* ---------- API client ---------- */

test('api client: sends the key as Bearer and parses JSON, tolerates empty bodies', async () => {
  const seen = [];
  const fetchFn = async (url, init) => { seen.push({ url, init }); return new Response(url.endsWith('empty') ? '' : '{"ok":true}', { status: 200 }); };
  const api = createApiClient({ baseUrl: 'https://w.example', getKey: () => 'KEY', fetchFn });
  assert.deepEqual(await api.get('config'), { status: 200, data: { ok: true } });
  assert.deepEqual(await api.post('empty', { a: 1 }), { status: 200, data: null });
  assert.equal(seen[0].init.headers.Authorization, 'Bearer KEY');
  assert.equal(seen[1].init.headers['Content-Type'], 'application/json');
  assert.equal(seen[1].init.body, '{"a":1}');
});

/* ---------- fake Drive ---------- */

const MIB = 1048576;
const SESSION = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=test';

function fakeDrive({ exposeRange = true, breakAck = false, throwAt = null } = {}) {
  const state = { stored: 0, requests: 0, meta: null };
  const reply = (status, range, body) => new Response(body ?? null, { status, headers: range === null || !exposeRange ? {} : { Range: range } });
  state.fetchFn = async (url, init) => {
    state.requests++;
    if (throwAt !== null && state.requests === throwAt) throw new TypeError('Failed to fetch');
    const header = init.headers['Content-Range'];
    if (header.startsWith('bytes */')) return reply(308, state.stored ? `bytes=0-${state.stored - 1}` : null);
    const [, start, end, total] = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(header).map(Number);
    if (start !== state.stored || init.body.size !== end - start + 1) return reply(400, null);
    state.stored = end + 1;
    if (state.stored === total) {
      state.meta = { id: 'file1', name: 'a.bin', size: String(total), md5Checksum: 'm', modifiedTime: state.modifiedTime, createdTime: new Date().toISOString() };
      return reply(200, null, JSON.stringify(state.meta));
    }
    return reply(308, `bytes=0-${breakAck ? state.stored - 2 : state.stored - 1}`);
  };
  return state;
}

const makeFile = (size, lastModified = Date.UTC(2026, 0, 2, 3, 4, 5)) => new File([new Uint8Array(size).map((_, i) => i % 251)], 'a.bin', { type: 'video/mp4', lastModified });

test('upload: three chunks complete with 308, 308, 200', async () => {
  const drive = fakeDrive();
  const file = makeFile(2.5 * MIB);
  const r = await uploadFromOffset({ fetchFn: drive.fetchFn, sessionUrl: SESSION, file, chunkSize: MIB });
  assert.equal(r.complete, true);
  assert.deepEqual(r.chunks.map((c) => c.status), [308, 308, 200]);
  assert.equal(r.finalBody.id, 'file1');
  const s = summarizeChunks(r.chunks);
  assert.deepEqual([s.chunks, s.statuses[308], s.statuses[200], s.rangeReadableInBrowser], [3, 2, 1, 'yes']);
});

test('upload: stopAfter pauses, a status query finds the offset, resume completes', async () => {
  const drive = fakeDrive();
  const file = makeFile(2.5 * MIB);
  const first = await uploadFromOffset({ fetchFn: drive.fetchFn, sessionUrl: SESSION, file, chunkSize: MIB, stopAfter: 1 });
  assert.deepEqual([first.complete, first.stoppedEarly, first.offset], [false, true, MIB]);
  const api = { post: async () => ({ status: 200, data: { ok: true, status: 308, range: `bytes=0-${MIB - 1}`, complete: false } }) };
  const found = await queryOffset({ fetchFn: drive.fetchFn, api, sessionUrl: SESSION, size: file.size });
  assert.deepEqual([found.directOffset, found.proxyOffset, found.decision, found.directRangeReadable], [MIB, MIB, 'browser-reads-range', true]);
  const rest = await uploadFromOffset({ fetchFn: drive.fetchFn, sessionUrl: SESSION, file, chunkSize: MIB, startOffset: found.proxyOffset });
  assert.equal(rest.complete, true);
});

test('resume: when Range is hidden from the browser the Worker proxy decides', async () => {
  const drive = fakeDrive({ exposeRange: false });
  const file = makeFile(2.5 * MIB);
  const first = await uploadFromOffset({ fetchFn: drive.fetchFn, sessionUrl: SESSION, file, chunkSize: MIB, stopAfter: 1 });
  assert.equal(summarizeChunks(first.chunks).rangeReadableInBrowser, 'no');
  const api = { post: async () => ({ status: 200, data: { ok: true, status: 308, range: `bytes=0-${MIB - 1}`, complete: false } }) };
  const found = await queryOffset({ fetchFn: drive.fetchFn, api, sessionUrl: SESSION, size: file.size });
  assert.deepEqual([found.directOffset, found.directRangeReadable, found.proxyOffset, found.decision], [null, false, MIB, 'use-worker-status-proxy']);
});

test('upload: acknowledged offset mismatch and network failure are reported, not hidden', async () => {
  const file = makeFile(2.5 * MIB);
  const mismatch = await uploadFromOffset({ fetchFn: fakeDrive({ breakAck: true }).fetchFn, sessionUrl: SESSION, file, chunkSize: MIB });
  assert.equal(mismatch.failed.name, 'AckMismatch');
  const blocked = await uploadFromOffset({ fetchFn: fakeDrive({ throwAt: 1 }).fetchFn, sessionUrl: SESSION, file, chunkSize: MIB });
  assert.equal(blocked.failed.name, 'TypeError');
  assert.equal(blocked.chunks.length, 0);
});

test('S-2 and integrity evaluations', async () => {
  const modified = Date.UTC(2026, 0, 2, 3, 4, 5);
  const ok = evaluateS2(modified, { modifiedTime: new Date(modified).toISOString(), createdTime: new Date().toISOString() });
  assert.deepEqual([ok.modifiedPreserved, ok.createdIsUploadTime, ok.pickerLastModifiedLooksFresh], [true, true, false]);
  assert.equal(evaluateS2(modified, { modifiedTime: new Date().toISOString() }).modifiedPreserved, false);
  assert.equal(evaluateS2(Date.now(), { modifiedTime: new Date().toISOString() }).pickerLastModifiedLooksFresh, true);
  assert.equal(evaluateS2(modified, null).diffMs, null);
  const file = makeFile(1000);
  const sha = await sha256Hex(file);
  assert.equal(sha.length, 64);
  assert.deepEqual(evaluateIntegrity(1000, sha, { size: '1000', md5Checksum: 'x', sha256Checksum: sha.toUpperCase() }), { sizeMatches: true, md5Present: true, sha256Present: true, sha256Matches: true });
  assert.equal(evaluateIntegrity(1000, sha, { size: '1000', sha256Checksum: 'dead' }).sha256Matches, false);
  assert.equal(evaluateIntegrity(1000, null, { size: '999' }).sizeMatches, false);
});

/* ---------- orchestration: upload, stop, "reload", resume, cleanup ---------- */

function fakeWorkerApi(drive) {
  const calls = [];
  return {
    calls,
    post: async (route, payload) => {
      calls.push(route);
      const ok = (data) => ({ status: 200, data: { ok: true, ...data } });
      if (route === 'folder') return ok({ folderId: 'F'.repeat(20) });
      if (route === 'session') return ok({ sessionUrl: SESSION, forwardedOrigin: 'https://site.example', driveAllowOrigin: 'https://site.example' });
      if (route === 'status') return ok({ status: 308, range: drive.stored ? `bytes=0-${drive.stored - 1}` : null, complete: false });
      if (route === 'meta') return ok({ file: { ...drive.meta, sha256Checksum: payload.sha }, checksumFieldsAccepted: true });
      return ok({ deleted: true });
    },
  };
}
const memoryKv = () => { const m = new Map(); return { get: async (k) => m.get(k), put: async (k, v) => { m.set(k, v); }, del: async (k) => { m.delete(k); }, m }; };

test('runUpload then runResume: S-1 info, S-3 pass, S-2 and integrity recorded', async () => {
  const drive = fakeDrive();
  const file = makeFile(2.5 * MIB);
  drive.modifiedTime = new Date(file.lastModified).toISOString();
  const api = fakeWorkerApi(drive);
  const kv = memoryKv();
  const report = createReport();
  const lines = [];
  const common = { api, fetchFn: drive.fetchFn, kv, token: 'ya29.' + 'x'.repeat(30), report, log: (l) => lines.push(l) };
  await runUpload({ ...common, file, chunkSize: MIB, stopAfter: 1 });
  assert.equal(report.get('S-1').status, 'INFO');
  assert.equal((await kv.get('resume')).sessionUrl, SESSION);
  await runResume({ ...common, file });
  assert.equal(report.get('S-3').status, 'PASS');
  assert.equal(report.get('S-3b').status, 'PASS');
  assert.equal(report.get('S-2').status, 'PASS');
  assert.equal(await kv.get('resume'), undefined);
  await cleanupFolders({ api, kv, token: 'ya29.' + 'x'.repeat(30), log: (l) => lines.push(l) });
  assert.ok(api.calls.includes('cleanup'));
  assert.match(lines.at(-1), /Deleted 1 spike folder/);
});

test('runUpload in one go records S-1 PASS; a blocked browser records S-1 FAIL with a CORS hint', async () => {
  const file = makeFile(2.5 * MIB);
  const okDrive = fakeDrive();
  okDrive.modifiedTime = new Date(file.lastModified).toISOString();
  const report = createReport();
  await runUpload({ api: fakeWorkerApi(okDrive), fetchFn: okDrive.fetchFn, kv: memoryKv(), token: 'ya29.' + 'x'.repeat(30), file, chunkSize: MIB, stopAfter: 0, report, log: () => {} });
  assert.equal(report.get('S-1').status, 'PASS');
  const blocked = fakeDrive({ throwAt: 1 });
  const bad = createReport();
  await runUpload({ api: fakeWorkerApi(blocked), fetchFn: blocked.fetchFn, kv: memoryKv(), token: 'ya29.' + 'x'.repeat(30), file, chunkSize: MIB, stopAfter: 0, report: bad, log: () => {} });
  assert.equal(bad.get('S-1').status, 'FAIL');
  assert.match(bad.get('S-1').details.hint, /CORS/);
  const empty = createReport();
  const lines = [];
  await runUpload({ api: fakeWorkerApi(okDrive), fetchFn: okDrive.fetchFn, kv: memoryKv(), token: 'x', file: makeFile(0), chunkSize: MIB, stopAfter: 0, report: empty, log: (l) => lines.push(l) });
  assert.match(lines[0], /non-empty/);
});
