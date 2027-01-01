/*
 * Purpose: what the Cron Trigger does: report sends that went silent (the sender closed the page), and drop old audit lines.
 * Added: v1.4.1
 * Notes: a silent send leaves `run/` and shows as "unfinished" in the log. If the sender comes back, the next file or status call
 *   puts it back. One run handles at most 10 sends, to stay under the Worker's call limit; several become one notification.
 */
import { POLICY } from './admin-policy.js';
import { counts } from './send-log.js';
import { notify } from './push.js';
import { auditPage } from './audit.js';

export async function sweep(ctx) {
  const db = ctx.db();
  const now = ctx.nowSec();
  const run = (await db.get('run')) || {};
  const silent = Object.entries(run).filter(([, v]) => !v || now - v.h >= POLICY.abandonSec).slice(0, 10);
  const lost = [];
  if (silent.length) {
    const records = await Promise.all(silent.map(([sid, v]) => (v ? db.get(`snd/${v.c}/${sid}`) : null)));
    silent.forEach((entry, i) => {
      if (records[i]?.st === 0) lost.push({ name: records[i].n || 'Someone', ...counts(records[i]) });
    });
    await db.patch('run', Object.fromEntries(silent.map(([sid]) => [sid, null])));
  }
  if (lost.length) {
    const body = lost.length === 1 ? `${lost[0].name}: ${lost[0].done} of ${lost[0].files} files arrived` : `${lost.length} sends stopped before finishing`;
    await notify(ctx, { title: 'Send not finished', body, url: '/admin/sends', tag: 'unfinished' });
  }
  if (new Date(now * 1000).getUTCMinutes() < 10) await auditPage(db, now);
  return lost.length;
}
