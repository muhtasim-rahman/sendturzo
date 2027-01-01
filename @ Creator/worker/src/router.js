/*
 * Purpose: the Worker request router: origin check, preflight, method check, route table, error handling, request context.
 * Added: v1.0.0 (route modules, context and rate-limit plumbing added in v1.1.0; ready Response results in v1.2.0; the sender's routes in v1.3.0)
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
import { adminDeviceRoutes } from './routes-admin-device.js';
import { adminDriveRoutes } from './routes-admin-drive.js';
import { adminLinkRoutes } from './routes-admin-links.js';
import { adminBinRoutes } from './routes-admin-bin.js';
import { adminStatsRoutes } from './routes-admin-stats.js';
import { adminAllowRoutes } from './routes-admin-allow.js';
import { publicLinkRoutes } from './routes-public-link.js';
import { sendRoutes } from './routes-send.js';
import { adminLogRoutes } from './routes-admin-log.js';
import { adminSystemRoutes } from './routes-admin-system.js';
import { sweep } from './sweep.js';

const ROUTES = { ...publicRoutes, ...publicLinkRoutes, ...adminAuthRoutes, ...adminPeopleRoutes, ...adminDeviceRoutes, ...adminDriveRoutes, ...adminLinkRoutes, ...adminBinRoutes, ...adminStatsRoutes, ...adminAllowRoutes, ...sendRoutes, ...adminLogRoutes, ...adminSystemRoutes };

function makeContext(request, env, url, deps) {
  const fetchFn = deps.fetchFn || ((...args) => fetch(...args));
  const nowSec = deps.nowSec || (() => Math.floor(Date.now() / 1000));
  let db = null;
  const waiting = [];
  return {
    waiting,
    // v1.4.1: work that the person should not wait for (a notification). Without a runtime that can carry it on, it is awaited.
    later: (task) => {
      const done = Promise.resolve().then(task).catch(() => {});
      if (deps.waitUntil) deps.waitUntil(done);
      else waiting.push(done);
    },
    request,
    env,
    url,
    fetchFn,
    nowSec,
    ip: request ? ipOf(request) : '',
    db: () => (db ||= createDb(env, { fetchFn, nowMs: () => nowSec() * 1000 })),
  };
}

/** A short, secret-free description of an unexpected error: its name and the start of its message. */
export const safeReason = (error) => `${String((error && error.name) || 'Error')}: ${String((error && error.message) || '')}`.replace(/https?:\/\/\S+/g, '[url]').replace(/[A-Za-z0-9_\-.]{20,}/g, '[long]').slice(0, 80);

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

    const ctx = makeContext(request, env, url, deps);
    const result = await route.run(ctx);
    await Promise.all(ctx.waiting);
    // A handler may return a ready Response (the Drive consent callback redirects the browser); everything else is JSON.
    if (result instanceof Response) {
      log('info', 'request', { route: url.pathname, status: result.status, ms: Date.now() - started });
      return result;
    }
    log('info', 'request', { route: url.pathname, status: 200, ms: Date.now() - started });
    return json(result, 200, cors);
  } catch (error) {
    if (error instanceof HttpError) {
      log('info', 'refused', { route: url.pathname, status: error.status, reason: error.code, ms: Date.now() - started });
      return fromHttpError(error, cors);
    }
    // A database failure says what failed (method, first path segment, HTTP status) so it can be found in the Cloudflare log.
    if (error instanceof DbError) log('error', 'db_error', { route: url.pathname, status: error.status, reason: error.op, ms: Date.now() - started });
    // v1.3.1: the message too (addresses and long random strings removed, so no token can reach the log).
    else log('error', 'unhandled', { route: url.pathname, status: 500, reason: safeReason(error), ms: Date.now() - started });
    return serverError(cors);
  }
}

/** v1.4.1: the Cron Trigger's run (index.js). */
export async function runCron(env, deps = {}) {
  try {
    await sweep(makeContext(null, env, null, deps));
  } catch (error) {
    log('error', 'cron_failed', { reason: safeReason(error) });
  }
}
