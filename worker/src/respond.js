/*
 * Purpose: response helpers: JSON bodies with fixed safe headers, the generic error shapes, and HttpError for handlers.
 * Added: v1.0.0 (HttpError, denied, unauthorized and tooMany added in v1.1.0)
 * Notes: errors are generic on purpose (rule R3): the body names a short code, never internal text. Handlers throw
 *   HttpError; the router turns it into one of these shapes with the CORS headers attached.
 */
const BASE_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

export class HttpError extends Error {
  /** @param {number} status @param {string} code short machine code @param {object} [extra] small safe fields, for example retryAfter */
  constructor(status, code, extra = {}) {
    super(code);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...BASE_HEADERS, ...extraHeaders } });
}

export const notFound = (headers = {}) => json({ ok: false, error: 'not_found' }, 404, headers);
export const forbidden = () => json({ ok: false, error: 'forbidden' }, 403);
export const badRequest = (headers = {}) => json({ ok: false, error: 'bad_request' }, 400, headers);
export const serverError = (headers = {}) => json({ ok: false, error: 'server_error' }, 500, headers);
export const methodNotAllowed = (allow, headers = {}) => json({ ok: false, error: 'method_not_allowed' }, 405, { ...headers, Allow: allow });

/** Response for an HttpError. A retryAfter field also becomes a Retry-After header. */
export function fromHttpError(error, headers = {}) {
  const extra = { ...headers };
  if (Number.isInteger(error.extra.retryAfter)) extra['Retry-After'] = String(Math.max(1, error.extra.retryAfter));
  return json({ ok: false, error: error.code, ...error.extra }, error.status, extra);
}

export const bad = () => new HttpError(400, 'bad_request');
export const denied = () => new HttpError(403, 'denied');
export const unauthorized = () => new HttpError(401, 'unauthorized');
export const missing = () => new HttpError(404, 'not_found');
export const tooMany = (retryAfter) => new HttpError(429, 'rate_limited', { retryAfter });
