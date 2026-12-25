/*
 * Purpose: tests for the open-time choices of a link (admin/duration.js) and the plain-English time helpers in core/format.js.
 * Added: v1.2.1
 * Notes: pure functions only; the chips and the amount field are checked by hand in a browser.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, MIN_SECONDS, MAX_SECONDS, customToSeconds, presetFor, splitCustom } from '../../../public/js/admin/duration.js';
import { formatSpan, formatLeft } from '../../../public/js/core/format.js';

test('duration: the presets are exactly the ones asked for, in order', () => {
  assert.deepEqual(PRESETS.map((p) => p.seconds), [3600, 86400, 7 * 86400, 30 * 86400]);
  assert.ok(PRESETS.every((p) => p.seconds >= MIN_SECONDS && p.seconds <= MAX_SECONDS));
});

test('duration: a custom amount becomes seconds, with a plain reason when it cannot', () => {
  assert.deepEqual(customToSeconds('45', 'minutes'), { seconds: 2700 });
  assert.deepEqual(customToSeconds(' 1.5 ', 'hours'), { seconds: 5400 });
  assert.deepEqual(customToSeconds('2', 'days'), { seconds: 172800 });
  assert.deepEqual(customToSeconds('5', 'minutes'), { seconds: 300 }, 'the shortest allowed');
  assert.deepEqual(customToSeconds('365', 'days'), { seconds: MAX_SECONDS }, 'the longest allowed');
  assert.equal(customToSeconds('4', 'minutes').error, 'short');
  assert.equal(customToSeconds('366', 'days').error, 'long');
  assert.equal(customToSeconds('', 'days').error, 'empty');
  for (const bad of ['abc', '-3', '1e3', '1,5', '0x10', '1.', '.5']) assert.equal(customToSeconds(bad, 'hours').error, 'number', bad);
  assert.equal(customToSeconds('3', 'weeks').error, 'number');
});

test('duration: a stored time opens as a preset when it is one, otherwise as a custom amount in the biggest even unit', () => {
  assert.equal(presetFor(7 * 86400).label, '7 days');
  assert.equal(presetFor(5400), null);
  assert.deepEqual(splitCustom(5400), { amount: '90', unit: 'minutes' });
  assert.deepEqual(splitCustom(2 * 3600), { amount: '2', unit: 'hours' });
  assert.deepEqual(splitCustom(10 * 86400), { amount: '10', unit: 'days' });
  assert.deepEqual(splitCustom(90000), { amount: '25', unit: 'hours' });
});

test('format: spans and time left read like a person would say them', () => {
  assert.equal(formatSpan(1800), '30 minutes');
  assert.equal(formatSpan(60), '1 minute');
  assert.equal(formatSpan(3600), '1 hour');
  assert.equal(formatSpan(5400), '1 h 30 min');
  assert.equal(formatSpan(12 * 3600), '12 hours');
  assert.equal(formatSpan(86400), '1 day');
  assert.equal(formatSpan(86400 + 7200), '1 d 2 h');
  assert.equal(formatSpan(7 * 86400), '7 days');
  assert.equal(formatSpan(86400 - 5), '1 day', 'never "23 h 60 min"');
  assert.equal(formatSpan(2 * 86400 - 60), '2 days', 'never "1 d 24 h"');
  assert.equal(formatSpan(0), '0 minutes');
  assert.equal(formatLeft(1000 + 1800, 1000), '30 minutes left');
  assert.equal(formatLeft(1000 + 30, 1000), 'Less than a minute left');
  assert.equal(formatLeft(1000, 1000), '');
  assert.equal(formatLeft(900, 1000), '');
});
