/*
 * Purpose: Worker entry point. Hands every request to the router.
 * Added: v1.0.0
 * Notes: keep this file tiny; logic lives in router.js and the modules it imports.
 */
import { handle } from './router.js';

export default {
  fetch(request, env) {
    return handle(request, env);
  },
};
