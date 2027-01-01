/*
 * Purpose: Worker entry point. Hands every request to the router.
 * Added: v1.0.0 (the timer in v1.4.1)
 * Notes: keep this file tiny; logic lives in router.js and the modules it imports.
 */
import { handle, runCron } from './router.js';

export default {
  fetch(request, env, context) {
    return handle(request, env, context ? { waitUntil: (p) => context.waitUntil(p) } : {});
  },
  // v1.4.1: the Cron Trigger (SETUP-GUIDE): sends that went silent are reported.
  scheduled(_event, env, context) {
    context.waitUntil(runCron(env));
  },
};
