/*
 * Purpose: what a sender's page does to send files: check a link passcode, start a send (and its folder), start each file (a Drive
 *   resumable session), confirm each file, end the send, and ask whether the link is still open.
 * Added: v1.3.0 (most sends per device, the folder's own Drive account and the statistics lines in v1.3.2; sends per hour in v1.3.3)
 * Notes: no sign-in: the link code is the secret, plus a passcode token when the link asks for one. Every route needs the site's own browser
 *   Origin (router.js). A send gets a signed `send` token (kind, link code, send id, 3 days) which is the only thing that lets files be
 *   added to it. The bytes never pass through the Worker: it makes the Drive session (forwarding the sender's Origin, spike S-1), hands
 *   the address to the page, and later asks Drive whether the file is really there with the size that was declared (integrity, R-13).
 *   Limits (largest file, most files, most bytes) are checked here at every file start, from what the send already holds; the numbers the
 *   page says are only a convenience. A paused, stopped, archived, expired, not-yet-open or full link starts nothing new; finishing
 *   (`file/done`, `send/end`) is always allowed so what was already sent is recorded. Records: `snd/<code>/<send>` with the sender,
 *   `fi`/`fn` the Drive folder, `f/<file>` per file (`st` 0 started, 1 done, 2 failed, 3 given up and retried). Nothing about a Drive
 *   session address is stored or logged. The sends counter of a link is advisory (two sends starting in one instant may both pass).
 */
import { readJson, isText } from './body.js';
import { POLICY } from './admin-policy.js';
import { addHit, counterKey, memoryHit, peekSteps } from './limits.js';
import { HttpError, bad, missing, tooMany } from './respond.js';
import { signToken, verifyToken } from './tokens.js';
import { randomB64u } from './crypto-util.js';
import { sameSecret } from './secret-compare.js';
import { CODE_PATTERN, hashPasscode, limitsOf, perHourOf, stateOf } from './links.js';
import { DEVICE_ID, note, personKey } from './stats.js';
import { createFolder, driveAccess, findChildFolder, readUploaded, startUpload } from './drive-api.js';
import { driveState } from './drive-accounts.js';
import { cleanDevice, cleanFileName, cleanGeo, cleanMime, cleanText, fileProblem, hourUse, sendFolderName, tally } from './sends.js';

const SID = /^[A-Za-z0-9_-]{8,16}$/;
const FILE_KEY = /^[A-Za-z0-9_-]{6,12}$/;
export const CHUNK_SIZE = 8 * 1024 * 1024;

function guard(ctx, scope) {
  const hit = memoryHit(`s-${scope}`, ctx.ip, POLICY.burst[scope], 60, ctx.nowSec());
  if (!hit.allowed) throw tooMany(hit.retryAfter);
}

/**
 * The state that matters to a send that already started: `full` only stops NEW sends (the one that filled the link must be able to finish),
 * so for a running send it counts as open.
 */
const runningState = (link, now) => {
  const state = stateOf(link, now);
  return state === 'full' ? 'ready' : state;
};

/** A link that cannot take new files. An archived link looks stopped to a sender. */
const closed = (state) => new HttpError(409, 'closed', { state: state === 'archived' ? 'stopped' : state });

async function loadLink(ctx, code) {
  if (typeof code !== 'string' || !CODE_PATTERN.test(code)) throw missing();
  const link = await ctx.db().get(`lnk/${code}`);
  if (!link || typeof link !== 'object') throw missing();
  return link;
}

async function readSendToken(ctx, token) {
  const payload = typeof token === 'string' ? await verifyToken(ctx.env.SESSION_KEY, token, 'send', ctx.nowSec()) : null;
  if (!payload || !CODE_PATTERN.test(String(payload.c)) || !SID.test(String(payload.sid))) throw new HttpError(401, 'bad_token');
  return payload;
}

