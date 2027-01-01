/*
 * Purpose: the send log's index and states. `sl/<seconds>_<send id>` = `<code>|<flag>` lists every send in time order, and
 *   `run/<send id>` = {c, t, h: last sign of life} lists the ones that have not ended.
 * Added: v1.4.1
 * Notes: flags: `o` not ended, `d` all files arrived, `p` some did, `f` none did. Sends made before v1.4.1 are indexed once, the
 *   first time the log is opened. The records themselves stay in `snd/<code>/<send>`, also after their link is deleted.
 */
export const logKey = (t, sid) => `${t}_${sid}`;
export const splitKey = (key) => ({ t: Number(key.slice(0, key.indexOf('_'))), sid: key.slice(key.indexOf('_') + 1) });
export const LOG_KEY = /^\d{9,11}_[A-Za-z0-9_-]{8,16}$/;

/** Files and bytes of one record, not counting the ones given up for a retry (`st` 3). */
export function counts(send) {
  const files = Object.values(send?.f || {}).filter((f) => f && f.st !== 3);
  const done = files.filter((f) => f.st === 1);
  const sum = (list) => list.reduce((n, f) => n + (Number(f.s) || 0), 0);
  return { files: files.length, done: done.length, bytes: sum(files), doneBytes: sum(done) };
}

export function flagOf(send) {
  if (send.st === 0) return 'o';
  const c = counts(send);
  return c.done === 0 ? 'f' : c.done < c.files ? 'p' : 'd';
}

/** `running`, `unfinished`, `done`, `partial` or `failed`. */
export function statusOf(flag, run, now, liveSec) {
  if (flag === 'o') return run && now - run.h < liveSec ? 'running' : 'unfinished';
  return flag === 'd' ? 'done' : flag === 'p' ? 'partial' : 'failed';
}

export async function ensureIndex(db) {
  if (await db.get('cfg/sl')) return;
  const all = (await db.get('snd')) || {};
  const lines = {};
  for (const [code, sends] of Object.entries(all)) {
    for (const [sid, send] of Object.entries(sends || {})) if (send && Number.isInteger(send.t)) lines[logKey(send.t, sid)] = `${code}|${flagOf(send)}`;
  }
  if (Object.keys(lines).length) await db.patch('sl', lines);
  await db.put('cfg/sl', 1);
}

/** A link got a new address: its lines and running sends follow it. */
export async function moveIndex(db, from, to) {
  const [lines, run] = await Promise.all([db.get('sl'), db.get('run')]);
  const moved = Object.entries(lines || {}).filter(([, v]) => String(v).split('|')[0] === from);
  if (moved.length) await db.patch('sl', Object.fromEntries(moved.map(([k, v]) => [k, `${to}|${String(v).split('|')[1]}`])));
  const live = Object.entries(run || {}).filter(([, v]) => v?.c === from);
  if (live.length) await db.patch('run', Object.fromEntries(live.map(([sid]) => [`${sid}/c`, to])));
}
