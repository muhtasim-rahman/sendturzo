/*
 * Purpose: response helpers: JSON bodies with fixed safe headers, and the generic error shapes.
 * Added: v1.0.0
 * Notes: errors are generic on purpose (rule R3): the body names a short code, never internal text.
 */
const BASE_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

export function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...BASE_HEADERS, ...extraHeaders } });
}

export const notFound = (headers = {}) => json({ ok: false, error: 'not_found' }, 404, headers);
export const forbidden = () => json({ ok: false, error: 'forbidden' }, 403);
export const badRequest = (headers = {}) => json({ ok: false, error: 'bad_request' }, 400, headers);
export const serverError = (headers = {}) => json({ ok: false, error: 'server_error' }, 500, headers);
export const methodNotAllowed = (allow, headers = {}) => json({ ok: false, error: 'method_not_allowed' }, 405, { ...headers, Allow: allow });
