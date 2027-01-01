/*
 * Purpose: the Sends screen of the panel (list with filters and paging, one send in full, removing one record) and the log of
 *   admin actions under Account.
 * Added: v1.4.1
 * Notes: every route needs an admin session; removing a record also needs the PIN. One page reads the index once and then only the
 *   20 records it shows, so it stays far under the Worker's 50 calls per request. Removing a record never touches Drive.
 */
import { readJson } from './body.js';
import { POLICY } from './admin-policy.js';
import { adminOnly, requireAdmin, requireStep } from './admin-auth.js';
import { memoryHit } from './limits.js';
import { bad, missing, tooMany } from './respond.js';
import { CODE_PATTERN } from './links.js';
import { LOG_KEY, counts, ensureIndex, splitKey, statusOf } from './send-log.js';
import { audit, auditPage } from './audit.js';

export const SENDS_PAGE = 20;
const STATUSES = ['running', 'unfinished', 'done', 'partial', 'failed'];

const burst = (ctx) => {
  const hit = memoryHit('admin', ctx.ip, POLICY.burst.admin, 60, ctx.nowSec());
  if (!hit.allowed) throw tooMany(hit.retryAfter);
};

/** A link that took over the address after this send was made is not the link of this send. */
const ownerOf = (links, code, t) => {
  const link = links?.[code];
  return link && !(link.c > t) ? { label: link.t || '', gone: false } : { label: '', gone: true };
};

function summary(row, send, links) {
  const c = counts(send);
  const owner = ownerOf(links, row.code, row.t);
  return { id: row.key, code: row.code, label: owner.label, linkGone: owner.gone, t: row.t, status: row.status, name: send.n || '', message: send.ms || '', ...c, device: send.d?.pl || '', place: [send.g?.y, send.g?.c].filter(Boolean).join(', ') };
}

async function list(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 512);
  if (!body) throw bad();
  const { code = '', status = '', from = 0, to = 0, before = '' } = body;
  if ((code && !CODE_PATTERN.test(code)) || (status && !STATUSES.includes(status)) || !Number.isInteger(from) || !Number.isInteger(to) || (before && !LOG_KEY.test(before))) throw bad();
  await requireAdmin(ctx);
  const db = ctx.db();
  await ensureIndex(db);
  const [lines, run, links] = await Promise.all([db.get('sl'), db.get('run'), db.get('lnk')]);
  const now = ctx.nowSec();
  const codes = new Set();
  const rows = [];
  for (const [key, value] of Object.entries(lines || {})) {
    if (!LOG_KEY.test(key)) continue;
    const [lineCode, flag] = String(value).split('|');
    const { t, sid } = splitKey(key);
    codes.add(lineCode);
    const row = { key, code: lineCode, sid, t, status: statusOf(flag, run?.[sid], now, POLICY.runLiveSec) };
    if ((code && row.code !== code) || (status && row.status !== status) || (from && t < from) || (to && t > to)) continue;
    rows.push(row);
  }
  rows.sort((a, b) => (a.key < b.key ? 1 : -1));
  const rest = before ? rows.filter((r) => r.key < before) : rows;
  const page = rest.slice(0, SENDS_PAGE);
  const records = await Promise.all(page.map((r) => db.get(`snd/${r.code}/${r.sid}`)));
  return {
    ok: true,
    total: rows.length,
    items: page.map((row, i) => (records[i] ? summary(row, records[i], links) : null)).filter(Boolean),
    next: rest.length > SENDS_PAGE ? page.at(-1).key : '',
    links: [...codes].map((c) => ({ code: c, label: links?.[c]?.t || '', gone: !links?.[c] })),
  };
}

/** The line a request names, or 404. */
async function lineOf(ctx, id) {
  const value = await ctx.db().get(`sl/${id}`);
  if (!value) throw missing();
  return { key: id, code: String(value).split('|')[0], flag: String(value).split('|')[1], ...splitKey(id) };
}

async function one(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 256);
  if (!body || typeof body.id !== 'string' || !LOG_KEY.test(body.id)) throw bad();
  await requireAdmin(ctx);
  const db = ctx.db();
  const line = await lineOf(ctx, body.id);
  const [send, run, link] = await Promise.all([db.get(`snd/${line.code}/${line.sid}`), db.get(`run/${line.sid}`), db.get(`lnk/${line.code}`)]);
  if (!send) throw missing();
  const row = { ...line, status: statusOf(line.flag, run, ctx.nowSec(), POLICY.runLiveSec) };
  return {
    ok: true,
    send: {
      ...summary(row, send, { [line.code]: link }),
      ended: send.e || 0,
      folder: send.fi ? { id: send.fi, name: send.fn || '' } : null,
      ip: send.ip || '',
      geo: send.g || {},
      info: send.d || {},
      items: Object.values(send.f || {}).filter((f) => f && f.st !== 3).map((f) => ({ name: f.n || '', size: f.s || 0, state: f.st === 1 ? 'done' : f.st === 2 ? 'failed' : 'unfinished' })),
    },
  };
}

async function remove(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 256);
  if (!body || typeof body.id !== 'string' || !LOG_KEY.test(body.id)) throw bad();
  const admin = await requireStep(ctx);
  const db = ctx.db();
  const line = await lineOf(ctx, body.id);
  await db.remove(`snd/${line.code}/${line.sid}`);
  await db.remove(`run/${line.sid}`);
  await db.remove(`sl/${line.key}`);
  await audit(ctx, admin, 'send.record_deleted', line.code);
  return { ok: true };
}

async function log(ctx) {
  burst(ctx);
  const body = (await readJson(ctx.request, 256)) || {};
  if (body.before !== undefined && !(typeof body.before === 'string' && /^\d{9,11}_[A-Za-z0-9_-]{4,16}$/.test(body.before))) throw bad();
  await requireAdmin(ctx);
  return { ok: true, ...(await auditPage(ctx.db(), ctx.nowSec(), body.before || '')) };
}

export const adminLogRoutes = {
  '/admin/sends': { methods: ['POST'], origin: true, run: adminOnly(list) },
  '/admin/sends/one': { methods: ['POST'], origin: true, run: adminOnly(one) },
  '/admin/sends/delete': { methods: ['POST'], origin: true, run: adminOnly(remove) },
  '/admin/audit': { methods: ['POST'], origin: true, run: adminOnly(log) },
};
