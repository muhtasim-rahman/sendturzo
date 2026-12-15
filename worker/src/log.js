/*
 * Purpose: the only place the Worker writes logs. Structured, small, and limited to a fixed list of fields.
 * Added: v1.0.0
 * Notes: rule R2: never log tokens, PINs, receiver IPs or file names. Unknown field names are dropped, so a careless
 *   call cannot leak a secret. Cloudflare keeps these in Workers Logs only if logging is enabled in the dashboard.
 */
const ALLOWED_FIELDS = new Set(['route', 'status', 'ms', 'reason', 'count', 'version']);

export function log(level, event, fields = {}) {
  const entry = { level, event };
  for (const [key, value] of Object.entries(fields)) {
    if (ALLOWED_FIELDS.has(key) && (typeof value === 'number' || typeof value === 'boolean' || (typeof value === 'string' && value.length <= 80))) {
      entry[key] = value;
    }
  }
  console.log(JSON.stringify(entry));
}