async function loadSend(ctx, payload) {
  const send = await ctx.db().get(`snd/${payload.c}/${payload.sid}`);
  if (!send || typeof send !== 'object') throw missing();
  return send;
}

async function pass(ctx) {
  guard(ctx, 'pass');
  const body = await readJson(ctx.request, 512);
  if (!body || !isText(body.code, 1, 128, CODE_PATTERN) || !isText(body.passcode, 1, 64)) throw bad();
  const link = await loadLink(ctx, body.code);
  if (!link.pw) return { ok: true, token: '' }; // this link asks for no passcode
  const db = ctx.db();
  const now = ctx.nowSec();
  const key = await counterKey(ctx.env.SESSION_KEY, 'pass', `${ctx.ip}:${body.code}`);
  const state = await peekSteps(db, key, now);
  if (state.blocked) throw tooMany(state.retryAfter);
  const given = await hashPasscode(ctx.env.PIN_PEPPER, link.ps, body.passcode);
  if (!(await sameSecret(given, link.pw))) {
    await addHit(db, key, null, now);
    throw new HttpError(403, 'wrong_passcode');
  }
  const exp = now + POLICY.passSec;
  return { ok: true, token: await signToken(ctx.env.SESSION_KEY, { k: 'pass', c: body.code, h: String(link.pw).slice(0, 12), iat: now, exp }), exp };
}

/** The folder of one send: `<Name>_<date>_<time>` inside the link's folder, with `_2`, `_3` when that name exists. */
async function makeSendFolder(ctx, account, token, parentId, name, now) {
  for (let n = 1; n <= 10; n++) {
    const folderName = sendFolderName(name, now, ctx.env.TIMEZONE, n);
    if (!(await findChildFolder(ctx, account.id, token, folderName, parentId))) return createFolder(ctx, account.id, token, folderName, parentId);
  }
  throw new HttpError(503, 'try_again');
}

