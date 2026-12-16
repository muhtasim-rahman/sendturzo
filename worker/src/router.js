/*
 * Purpose: the Worker request router: origin check, preflight, method check, route table, error handling, request context.
 * Added: v1.0.0 (route modules, context and rate-limit plumbing added in v1.1.0)
 * Notes: a pure `handle(request, env, deps)` so tests can call it with plain fakes (deps.fetchFn, deps.nowSec). Routes that
 *   change anything require a browser Origin on the allow-list. Handlers return an object (sent as 200 JSON) or throw an
 *   HttpError; anything else becomes a generic 500. Logging carries only route, status, time and a short reason code.
 */
import { corsHeaders, isAllowedOrigin } from './cors.js';
import { json, notFound, forbidden, methodNotAllowed, serverError, fromHttpError, HttpError } from './respond.js';
import { log } from './log.js';
import { createDb, DbError } from './rtdb.js';
import { ipOf } from './admin-auth.js';
import { publicRoutes } from './routes-public.js';
import { adminAuthRoutes } from './routes-admin-auth.js';
import { adminPeopleRoutes } from './routes-admin-people.js';

const ROUTES = { ...publicRoutes, ...adminAuthRoutes, ...adminPeopleRoutes };

function makeContext(request, env, url, deps) {
  const fetchFn = deps.fetchFn || ((...args) => fetch(...args));
  const nowSec = deps.nowSec || (() => Math.floor(Date.now() / 1000));
  let db = null;
  return {
    request,
    env,
    url,
    fetchFn,
    nowSec,
    ip: ipOf(request),
    db: () => (db ||= createDb(env, { fetchFn, nowMs: () => nowSec() * 1000 })),
  };
}

export async function handle(request, env, deps = {}) {
  const started = Date.now();
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  const cors = corsHeaders(origin, env);

  try {
    // A browser origin that is not on the allow-list gets nothing, not even a body.
    if (origin !== null && !isAllowedOrigin(origin, env)) return forbidden();
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const route = Object.hasOwn(ROUTES, url.pathname) ? ROUTES[url.pathname] : null;
    if (!route) return notFound(cors);
    if (!route.methods.includes(request.method)) return methodNotAllowed(route.methods.join(', '), cors);
    if (route.origin && origin === null) return forbidden();

    const result = await route.run(makeContext(request, env, url, deps));
    log('info', 'request', { route: url.pathname, status: 200, ms: Date.now() - started });
    return json(result, 200, cors);
  } catch (error) {
    if (error instanceof HttpError) {
      log('info', 'refused', { route: url.pathname, status: error.status, reason: error.code, ms: Date.now() - started });
      return fromHttpError(error, cors);
    }
    // A database failure says what failed (method, first path segment, HTTP status) so it can be found in the Cloudflare log.
    if (error instanceof DbError) log('error', 'db_error', { route: url.pathname, status: error.status, reason: error.op, ms: Date.now() - started });
    else log('error', 'unhandled', { route: url.pathname, status: 500, reason: String((error && error.name) || 'Error').slice(0, 40), ms: Date.now() - started });
    return serverError(cors);
  }
}
