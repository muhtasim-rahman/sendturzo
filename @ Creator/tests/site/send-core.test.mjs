/*
 * Purpose: tests of the small pure parts of the sender's page: the speed meter, the adaptive chunk size, how Drive's answers are read, and
 *   the file helpers (kinds, matching a file again after a reload).
 * Added: v1.3.0
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSpeedMeter, etaSeconds } from '../../../public/js/send/speed.js';
import { MAX_CHUNK, MIB, MIN_CHUNK, adaptiveChunk } from '../../../public/js/core/chunks.js';
import { readAnswer, putChunk, askOffset } from '../../../public/js/send/drive-put.js';
import { fileKind, sameFile, validateFiles } from '../../../public/js/send/files.js';

test('speed meter: a moving average, never below one second of history, forgets old bytes', () => {
  const m = createSpeedMeter(5000);
  assert.equal(m.speed(0), 0);
  m.add(1000, 0);
  assert.equal(m.speed(100), 1000, 'less than a second of history counts as one second');
  m.add(4000, 2000);
  assert.equal(m.speed(2000), 2500, '5000 bytes over 2 seconds');
  assert.equal(m.speed(9000), 0, 'everything is older than the window');
  assert.equal(etaSeconds(10_000, 2500), 4);
  assert.equal(etaSeconds(10_000, 0), null);
  assert.equal(etaSeconds(-1, 100), null);
});

test('adaptiveChunk: about 8 seconds of data, between 1 and 16 MiB, in whole 256 KiB steps', () => {
  assert.equal(adaptiveChunk(0), 8 * MIB, 'no speed yet gives the default');
  assert.equal(adaptiveChunk(10 * 1024), MIN_CHUNK, 'a very slow line still sends 1 MiB');
  assert.equal(adaptiveChunk(100 * MIB), MAX_CHUNK);
  const mid = adaptiveChunk(500 * 1024);
  assert.ok(mid >= MIN_CHUNK && mid <= MAX_CHUNK && mid % (256 * 1024) === 0);
});

test('readAnswer: Drive answers become more / done / retry / dead', () => {
  assert.deepEqual(readAnswer(308, 'bytes=0-8388607', ''), { status: 'more', next: 8388608 });
  assert.deepEqual(readAnswer(308, null, ''), { status: 'more', next: 0 }, 'no Range header means Drive holds nothing yet');
  assert.deepEqual(readAnswer(308, 'junk', ''), { status: 'retry' });
  assert.deepEqual(readAnswer(200, null, '{"id":"abc","size":"5"}'), { status: 'done', file: { id: 'abc', size: '5' } });
  assert.deepEqual(readAnswer(201, null, '{"id":"abc"}').status, 'done');
  assert.deepEqual(readAnswer(200, null, 'not json'), { status: 'dead' });
  assert.deepEqual(readAnswer(200, null, '{"name":"x"}'), { status: 'dead' }, 'a finished upload without an id cannot be confirmed');
  for (const s of [404, 410, 400, 401, 403]) assert.equal(readAnswer(s, null, '').status, 'dead', String(s));
  for (const s of [0, 408, 429, 500, 502, 503]) assert.equal(readAnswer(s, null, '').status, 'retry', String(s));
});

class FakeXhr {
  constructor(script) {
    this.script = script;
    this.headers = {};
    this.upload = {};
  }
  open(method, url) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(k, v) {
    this.headers[k] = v;
  }
  getResponseHeader(k) {
    return k === 'Range' ? this.script.range ?? null : null;
  }
  abort() {
    this.onabort?.();
  }
  send(body) {
    this.body = body;
    queueMicrotask(() => {
      if (this.script.error) return this.onerror();
      this.upload.onprogress?.({ loaded: 5 });
      this.status = this.script.status;
      this.responseText = this.script.text ?? '';
      this.onload();
    });
  }
}

test('putChunk and askOffset: the right headers, no Authorization, progress, errors, abort', async () => {
  let made;
  const factory = (script) => () => (made = new FakeXhr(script));
  const seen = [];
  const res = await putChunk({ session: 'https://x/s', blob: 'B', start: 0, end: 10, total: 25, onProgress: (n) => seen.push(n), xhrFactory: factory({ status: 308, range: 'bytes=0-9' }) });
  assert.deepEqual(res, { status: 'more', next: 10 });
  assert.equal(made.method, 'PUT');
  assert.equal(made.headers['Content-Range'], 'bytes 0-9/25');
  assert.ok(!('Authorization' in made.headers), 'the session address is the permission; no token is sent');
  assert.deepEqual(seen, [5]);
  assert.deepEqual(await askOffset({ session: 'https://x/s', total: 25, xhrFactory: factory({ status: 308 }) }), { status: 'more', next: 0 });
  assert.equal(made.headers['Content-Range'], 'bytes */25');
  assert.deepEqual(await putChunk({ session: 's', blob: 'B', start: 0, end: 1, total: 1, xhrFactory: factory({ error: true }) }), { status: 'retry' });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(putChunk({ session: 's', blob: 'B', start: 0, end: 1, total: 1, signal: controller.signal, xhrFactory: factory({ status: 200 }) }), { name: 'AbortError' });
});

test('fileKind: the icon family of a file by its type or its ending', () => {
  assert.equal(fileKind({ name: 'a.JPG', type: '' }), 'image');
  assert.equal(fileKind({ name: 'a', type: 'video/mp4' }), 'video');
  assert.equal(fileKind({ name: 'a.mp3', type: '' }), 'audio');
  assert.equal(fileKind({ name: 'a.pdf', type: 'application/pdf' }), 'pdf');
  assert.equal(fileKind({ name: 'notes.txt', type: 'text/plain' }), 'text');
  assert.equal(fileKind({ name: 'a.zip', type: 'application/zip' }), 'other');
});

test('sameFile: a file chosen again after a reload is matched by name, size and last-modified time', () => {
  const was = { name: 'a.mp4', size: 100, modified: 5 };
  assert.ok(sameFile(was, { name: 'a.mp4', size: 100, lastModified: 5 }));
  assert.ok(!sameFile(was, { name: 'a.mp4', size: 101, lastModified: 5 }));
  assert.ok(!sameFile(was, { name: 'b.mp4', size: 100, lastModified: 5 }));
  assert.ok(!sameFile(was, { name: 'a.mp4', size: 100, lastModified: 6 }));
});

test('validateFiles: empty files are skipped; limits are explained before anything is sent', () => {
  const limits = { fileSize: 1000, files: 3, total: 2500 };
  const f = (name, size) => ({ name, size });
  const res = validateFiles([f('ok1', 800), f('empty', 0), f('big', 5000), f('ok2', 900), f('ok3', 900), f('ok4', 100), f('ok5', 100)], { files: 0, bytes: 0 }, limits);
  assert.deepEqual(res.accepted.map((x) => x.name), ['ok1', 'ok2', 'ok4']);
  assert.deepEqual(res.refused.map((r) => [r.file.name, r.reason]), [['empty', 'empty'], ['big', 'too_large'], ['ok3', 'too_big_total'], ['ok5', 'too_many_files']]);
});
