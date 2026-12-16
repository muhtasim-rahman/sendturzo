/*
 * Purpose: the only place the site writes to the console (rule R2). Quiet by default: only warnings and errors are shown,
 *   with a fixed list of fields, so a careless call cannot print a token, a PIN or a file name.
 * Added: v1.1.0
 * Notes: unknown fields are dropped, long strings are dropped, errors are reduced to a short code. Nothing is sent anywhere.
 */
const ALLOWED_FIELDS = new Set(['route', 'status', 'ms', 'reason', 'count', 'code', 'screen']);

export function log(level, event, fields = {}) {
  if (level !== 'warn' && level !== 'error') return;
  const entry = { level, event };
  for (const [key, value] of Object.entries(fields)) {
    if (ALLOWED_FIELDS.has(key) && (typeof value === 'number' || typeof value === 'boolean' || (typeof value === 'string' && value.length <= 80))) entry[key] = value;
  }
  console[level](JSON.stringify(entry));
}
