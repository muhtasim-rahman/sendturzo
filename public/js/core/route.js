/*
 * Purpose: decide what an unknown path (served by 404.html) should do: short link, admin door candidate, or plain 404.
 * Added: v1.0.0 (the admin kind added in v1.2.0; custom addresses of 1 to 128 characters in v1.3.2)
 * Notes: `/admin` is the one fixed word: pages/not-found.js opens the admin panel there ONLY for a browser that holds a valid
 *   remembered-device token; for everybody else it stays an ordinary 404. Pure function, tested in core.test.mjs. Rules from docs/ARCHITECTURE.md section 2. A door candidate is one
 *   path segment of 32 to 128 letters, digits, `-` or `_` (what the Worker accepts); pages/not-found.js asks the Worker
 *   `/door` about it (v1.1.0). A code of up to 31 characters also works as `/<code>`; a longer one could be mistaken for the door, so its
 *   short form is `/s/<code>` (the panel hands out the right one, `shortPath`).
 */
export const CODE_PATTERN = /^[a-z0-9_-]{1,128}$/;
export const SHORT_MAX = 31;
export const DOOR_MIN_LENGTH = 32;
export const DOOR_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

/**
 * @param {string} pathname for example "/abc123xyz0" or "/s/abc123xyz0"
 * @returns {{kind: 'code', code: string} | {kind: 'door', path: string} | {kind: 'admin'} | {kind: 'missing'}}
 */
export function classifyPath(pathname) {
  const parts = String(pathname).split('/').filter(Boolean);
  if (parts.length === 1 && parts[0].toLowerCase() === 'admin') return { kind: 'admin' };
  if (parts.length === 1 && parts[0].length <= SHORT_MAX && CODE_PATTERN.test(parts[0])) return { kind: 'code', code: parts[0] };
  if (parts.length === 2 && parts[0] === 's' && CODE_PATTERN.test(parts[1])) return { kind: 'code', code: parts[1] };
  if (parts.length === 1 && DOOR_PATTERN.test(parts[0])) return { kind: 'door', path: parts[0] };
  return { kind: 'missing' };
}

/** The shortest path that opens a link with this code. */
export const shortPath = (code) => (code.length <= SHORT_MAX ? `/${code}` : `/s/${code}`);
