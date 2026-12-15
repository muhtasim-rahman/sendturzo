/*
 * Purpose: the Worker request router: origin check, preflight, method check, route table, generic error handling.
 * Added: v1.0.0
 * Notes: a pure `handle(request, env)` so tests can call it with plain fakes. Rate limiting arrives in v1.1; /health
 *   is static and cheap. Spike routes (S-1 to S-5) are temporary and stay dark unless the SPIKE_KEY secret exists; they are
 *   removed in v1.1.
 */
import { VERSION } from './version.js';
import { corsHeaders, isAllowedOrigin } from './cors.js';
import { json, notFound, forbidden, methodNotAllowed, serverError } from './respond.js';
import { log } from './log.js';
import { handleSpike } from './spike.js';

const ROUTES = {
  '/health': { methods: ['GET'], run: async () => ({ ok: true, name: 'sendturzo', version: VERSION }) },
};

export async function handle(request, env) {
  const started = Date.now();
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  const cors = corsHeaders(origin, env);

  try {
    // A browser origin that is not on the allow-list gets nothing, not even a body.
    if (origin !== null && !isAllowedOrigin(origin, env)) return forbidden();

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    if (url.pathname.startsWith('/spike/')) {
      const spike = await handleSpike(request, env, url, cors);
      if (spike) return spike;
      return notFound(cors);
    }

    const route = ROUTES[url.pathname];
    if (!route) return notFound(cors);
    if (!route.methods.includes(request.method)) return methodNotAllowed(route.methods.join(', '), cors);
    const body = await route.run(request, env);
    log('info', 'request', { route: url.pathname, status: 200, ms: Date.now() - started });
    return json(body, 200, cors);
  } catch {
    log('error', 'unhandled', { route: url.pathname, status: 500, ms: Date.now() - started });
    return serverError(cors);
  }
}
