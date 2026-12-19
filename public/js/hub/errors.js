/*
 * Purpose: which message key an ApiError from the sign-in, invite or PIN steps should show.
 * Added: v1.2.0
 * Notes: split out of signin.js so the sign-in screen and the invite sheet can both use it without importing each other.
 *   The Worker's refusals are all generic on purpose, so the answers here are generic too.
 */
import { ApiError } from '../core/api.js';
import { clock } from '../core/idle.js';

/** Message key and params for an ApiError from sign-in or PIN steps. */
export function messageFor(error) {
  if (!(error instanceof ApiError)) return { key: 'hub.errors.generic' };
  if (error.code === 'denied') return { key: 'hub.errors.denied' };
  if (error.code === 'rate_limited' || error.code === 'locked') return { key: 'hub.errors.rateLimited', params: { time: clock(error.retryAfter) } };
  if (error.code === 'network') return { key: 'hub.errors.network' };
  return { key: 'hub.errors.generic' };
}
