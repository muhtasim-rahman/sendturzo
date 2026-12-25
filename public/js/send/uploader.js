/*
 * Purpose: the upload engine of the sender's page: a queue of files sent straight to Drive in chunks, 2 or 3 at a time, with pause, resume,
 *   stop, retry, resuming after a dropped connection, and following the owner's Pause / Stop.
 * Added: v1.3.0
 * Notes: everything that touches the outside world is passed in (the Worker calls `api`, the Drive calls `put` and `ask`, `sleep`, the clock,
 *   a repeating timer), so the engine is tested alone with fakes (uploader.test.mjs). Nothing here knows about the page.
 *   Per file: ask the Worker for a Drive session (`api.fileStart`), send chunks of a size that follows the speed (core/chunks.js adaptiveChunk),
 *   and when Drive says the file is complete ask the Worker to confirm it (`api.fileDone`, the integrity check). A failed chunk is retried with
 *   growing, randomised waits (the page is offline: wait for it to come back); after a failure Drive is asked how much it really holds and the
 *   upload continues from there, so no byte is sent twice for no reason. A dead session (Drive forgot it) gets a new one and starts over, at most
 *   twice. Pause aborts the chunks in flight (Drive keeps what it got); Resume asks Drive where each file stands. About once a minute `api.status`
 *   is asked: when the owner paused, stopped or archived the link (or it ended), running files stop and the send is closed, and what was
 *   already sent stays. When every file is finished the send is ended once; if some files failed the engine waits (`attention`) so the sender
 *   can retry them, then `finish()` ends the send. States: idle, running, paused, attention, closed, stopped, finished.
 */
import { adaptiveChunk } from '../core/chunks.js';
import { createSpeedMeter, etaSeconds } from './speed.js';

const TERMINAL = new Set(['done', 'failed', 'cancelled']);
const FILE_FATAL = new Set(['too_large', 'too_many_files', 'too_big_total', 'bad_size', 'send_ended', 'bad_token', 'bad_request']);

class Interrupt extends Error {
  constructor(kind) {
    super(kind);
    this.kind = kind; // pause | close | stop | remove
  }
}
class Fail extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

/**
 * @param {object} deps
 * @param {{fileStart: Function, fileDone: Function, end: Function, status: Function}} deps.api the Worker calls for this send (the token is inside)
 * @param {Function} deps.put `putChunk` of drive-put.js
 * @param {Function} deps.ask `askOffset` of drive-put.js
 * @param {(ms: number, signal?: AbortSignal) => Promise<void>} deps.sleep rejects with an AbortError when the signal aborts
 * @param {() => number} [deps.now] milliseconds
 * @param {(fn: Function, ms: number) => (() => void)} [deps.every] repeating timer; returns a stop function
 * @param {() => Promise<void>} [deps.waitOnline] resolves when the page is online again
 */