async function start(ctx) {
  guard(ctx, 'send');
  const body = await readJson(ctx.request, 2048);
  if (!body || !isText(body.code, 1, 128, CODE_PATTERN)) throw bad();
  const link = await loadLink(ctx, body.code);
  const now = ctx.nowSec();
  const state = stateOf(link, now);
  if (state !== 'ready') throw closed(state);
  if (link.pw) {
    const proof = typeof body.pass === 'string' ? await verifyToken(ctx.env.SESSION_KEY, body.pass, 'pass', now) : null;
    if (!proof || proof.c !== body.code || proof.h !== String(link.pw).slice(0, 12)) throw new HttpError(403, 'passcode_required');
  }
  const locked = link.lk === 1;
  const name = locked && link.pn ? cleanText(link.pn, 60) : cleanText(body.name, 60);
  const message = locked && link.pm ? cleanText(link.pm, 200) : cleanText(body.message, 200);
  if (link.rn === 1 && !name) throw new HttpError(400, 'name_required');
  if (link.rm === 1 && !message) throw new HttpError(400, 'message_required');
  const limits = limitsOf(link);
  if (Number.isInteger(body.files) && body.files > limits.files) throw new HttpError(400, 'too_many_files');
  if (Number.isInteger(body.bytes) && body.bytes > limits.total) throw new HttpError(400, 'too_big_total');

  const db = ctx.db();
  // v1.3.2: "most sends per device". The page's random id marks the browser; clearing the browser's data starts a new one (said in the docs).
  const who = await personKey(ctx, body.did);
  // v1.3.3: the limits count devices, never addresses (many phones share one mobile address). Requests without an id share one bucket.
  const bucket = DEVICE_ID.test(String(body.did || '')) ? who : 'none';
  let used = 0;
  if (link.md > 0) {
    used = Number(await db.get(`dvc/${body.code}/${bucket}`)) || 0;
    if (used >= link.md) throw closed('device_full');
  }
  const perHour = perHourOf(link);
  let times = {};
  let hour = { used: 0, again: 0 };
  if (perHour > 0) {
    times = (await db.get(`dvh/${body.code}/${bucket}`)) || {};
    hour = hourUse(times, now, perHour);
    if (hour.again) throw new HttpError(409, 'closed', { state: 'device_wait', retryAfter: Math.max(1, hour.again - now) });
  }
  const base = await driveState(db);
  const cfg = base.cfg;
  // A link with its own folder sends into that folder's account; a link on the default folder follows the default.
  const account = link.f && link.da && link.da !== base.account?.id ? (await driveState(db, link.da)).account : base.account;
  const parent = link.f || cfg.f; // v1.4.0: a link on the default folder sends straight into it
  if (!account || !parent) throw new HttpError(503, 'drive_not_ready');
  const token = await driveAccess(ctx, account.id, account.record);
  const folder = link.sf === 0 ? { id: parent, name: '' } : await makeSendFolder(ctx, account, token, parent, name, now);
  const sid = randomB64u(9);
  const device = { ...cleanDevice(body.device), ua: cleanText(ctx.request.headers.get('User-Agent') || '', 200) };
  await db.put(`snd/${body.code}/${sid}`, { t: now, st: 0, n: name, ms: message, fi: folder.id, fn: folder.name, ip: ctx.ip, g: cleanGeo(ctx.request.cf), d: device, da: account.id, dh: who });
  await db.patch(`lnk/${body.code}`, { sc: (Number(link.sc) || 0) + 1 });
  if (link.md > 0) await db.put(`dvc/${body.code}/${bucket}`, used + 1);
  if (perHour > 0) {
    const old = Object.fromEntries(Object.entries(times).filter(([, t]) => !(t > now - 3600)).map(([key]) => [key, null]));
    await db.patch(`dvh/${body.code}/${bucket}`, { ...old, [sid]: now });
  }
  await note(ctx, body.code, 's', who);
  const sendToken = await signToken(ctx.env.SESSION_KEY, { k: 'send', c: body.code, sid, iat: now, exp: now + POLICY.sendSec });
  // v1.3.4: when this is the last send for now, the page also says why (and how long until the hourly limit frees one).
  const full = link.ms > 0 && (Number(link.sc) || 0) + 1 >= link.ms;
  const why = link.ag === 0 ? 'once' : link.md > 0 && used + 1 >= link.md ? 'device' : full ? 'full' : perHour > 0 && hour.used + 1 >= perHour ? 'hour' : '';
  const wait = why === 'hour' ? Math.max(1, hourUse({ ...times, [sid]: now }, now, perHour).again - now) : 0;
  return { ok: true, token: sendToken, limits, chunk: CHUNK_SIZE, again: !why, why, wait };
}

/** A file's modified time as the ISO text Drive wants, or '' when it is not believable. */
const isoOf = (ms, now) => (Number.isInteger(ms) && ms > 0 && ms <= now * 1000 + 86400000 ? new Date(ms).toISOString() : '');

async function fileStart(ctx) {
  guard(ctx, 'file');
  const body = await readJson(ctx.request, 2048);
  if (!body || !Number.isInteger(body.size)) throw bad();
  const payload = await readSendToken(ctx, body.token);
  const now = ctx.nowSec();
  const link = await loadLink(ctx, payload.c);
  const state = runningState(link, now);
  if (state !== 'ready') throw closed(state);
  const send = await loadSend(ctx, payload);
  if (send.st !== 0) throw new HttpError(409, 'send_ended');
  const retry = typeof body.retryOf === 'string' && FILE_KEY.test(body.retryOf) && send.f && send.f[body.retryOf] ? body.retryOf : null;
  const view = retry ? { ...send, f: { ...send.f, [retry]: { ...send.f[retry], st: 3 } } } : send; // a file being retried does not count twice
  const problem = fileProblem(body.size, tally(view), limitsOf(link));
  if (problem) throw new HttpError(400, problem);

  const db = ctx.db();
  const { account } = await driveState(db, send.da);
  if (!account) throw new HttpError(503, 'drive_not_ready');
  const token = await driveAccess(ctx, account.id, account.record);
  const name = cleanFileName(body.name);
  const mime = cleanMime(body.type);
  const key = randomB64u(6);
  const session = await startUpload(ctx, account.id, token, { name, mime, size: body.size, parentId: send.fi, modified: isoOf(body.modified, now), tag: `${payload.sid}.${key}`, origin: ctx.request.headers.get('Origin') });
  const base = `snd/${payload.c}/${payload.sid}/f`;
  await db.put(`${base}/${key}`, { n: name, s: body.size, m: mime.slice(0, 60), t: now, st: 0 });
  if (retry) await db.put(`${base}/${retry}/st`, 3);
  return { ok: true, key, session, chunk: CHUNK_SIZE };
}

