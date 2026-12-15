/*
 * Purpose: browser origin allow-list and CORS headers for the Worker.
 * Added: v1.0.0
 * Notes: only PUBLIC_SITE (a Cloudflare variable) is allowed. Requests with no Origin header (curl, server to server)
 *   are not cross-origin and pass through; routes that must refuse them check for themselves. No cookies are used, so
 *   Access-Control-Allow-Credentials is never sent (rule R3). Fails closed when PUBLIC_SITE is missing or invalid.
 */
export function allowedOrigins(env) {
  try {
    return env && env.PUBLIC_SITE ? [new URL(env.PUBLIC_SITE).origin] : [];
  } catch {
    return [];
  }
}

export function isAllowedOrigin(origin, env) {
  return typeof origin === 'string' && allowedOrigins(env).includes(origin);
}

/** CORS headers for an allowed origin, or an empty object. Responses that vary by origin always say so. */
export function corsHeaders(origin, env) {
  if (!isAllowedOrigin(origin, env)) return { Vary: 'Origin' };
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}
