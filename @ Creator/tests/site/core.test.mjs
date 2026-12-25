/*
 * Purpose: unit tests for the pure browser helpers: route, lang, chunks, format.
 * Added: v1.0.0
 * Notes: chunk math follows Drive's rule (multiples of 256 KiB except the last chunk).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyPath, DOOR_MIN_LENGTH } from '../../../public/js/core/route.js';
import { pickLang, lookup, applyStrings } from '../../../public/js/core/lang.js';
import * as C from '../../../public/js/core/chunks.js';
import { formatBytes, formatDuration } from '../../../public/js/core/format.js';

test('route: short codes, /s/ prefix, door candidates and plain misses', () => {
  assert.deepEqual(classifyPath('/abc123xyz0'), { kind: 'code', code: 'abc123xyz0' });
  assert.deepEqual(classifyPath('/s/abc123xyz0/'), { kind: 'code', code: 'abc123xyz0' });
  assert.deepEqual(classifyPath('/a'), { kind: 'code', code: 'a' });
  assert.equal(classifyPath(`/s/${'x'.repeat(100)}`).kind, 'code');
  assert.equal(classifyPath(`/${'x'.repeat(40)}`).kind, 'door', 'too long for a bare code');
  assert.equal(classifyPath('/ABC123XYZ0').kind, 'missing');
  assert.equal(classifyPath('/robots.txt').kind, 'missing');
  assert.equal(classifyPath('/a/b/c').kind, 'missing');
  assert.equal(classifyPath('/s/No').kind, 'missing');
  const long = 'x'.repeat(DOOR_MIN_LENGTH);
  assert.deepEqual(classifyPath(`/${long}`), { kind: 'door', path: long });
  assert.equal(classifyPath('/').kind, 'missing');
  // v1.2.0: /admin is its own kind; nothing else near it is
  assert.deepEqual(classifyPath('/admin'), { kind: 'admin' });
  assert.deepEqual(classifyPath('/admin/'), { kind: 'admin' });
  assert.deepEqual(classifyPath('/ADMIN'), { kind: 'admin' });
  assert.equal(classifyPath('/administrator').kind, 'code');
  assert.equal(classifyPath('/admin/x').kind, 'missing');
  assert.equal(classifyPath('/hub.html').kind, 'missing');
});

test('lang: preference order, regions, fallback', () => {
  assert.equal(pickLang(['bn-BD', 'en']), 'bn');
  assert.equal(pickLang(['fr', 'en-US']), 'en');
  assert.equal(pickLang(['fr', 'de']), 'en');
  assert.equal(pickLang([]), 'en');
  assert.equal(pickLang(undefined), 'en');
});

test('lang: lookup and applyStrings use text only', () => {
  const strings = { a: { b: 'hello <b>x</b>' } };
  assert.equal(lookup(strings, 'a.b'), 'hello <b>x</b>');
  assert.equal(lookup(strings, 'a.c'), undefined);
  assert.equal(lookup(strings, 'z.y.x'), undefined);
  const node = { dataset: { i18n: 'a.b' }, hidden: true, textContent: '' };
  applyStrings({ querySelectorAll: () => [node] }, strings);
  assert.equal(node.textContent, 'hello <b>x</b>');
  assert.equal(node.hidden, false);
  const missing = { dataset: { i18n: 'nope' }, hidden: true, textContent: '' };
  applyStrings({ querySelectorAll: () => [missing] }, strings);
  assert.equal(missing.hidden, true);
});

test('chunks: sizes are rounded down to 256 KiB multiples', () => {
  assert.equal(C.normalizeChunkSize(8 * C.MIB), 8 * C.MIB);
  assert.equal(C.normalizeChunkSize(300 * C.KIB), 256 * C.KIB);
  assert.equal(C.normalizeChunkSize(1), 256 * C.KIB);
});

test('chunks: plan covers the file exactly, only the last chunk may be short', () => {
  const total = 20 * C.MIB + 123;
  const plan = C.planChunks(total, 8 * C.MIB);
  assert.equal(plan.length, 3);
  assert.deepEqual(plan.map((c) => c.isLast), [false, false, true]);
  assert.equal(plan[0].start, 0);
  assert.equal(plan.at(-1).end, total);
  for (let i = 1; i < plan.length; i++) assert.equal(plan[i].start, plan[i - 1].end);
  for (const c of plan.slice(0, -1)) assert.equal((c.end - c.start) % C.GRANULARITY, 0);
});

test('chunks: exact multiples, tiny files, empty files, resume offsets', () => {
  assert.equal(C.planChunks(16 * C.MIB, 8 * C.MIB).length, 2);
  assert.deepEqual(C.planChunks(10, 8 * C.MIB), [{ index: 0, start: 0, end: 10, isLast: true }]);
  assert.deepEqual(C.planChunks(0), [{ index: 0, start: 0, end: 0, isLast: true }]);
  const resumed = C.planChunks(20 * C.MIB, 8 * C.MIB, 8 * C.MIB);
  assert.equal(resumed[0].start, 8 * C.MIB);
  assert.equal(resumed.length, 2);
  assert.deepEqual(C.planChunks(5, 8 * C.MIB, 5), []);
  assert.throws(() => C.planChunks(10, 8 * C.MIB, 11), RangeError);
  assert.throws(() => C.planChunks(-1), RangeError);
  assert.throws(() => C.planChunks(1.5), RangeError);
});

test('chunks: Content-Range and Range handling', () => {
  assert.equal(C.contentRange(0, 8 * C.MIB, 20 * C.MIB), `bytes 0-${8 * C.MIB - 1}/${20 * C.MIB}`);
  assert.equal(C.contentRange(0, 0, 0), 'bytes */0');
  assert.equal(C.statusRange(1234), 'bytes */1234');
  assert.equal(C.nextOffsetFromRange('bytes=0-8388607'), 8388608);
  assert.equal(C.nextOffsetFromRange(null), 0);
  assert.equal(C.nextOffsetFromRange(''), 0);
  assert.equal(C.nextOffsetFromRange('bytes=5-9'), null);
  assert.equal(C.nextOffsetFromRange('garbage'), null);
});

test('format: sizes and durations', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1536), '1.50 KB');
  assert.equal(formatBytes(8 * 1024 * 1024), '8.00 MB');
  assert.equal(formatBytes(150 * 1024 * 1024), '150 MB');
  assert.equal(formatBytes(-5), '0 B');
  assert.equal(formatDuration(250), '250 ms');
  assert.equal(formatDuration(2500), '2.5 s');
  assert.equal(formatDuration(125000), '2 min 5 s');
});
