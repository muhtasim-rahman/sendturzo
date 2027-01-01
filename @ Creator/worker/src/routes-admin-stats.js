/*
 * Purpose: the Analytics screen: visits, different visitors, sends, different senders, files and bytes by day, for all links or a chosen few.
 * Added: v1.3.2 (the owner asked for analytics; RULES amendment and the privacy page say what is counted; the period before in v1.3.3)
 * Notes: reads the short lines of `an/` (stats.js). Counting starts with v1.3.2. Lines older than 400 days are removed here, a few at a
 *   time. "Different" people are counted over the whole chosen range, so a total is not the sum of its days.
 */
import { readJson } from './body.js';
import { POLICY } from './admin-policy.js';
import { adminOnly, requireAdmin } from './admin-auth.js';
import { memoryHit } from './limits.js';
import { bad, tooMany } from './respond.js';
import { CODE_PATTERN } from './links.js';
import { dayOf } from './sends.js';
import { binEntries } from './bin.js';

export const KEEP_DAYS = 400;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PRUNE_MAX = 300;

/** `count` days ending at `today`, oldest first. Plain calendar arithmetic on the date text, so no time zone can shift it. */
export function dayRange(today, count) {
  const [y, m, d] = today.split('-').map(Number);
  return Array.from({ length: count }, (_, i) => new Date(Date.UTC(y, m - 1, d - (count - 1 - i))).toISOString().slice(0, 10));
}

const bucket = () => ({ visits: 0, visitors: new Set(), sends: 0, senders: new Set(), files: 0, bytes: 0 });
const shown = (b) => ({ visits: b.visits, visitors: b.visitors.size, sends: b.sends, senders: b.senders.size, files: b.files, bytes: b.bytes });

function add(b, kind, who, bytes) {
  if (kind === 'v') {
    b.visits++;
    b.visitors.add(who);
  } else if (kind === 's') {
    b.sends++;
    b.senders.add(who);
  } else if (kind === 'f') {
    b.files++;
    b.bytes += Number(bytes) || 0;
  }
}

async function stats(ctx) {
  const hit = memoryHit('admin', ctx.ip, POLICY.burst.admin, 60, ctx.nowSec());
  if (!hit.allowed) throw tooMany(hit.retryAfter);
  const body = await readJson(ctx.request, 32768);
  if (!body || !Number.isInteger(body.days) || body.days < 1 || body.days > KEEP_DAYS) throw bad();
  if (body.codes !== undefined && !(Array.isArray(body.codes) && body.codes.length <= 200 && body.codes.every((c) => typeof c === 'string' && CODE_PATTERN.test(c)))) throw bad();
  await requireAdmin(ctx);
  const db = ctx.db();
  const only = body.codes && body.codes.length ? new Set(body.codes) : null;
  const today = dayOf(ctx.nowSec(), ctx.env.TIMEZONE);
  const range = dayRange(today, body.days);
  // v1.3.3: the same number of days just before, for "up or down". Only when the kept history reaches that far.
  const earlier = body.days * 2 <= KEEP_DAYS ? new Set(dayRange(today, body.days * 2).slice(0, body.days)) : null;
  const cut = dayRange(today, KEEP_DAYS)[0];
  const [events, live, binned] = await Promise.all([db.get('an'), db.get('lnk'), binEntries(db)]);

  const perDay = new Map(range.map((d) => [d, bucket()]));
  const total = bucket();
  const before = bucket();
  const perLink = new Map(Object.keys(live || {}).map((code) => [code, bucket()]));
  let since = '';
  let pruned = 0;
  const stale = {};
  for (const [code, lines] of Object.entries(events || {})) {
    if (!CODE_PATTERN.test(code) || !lines || typeof lines !== 'object') continue;
    for (const [id, line] of Object.entries(lines)) {
      const [kind, day, who, bytes] = String(line).split('|');
      if (!DAY.test(day || '')) continue;
      if (day < cut) {
        if (pruned < PRUNE_MAX) {
          stale[`${code}/${id}`] = null;
          pruned++;
        }
        continue;
      }
      if (!since || day < since) since = day;
      if (earlier?.has(day) && (!only || only.has(code))) add(before, kind, who, bytes);
      const slot = perDay.get(day);
      if (!slot) continue;
      if (!perLink.has(code)) perLink.set(code, bucket());
      add(perLink.get(code), kind, who, bytes);
      if (only && !only.has(code)) continue;
      add(slot, kind, who, bytes);
      add(total, kind, who, bytes);
    }
  }
  if (Object.keys(stale).length) await db.patch('an', stale); // v1.4.1: one call for all links

  const label = (code) => (live && live[code] ? live[code].t || '' : binned.find(([, v]) => v.c === code)?.[1].l.t || '');
  return {
    ok: true,
    since,
    days: range.map((d) => ({ d, ...shown(perDay.get(d)) })),
    totals: shown(total),
    previous: earlier ? shown(before) : null,
    links: [...perLink].map(([code, b]) => ({ code, label: label(code), gone: !(live && live[code]), ...shown(b) })).sort((a, b) => b.sends - a.sends || b.visits - a.visits || a.code.localeCompare(b.code)),
  };
}

export const adminStatsRoutes = {
  '/admin/stats': { methods: ['POST'], origin: true, run: adminOnly(stats) },
};