async function fileDone(ctx) {
  guard(ctx, 'file');
  const body = await readJson(ctx.request, 1024);
  if (!body || !isText(body.key, 6, 12, FILE_KEY) || !isText(body.id, 10, 100, /^[A-Za-z0-9_-]+$/)) throw bad();
  const payload = await readSendToken(ctx, body.token);
  const send = await loadSend(ctx, payload);
  const file = send.f && send.f[body.key];
  if (!file || typeof file !== 'object') throw missing();
  if (file.st === 1) return { ok: true }; // asked twice: same answer
  const db = ctx.db();
  const { account } = await driveState(db, send.da);
  if (!account) throw new HttpError(503, 'drive_not_ready');
  const token = await driveAccess(ctx, account.id, account.record);
  const info = await readUploaded(ctx, account.id, token, body.id);
  const path = `snd/${payload.c}/${payload.sid}/f/${body.key}`;
  if (!info || info.size !== file.s || info.tag !== `${payload.sid}.${body.key}` || !info.parents.includes(send.fi)) {
    await db.put(`${path}/st`, 2);
    throw new HttpError(409, 'integrity');
  }
  await db.patch(path, { st: 1, id: info.id, ...(info.md5 ? { h: info.md5 } : {}) });
  await note(ctx, payload.c, 'f', send.dh || (await personKey(ctx, '')), file.s);
  return { ok: true };
}

async function end(ctx) {
  guard(ctx, 'send');
  const body = await readJson(ctx.request, 512);
  if (!body) throw bad();
  const payload = await readSendToken(ctx, body.token);
  const send = await loadSend(ctx, payload);
  const done = Object.values(send.f || {}).filter((f) => f && f.st === 1);
  const bytes = done.reduce((sum, f) => sum + (Number(f.s) || 0), 0);
  if (send.st === 0) await ctx.db().patch(`snd/${payload.c}/${payload.sid}`, { st: done.length > 0 ? 1 : 2, e: ctx.nowSec(), ok: done.length, ob: bytes });
  return { ok: true, files: done.length, bytes };
}

/** Is the link still open for this send? The page asks about once a minute while it uploads, so Pause and Stop reach running uploads. */
async function status(ctx) {
  guard(ctx, 'send');
  const body = await readJson(ctx.request, 512);
  if (!body) throw bad();
  const payload = await readSendToken(ctx, body.token);
  const link = await ctx.db().get(`lnk/${payload.c}`);
  const state = link && typeof link === 'object' ? runningState(link, ctx.nowSec()) : 'invalid';
  return { ok: true, state: state === 'archived' ? 'stopped' : state };
}

export const sendRoutes = {
  '/link/pass': { methods: ['POST'], origin: true, run: pass },
  '/send/start': { methods: ['POST'], origin: true, run: start },
  '/file/start': { methods: ['POST'], origin: true, run: fileStart },
  '/file/done': { methods: ['POST'], origin: true, run: fileDone },
  '/send/end': { methods: ['POST'], origin: true, run: end },
  '/send/status': { methods: ['POST'], origin: true, run: status },
};
