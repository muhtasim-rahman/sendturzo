/*
 * Purpose: collects the spike results and turns them into one text block the owner can paste into the chat.
 * Added: v1.0.0
 * Notes: TEMPORARY, removed in v1.1. Pure and tested. `redact` removes Drive session URLs, Google tokens and long
 *   opaque strings from every line, so the block is safe to paste. File contents are never part of it.
 */
const SESSION_URL = /https:\/\/www\.googleapis\.com\/upload\/drive\/v3\/files\?[^\s"']+/g;
const GOOGLE_TOKEN = /ya29\.[\w.-]+/g;
const BEARER = /Bearer\s+[\w.~+/=-]+/gi;
const OPAQUE = /\b[A-Za-z0-9_-]{48,}\b/g;

export function redact(text) {
  return String(text).replace(SESSION_URL, '<session-url>').replace(GOOGLE_TOKEN, '<token>').replace(BEARER, 'Bearer <token>').replace(OPAQUE, '<redacted>');
}

const show = (value) => (typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value));

export function formatEntry(id, status, details = {}) {
  const pairs = Object.entries(details).map(([key, value]) => `${key}=${show(value)}`);
  return redact(`${id} ${status}${pairs.length ? ` ${pairs.join(' ')}` : ''}`);
}

export function createReport() {
  const entries = new Map();
  return {
    set(id, status, details = {}) {
      entries.set(id, { status, details });
    },
    has: (id) => entries.has(id),
    get: (id) => entries.get(id),
    clear: () => entries.clear(),
    toText({ version, userAgent, now = new Date() }) {
      const lines = [`SendTurzo spike report, app v${version}`, `Time: ${now.toISOString()}`, `Device: ${redact(userAgent)}`];
      for (const id of [...entries.keys()].sort()) lines.push(formatEntry(id, entries.get(id).status, entries.get(id).details));
      return lines.join('\n');
    },
  };
}
