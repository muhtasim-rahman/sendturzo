/*
 * Purpose: decide what an unknown path (served by 404.html) should do: short link, admin door candidate, or plain 404.
 * Added: v1.0.0
 * Notes: Pure function, tested in tests/route.test.mjs. Rules from docs/ARCHITECTURE.md section 2. The admin door
 *   branch is only classified here; asking the Worker gate endpoint is wired in v1.1.
 */
export const CODE_PATTERN = /^[a-z0-9_-]{6,24}$/;
export const DOOR_MIN_LENGTH = 32;

/**
 * @param {string} pathname for example "/abc123xyz0" or "/s/abc123xyz0"
 * @returns {{kind: 'code', code: string} | {kind: 'door', path: string} | {kind: 'missing'}}
 */
export function classifyPath(pathname) {
  const parts = String(pathname).split('/').filter(Boolean);
  if (parts.length === 1 && CODE_PATTERN.test(parts[0])) return { kind: 'code', code: parts[0] };
  if (parts.length === 2 && parts[0] === 's' && CODE_PATTERN.test(parts[1])) return { kind: 'code', code: parts[1] };
  const path = parts.join('/');
  if (path.length >= DOOR_MIN_LENGTH) return { kind: 'door', path };
  return { kind: 'missing' };
}
