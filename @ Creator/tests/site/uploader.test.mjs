/*
 * Purpose: tests of the upload engine (public/js/send/uploader.js) against a fake Worker and a fake Drive: chunks, retry and resync, a dead
 *   session, pause and resume, the owner closing the link, integrity failures, the limit of files at once, removing, stopping, resuming after a reload.
 * Added: v1.3.0
 * Notes: the clock and the waits are fakes, so nothing sleeps; "Drive" keeps how many bytes each session holds, like the real one, and the
 *   tests can make its next answers fail on purpose.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createUploader } from '../../../public/js/send/uploader.js';
import { MIB } from '../../../public/js/core/chunks.js';

const abortError = () => new DOMException('aborted', 'AbortError');
const blobOf = (size) => new Blob([new Uint8Array(size)]);
const entry = (id, size, extra = {}) => ({ id, source: blobOf(size), name: `${id}.bin`, size, type: 'application/octet-stream', modified: 1_700_000_000_000, ...extra });
const tick = () => new Promise((r) => setImmediate(r));
async function until(check, what = 'condition') {
  for (let i = 0; i < 400; i++) {
    if (check()) return;
    await tick();
  }
  assert.fail(`timed out waiting for ${what}`);
}

/** A Drive that holds bytes per session. `script` is a list of outcomes for the next `put` calls: 'ok' (default), 'retry', 'dead', 'hang'. */
function world({ linkState = 'ready', sizeCheck = false } = {}) { // sizeCheck: report progress (which makes the speed, and so the chunk size, change)
  const w = {
    sessions: new Map(),
    starts: [],
    done: [],
    puts: [],
    asks: [],
    ended: 0,
    script: [],
    state: linkState,
    holds: [], // functions that release a hanging put
    doneError: null,
  };
  w.api = {
    async fileStart(body) {
      if (w.startError) throw w.startError;
      w.starts.push(body);
      const session = `s${w.starts.length}`;
      w.sessions.set(session, { size: body.size, held: 0, file: null });
      return { key: `k${w.starts.length}`, session };
    },
    async fileDone(body) {
      if (w.doneError) throw w.doneError;
      w.done.push(body);
      return { ok: true };
    },
    async end() {
      w.ended++;
      return { ok: true, files: w.done.length };
    },
    async status() {
      return { ok: true, state: w.state };
    },
  };
  w.put = ({ session, blob, start, end, total, onProgress, signal }) => {
    w.puts.push({ session, start, end });
    const s = w.sessions.get(session);
    const outcome = w.script.shift() || 'ok';
    if (outcome === 'dead') return Promise.resolve({ status: 'dead' });
    if (outcome === 'retry') return Promise.resolve({ status: 'retry' });
    if (outcome === 'hang') {
      return new Promise((resolve, reject) => {
        const release = () => resolve(w.put.real({ session, start, end, total, onProgress }));
        w.holds.push(release);
        signal.addEventListener('abort', () => reject(abortError()), { once: true });
      });
    }
    return Promise.resolve(w.put.real({ session, start, end, total, onProgress, blob }));
  };
  w.put.real = ({ session, start, end, total, onProgress }) => {
    const s = w.sessions.get(session);
    if (start !== s.held) return { status: 'more', next: s.held };
    if (sizeCheck) onProgress?.(end - start);
    s.held = end;
    if (end === total) {
      s.file = { id: `drive-${session}`, size: String(total) };
      return { status: 'done', file: s.file };
    }
    return { status: 'more', next: end };
  };
  w.ask = ({ session, total }) => {
    w.asks.push(session);
    const s = w.sessions.get(session);
    if (!s) return Promise.resolve({ status: 'dead' });
    if (s.file) return Promise.resolve({ status: 'done', file: s.file });
    return Promise.resolve({ status: 'more', next: s.held });
  };
  return w;
}

function engine(w, options = {}) {
  const snapshots = [];
  let poll = null;
  const up = createUploader({
    api: w.api,
    put: w.put,
    ask: w.ask,
    sleep: async (ms, signal) => {
      if (signal && signal.aborted) throw abortError();
      await tick();
    },
    now: (() => { let t = 1000; return () => (t += 10); })(),
    every: (fn) => { poll = fn; return () => { poll = null; }; },
    onChange: (s) => snapshots.push(s),
    random: () => 0.5,
    ...options,
  });
  return { up, snapshots, poll: () => poll?.() };
}
const states = (up) => Object.fromEntries(up.snapshot().files.map((f) => [f.id, f.state]));

test('two files go up in chunks, are confirmed, and the send is ended once', async () => {
  const w = world();
  const { up } = engine(w);
  up.add([entry('a', 17 * MIB), entry('b', 1000)]);
  up.start();
  await until(() => up.snapshot().state === 'finished');
  assert.deepEqual(w.puts.filter((p) => p.session === 's1').map((p) => [p.start, p.end]), [[0, 8 * MIB], [8 * MIB, 16 * MIB], [16 * MIB, 17 * MIB]]);
  assert.deepEqual(w.done.map((d) => d.id).sort(), ['drive-s1', 'drive-s2']);
  assert.equal(w.ended, 1);
  assert.deepEqual(states(up), { a: 'done', b: 'done' });
  assert.equal(up.snapshot().sent, up.snapshot().total);
  assert.ok(w.starts[0].modified === 1_700_000_000_000 && w.starts[0].name === 'a.bin');
});