export function createUploader({ api, put, ask, sleep, now = () => Date.now(), every = () => () => {}, waitOnline = async () => {}, onChange = () => {}, concurrency = 3, maxTries = 8, random = Math.random, statusEveryMs = 60000, emitEveryMs = 250 }) {
  const files = new Map();
  const meter = createSpeedMeter(5000);
  let state = 'idle';
  let closedState = '';
  let ended = false;
  let endResult = null;
  let stopStatus = null;
  let lastEmit = 0;
  let active = 0;

  const list = () => [...files.values()];
  function snapshot() {
    const t = now();
    const live = list().filter((f) => f.state !== 'cancelled');
    const sent = live.reduce((sum, f) => sum + Math.min(f.size, f.sent + f.live), 0);
    const total = live.reduce((sum, f) => sum + f.size, 0);
    const speed = state === 'running' ? meter.speed(t) : 0;
    return {
      state,
      closedState,
      sent,
      total,
      speed,
      eta: etaSeconds(total - sent, speed),
      end: endResult,
      files: list().map((f) => ({ id: f.id, name: f.name, size: f.size, type: f.type, sent: Math.min(f.size, f.sent + f.live), state: f.state, error: f.error })),
    };
  }
  function emit(force = false) {
    const t = now();
    if (!force && t - lastEmit < emitEveryMs) return;
    lastEmit = t;
    onChange(snapshot());
  }
  const setState = (next) => {
    if (state !== next) {
      state = next;
      emit(true);
    }
  };

  /* ---------- waiting and the Worker ---------- */
  const backoff = (tries) => Math.round(Math.min(30000, 1000 * 2 ** (tries - 1)) * (0.5 + random()));

  /** Throw when this file must stop what it is doing (paused, closed, stopped, removed). */
  function check(f) {
    if (f.removed) throw new Interrupt('remove');
    if (state === 'paused') throw new Interrupt('pause');
    if (state === 'closed') throw new Interrupt('close');
    if (state === 'stopped') throw new Interrupt('stop');
  }

  async function wait(f, ms) {
    try {
      await sleep(ms, f.abort.signal);
    } catch (error) {
      if (error && error.name === 'AbortError') {
        check(f);
        return;
      }
      throw error;
    }
  }

  /** A Worker call that is repeated for temporary trouble, and turns the Worker's refusals into the right outcome. */
  async function callApi(f, fn) {
    for (let tries = 1; ; tries++) {
      check(f);
      try {
        return await fn();
      } catch (error) {
        const code = error && error.code;
        if (code === 'closed') {
          if (state === 'running') close(String(error.state || 'stopped')); // the Worker says the link is closed: the whole send stops
          throw new Interrupt('close');
        }
        if (code === 'integrity') throw new Fail('integrity');
        if (FILE_FATAL.has(code)) throw new Fail(code);
        if (error && error.status === 401) throw new Fail('bad_token');
        if (tries >= maxTries) throw new Fail(code === 'network' ? 'network' : 'server');
        if (code === 'rate_limited') await wait(f, Math.max(1000, (error.retryAfter || 5) * 1000));
        else {
          if (code === 'network') await waitOnline();
          await wait(f, backoff(tries));
        }
      }
    }
  }

  /* ---------- one file ---------- */
  async function startSession(f) {
    const res = await callApi(f, () => api.fileStart({ name: f.name, size: f.size, type: f.type, modified: f.modified, ...(f.key ? { retryOf: f.key } : {}) }));
    f.key = res.key;
    f.session = res.session;
    f.sent = 0;
    f.live = 0;
    f.driveFile = null;
  }

  /** Ask Drive how much of the file it holds; handles the answers `retry` (wait, ask again) and `dead` (new session). */
  async function syncOffset(f) {
    for (let tries = 1; ; tries++) {
      check(f);
      let res;
      try {
        res = await ask({ session: f.session, total: f.size, signal: f.abort.signal });
      } catch (error) {
        if (error && error.name === 'AbortError') {
          check(f);
          continue;
        }
        throw error;
      }
      if (res.status === 'more') {
        f.sent = Math.min(res.next, f.size);
        f.live = 0;
        return;
      }
      if (res.status === 'done') {
        f.sent = f.size;
        f.live = 0;
        f.driveFile = res.file;
        return;
      }
      if (res.status === 'dead') return restart(f);
      if (tries >= maxTries) throw new Fail('network');
      await waitOnline();
      await wait(f, backoff(tries));
    }
  }

  async function restart(f) {
    f.restarts++;
    if (f.restarts > 2) throw new Fail('session');
    await startSession(f);
  }

  async function sendAll(f) {
    let tries = 0;
    while (f.sent < f.size) {
      check(f);
      if (f.source.size !== f.size) throw new Fail('file_changed');
      const start = f.sent;
      const end = Math.min(start + adaptiveChunk(meter.speed(now())), f.size);
      let seen = 0;
      let res;
      try {
        res = await put({
          session: f.session,
          blob: f.source.slice(start, end),
          start,
          end,
          total: f.size,
          signal: f.abort.signal,
          onProgress: (loaded) => {
            const delta = Math.max(0, loaded - seen);
            seen = Math.max(seen, loaded);
            f.live = Math.min(seen, end - start);
            meter.add(delta, now());
            emit();
          },
        });
      } catch (error) {
        if (error && error.name === 'AbortError') {
          f.live = 0;
          check(f);
          continue;
        }
        throw error;
      }
      f.live = 0;
      if (res.status === 'more') {
        tries = res.next > start ? 0 : tries + 1; // Drive moved nothing: that counts as a failed try
        f.sent = Math.min(res.next, f.size);
        if (tries >= maxTries) throw new Fail('network');
      } else if (res.status === 'done') {
        f.sent = f.size;
        f.driveFile = res.file;
      } else if (res.status === 'dead') {
        await restart(f);
      } else {
        tries++;
        if (tries >= maxTries) throw new Fail('network');
        await waitOnline();
        await wait(f, backoff(tries));
        await syncOffset(f);
      }
      emit();
    }
  }

  async function confirm(f) {
    if (!f.driveFile) {
      await syncOffset(f); // Drive finished it earlier: ask for its description
      if (!f.driveFile) throw new Fail('server');
    }
    await callApi(f, () => api.fileDone({ key: f.key, id: f.driveFile.id }));
  }

  async function runFile(f) {
    f.abort = new AbortController();
    f.state = 'starting';
    emit(true);
    try {
      if (!f.session) await startSession(f);
      else if (f.sent > 0 || f.resumed) await syncOffset(f);
      f.state = 'uploading';
      emit(true);
      if (!f.driveFile) await sendAll(f);
      f.state = 'verifying';
      emit(true);
      await confirm(f);
      f.state = 'done';
      f.sent = f.size;
      f.live = 0;
    } catch (error) {
      f.live = 0;
      if (error instanceof Interrupt) {
        if (error.kind === 'pause') {
          f.state = 'queued';
          f.resumed = true;
        } else if (error.kind === 'close') f.state = 'queued';
        else f.state = 'cancelled'; // stop or remove
      } else {
        f.state = 'failed';
        f.error = error instanceof Fail ? error.code : 'unknown';
      }
    } finally {
      active--;
      emit(true);
      pump();
    }
  }

  /* ---------- the queue ---------- */
  function pump() {
    if (state !== 'running') {
      if ((state === 'closed' || state === 'stopped') && active === 0) finish(); // the last running file has ended: now the send can end
      return;
    }
    for (const f of list()) {
      if (active >= concurrency) break;
      if (f.state === 'queued') {
        active++;
        runFile(f);
      }
    }
    settle();
  }

  /** When nothing is running or waiting: end the send, or wait for the sender to decide about failed files. */
  function settle() {
    if (state !== 'running' || active > 0 || list().some((f) => f.state === 'queued' || f.state === 'starting' || f.state === 'uploading' || f.state === 'verifying')) return;
    if (list().some((f) => f.state === 'failed')) setState('attention');
    else finish();
  }

  async function finish() {
    if (ended) return;
    ended = true;
    stopStatus?.();
    stopStatus = null;
    try {
      endResult = await api.end();
    } catch {
      endResult = null; // the files are in Drive either way; the record of the send is best effort here
    }
    setState(state === 'closed' ? 'closed' : state === 'stopped' ? 'stopped' : 'finished');
    emit(true);
  }

  async function pollStatus() {
    if (state !== 'running') return;
    try {
      const res = await api.status();
      if (res.state !== 'ready' && state === 'running') close(String(res.state));
    } catch {
      // a failed question is not an answer: keep going
    }
  }

  function close(reason) {
    closedState = reason;
    setState('closed');
    for (const f of list()) f.abort?.abort();
    pump();
  }

  return {
    /** @param {{id: string, source: Blob, name: string, size: number, type: string, modified: number, resume?: {key: string, session: string}}[]} entries */
    add(entries) {
      for (const e of entries) {
        if (files.has(e.id)) continue;
        files.set(e.id, { id: e.id, source: e.source, name: e.name, size: e.size, type: e.type || '', modified: e.modified || 0, key: e.resume?.key || null, session: e.resume?.session || null, resumed: Boolean(e.resume), state: 'queued', error: '', sent: 0, live: 0, tries: 0, restarts: 0, driveFile: null, abort: new AbortController(), removed: false });
      }
      emit(true);
    },
    remove(id) {
      const f = files.get(id);
      if (!f) return;
      f.removed = true;
      f.abort.abort();
      if (f.state !== 'uploading' && f.state !== 'starting' && f.state !== 'verifying') f.state = 'cancelled';
      emit(true);
      pump();
    },
    start() {
      if (state !== 'idle') return;
      state = 'running';
      stopStatus = every(pollStatus, statusEveryMs);
      emit(true);
      pump();
    },
    pause() {
      if (state !== 'running') return;
      setState('paused');
      for (const f of list()) f.abort.abort();
    },
    resume() {
      if (state !== 'paused' && state !== 'attention') return;
      setState('running');
      pump();
    },
    retry(id) {
      const f = files.get(id);
      if (!f || f.state !== 'failed') return;
      // A file that failed its check, or whose session died too often, is sent again on a new session (the Worker is told it is a retry);
      // any other failure keeps its session and carries on from what Drive holds.
      const again = f.error === 'integrity' || f.error === 'session' || f.error === 'file_changed';
      f.state = 'queued';
      f.error = '';
      f.restarts = 0;
      if (again) {
        f.session = null;
        f.sent = 0;
        f.driveFile = null;
      } else if (f.session) f.resumed = true;
      if (state === 'attention') setState('running');
      pump();
    },
    /** Give up the files that failed and end the send with what was sent. */
    finishNow() {
      if (state !== 'attention') return;
      finish();
    },
    stop() {
      if (state === 'finished' || state === 'stopped') return;
      setState('stopped');
      for (const f of list()) {
        f.abort.abort();
        if (!TERMINAL.has(f.state) && f.state !== 'uploading' && f.state !== 'starting' && f.state !== 'verifying') f.state = 'cancelled';
      }
      pump();
    },
    /** For remembering the send across a reload: the Worker's key and the Drive address of each file that is not finished. */
    /** v1.3.2: ask now whether the link is still open (the countdown reached zero, or a refresh saw it closed). */
    check: pollStatus,
    persistable: () => list().filter((f) => f.state !== 'done' && f.state !== 'cancelled' && f.key && f.session).map((f) => ({ id: f.id, key: f.key, session: f.session })),
    snapshot,
  };
}