test('at most three files are in flight at once', async () => {
  const w = world();
  const { up } = engine(w);
  w.script = ['hang', 'hang', 'hang', 'hang', 'hang'];
  up.add(['a', 'b', 'c', 'd', 'e'].map((id) => entry(id, 1000)));
  up.start();
  await until(() => w.holds.length >= 3);
  await tick();
  assert.equal(w.holds.length, 3, 'a fourth file waits for a free place');
  assert.equal(Object.values(states(up)).filter((s) => s === 'uploading').length, 3);
  while (up.snapshot().state !== 'finished') {
    w.holds.splice(0).forEach((release) => release());
    await tick();
  }
  assert.equal(w.done.length, 5);
});

test('a failed chunk is retried after asking Drive where it stands, with no byte sent twice for nothing', async () => {
  const w = world();
  const { up } = engine(w);
  w.script = ['ok', 'retry'];
  up.add([entry('a', 17 * MIB)]);
  up.start();
  await until(() => up.snapshot().state === 'finished');
  assert.ok(w.asks.length >= 1, 'asked Drive for its offset after the failure');
  assert.deepEqual(w.puts.map((p) => p.start), [0, 8 * MIB, 8 * MIB, 16 * MIB], 'the failed chunk is sent again from where Drive stands');
});

test('a dead session gets a new one, the file starts over, and the Worker is told it is a retry', async () => {
  const w = world();
  const { up } = engine(w);
  w.script = ['ok', 'dead'];
  up.add([entry('a', 17 * MIB)]);
  up.start();
  await until(() => up.snapshot().state === 'finished');
  assert.equal(w.starts.length, 2);
  assert.equal(w.starts[1].retryOf, 'k1');
  assert.deepEqual(w.puts.filter((p) => p.session === 's2').map((p) => p.start), [0, 8 * MIB, 16 * MIB]);
  assert.deepEqual(w.done.map((d) => d.id), ['drive-s2']);
});

test('too many failures fail the file; the engine waits for the sender, Retry works, finishNow ends the send', async () => {
  const w = world();
  const { up } = engine(w, { maxTries: 3 });
  w.script = ['retry', 'retry', 'retry', 'retry', 'retry', 'retry'];
  up.add([entry('a', 1000), entry('b', 2000)]);
  up.start();
  await until(() => up.snapshot().state === 'attention');
  assert.equal(w.ended, 0, 'not ended while the sender may still retry');
  const failed = up.snapshot().files.filter((f) => f.state === 'failed');
  assert.ok(failed.length >= 1 && failed.every((f) => f.error === 'network'));
  w.script = [];
  for (const f of failed) up.retry(f.id);
  await until(() => up.snapshot().state === 'finished');
  assert.deepEqual(states(up), { a: 'done', b: 'done' });
  assert.equal(w.ended, 1);

  const w2 = world();
  const e2 = engine(w2, { maxTries: 2 });
  w2.script = ['retry', 'retry', 'retry'];
  e2.up.add([entry('x', 1000)]);
  e2.up.start();
  await until(() => e2.up.snapshot().state === 'attention');
  e2.up.finishNow();
  await until(() => e2.up.snapshot().state === 'finished');
  assert.equal(w2.ended, 1);
});

test('pause aborts what is in flight and keeps the progress; resume asks Drive and continues', async () => {
  const w = world();
  const { up } = engine(w);
  up.add([entry('a', 17 * MIB)]);
  w.script = ['ok', 'hang'];
  up.start();
  await until(() => w.holds.length === 1);
  up.pause();
  await until(() => states(up).a === 'queued');
  assert.equal(up.snapshot().state, 'paused');
  const before = w.puts.length;
  await tick();
  assert.equal(w.puts.length, before, 'nothing is sent while paused');
  w.holds.length = 0;
  up.resume();
  await until(() => up.snapshot().state === 'finished');
  assert.ok(w.asks.length >= 1, 'asked Drive where it stands after the pause');
  assert.deepEqual(w.done.map((d) => d.id), ['drive-s1']);
  assert.equal(w.starts.length, 1, 'the same session was kept');
});

test('the owner closing the link stops running files; what was sent stays and the send is ended', async () => {
  const w = world();
  const e = engine(w);
  e.up.add([entry('a', 17 * MIB), entry('b', 1000), entry('c', 1000), entry('d', 1000)]);
  w.script = ['hang', 'hang', 'hang'];
  e.up.start();
  await until(() => w.holds.length === 3);
  w.state = 'paused';
  await e.poll();
  await until(() => e.up.snapshot().state === 'closed' && w.ended === 1);
  assert.equal(e.up.snapshot().closedState, 'paused');
  assert.equal(states(e.up).d, 'queued', 'a file that never started is not started');
  assert.equal(w.starts.length, 3);
});

test('a refusal from the Worker at file start closes the send; other refusals fail only that file', async () => {
  const w = world();
  w.startError = Object.assign(new Error('closed'), { code: 'closed', status: 409, state: 'stopped' });
  const e = engine(w);
  e.up.add([entry('a', 1000)]);
  e.up.start();
  await until(() => e.up.snapshot().state === 'closed' || e.up.snapshot().state === 'finished');
  assert.equal(e.up.snapshot().closedState, 'stopped');

  const w2 = world();
  w2.startError = Object.assign(new Error('too_large'), { code: 'too_large', status: 400 });
  const e2 = engine(w2);
  e2.up.add([entry('a', 1000)]);
  e2.up.start();
  await until(() => e2.up.snapshot().state === 'attention');
  assert.equal(e2.up.snapshot().files[0].error, 'too_large');
});

test('integrity: a file the Worker cannot confirm fails with that reason', async () => {
  const w = world();
  w.doneError = Object.assign(new Error('integrity'), { code: 'integrity', status: 409 });
  const e = engine(w);
  e.up.add([entry('a', 1000)]);
  e.up.start();
  await until(() => e.up.snapshot().state === 'attention');
  assert.equal(e.up.snapshot().files[0].error, 'integrity');
  w.doneError = null;
  e.up.retry('a');
  await until(() => e.up.snapshot().state === 'finished');
  assert.equal(w.starts[1].retryOf, 'k1', 'a retry after a failed check uploads again on a new session, marked as a retry of the first');
});

test('temporary Worker trouble is waited out; a network failure waits for the page to be online', async () => {
  const w = world();
  let calls = 0;
  const real = w.api.fileStart;
  w.api.fileStart = async (b) => {
    if (calls++ < 2) throw Object.assign(new Error('network'), { code: 'network', status: 0 });
    return real(b);
  };
  let waited = 0;
  const e = engine(w, { waitOnline: async () => { waited++; } });
  e.up.add([entry('a', 1000)]);
  e.up.start();
  await until(() => e.up.snapshot().state === 'finished');
  assert.equal(waited, 2);
  assert.equal(w.starts.length, 1);
});

test('removing a file before or during the send; a changed file fails', async () => {
  const w = world();
  const e = engine(w);
  e.up.add([entry('a', 1000), entry('b', 1000), entry('c', 1000), entry('d', 1000)]);
  e.up.remove('d');
  e.up.start();
  await until(() => e.up.snapshot().state === 'finished');
  assert.equal(states(e.up).d, 'cancelled');
  assert.equal(w.starts.length, 3);
  assert.equal(e.up.snapshot().total, 3000, 'removed files are not counted');

  const w2 = world();
  const e2 = engine(w2);
  const changed = entry('x', 2000);
  changed.size = 1000; // the file on disk is now a different size from what was declared
  e2.up.add([changed]);
  changed.source = blobOf(2000);
  e2.up.start();
  await until(() => e2.up.snapshot().state === 'attention');
  assert.equal(e2.up.snapshot().files[0].error, 'file_changed');
});

test('stop ends what is running, cancels the rest and ends the send', async () => {
  const w = world();
  const e = engine(w);
  e.up.add([entry('a', 1000), entry('b', 1000), entry('c', 1000), entry('d', 1000)]);
  w.script = ['hang', 'hang', 'hang'];
  e.up.start();
  await until(() => w.holds.length === 3);
  e.up.stop();
  await until(() => w.ended === 1);
  assert.equal(e.up.snapshot().state, 'stopped');
  assert.ok(Object.values(states(e.up)).every((s) => s === 'cancelled'));
});

test('after a reload a file with a known session first asks Drive for its offset and continues from there', async () => {
  const w = world();
  w.sessions.set('old', { size: 17 * MIB, held: 8 * MIB, file: null });
  const e = engine(w);
  e.up.add([entry('a', 17 * MIB, { resume: { key: 'kold', session: 'old' } })]);
  e.up.start();
  await until(() => e.up.snapshot().state === 'finished');
  assert.deepEqual(w.puts.map((p) => p.start), [8 * MIB, 16 * MIB]);
  assert.equal(w.starts.length, 0, 'no new session was needed');
  assert.deepEqual(w.done, [{ key: 'kold', id: 'drive-old' }]);
});

test('progress reports sent bytes and a speed while running', async () => {
  const w = world({ sizeCheck: true });
  const e = engine(w, { emitEveryMs: 0 });
  e.up.add([entry('a', 17 * MIB)]);
  e.up.start();
  await until(() => e.up.snapshot().state === 'finished');
  const mid = e.snapshots.find((s) => s.state === 'running' && s.sent > 0 && s.sent < s.total);
  assert.ok(mid, 'a running snapshot with partial progress was reported');
  assert.ok(mid.speed > 0);
  assert.equal(e.snapshots.at(-1).sent, 17 * MIB);
});
