/*
 * Purpose: come back to the admin PIN screen from a remembered device: send the device token to the Worker and keep the
 *   Google-stage proof it returns.
 * Added: v1.2.0
 * Notes: answers 'none' (no token, or the Worker refused it: the token is forgotten, the page stays a plain 404), 'retry' (the
 *   Worker could not be reached or asked to slow down: the token is kept) or 'ok' (a proof is now in sessionStorage under `pre`,
 *   the same key hub.js uses, so the normal PIN screen takes over). With no token in the browser no request is made at all.
 */
import { ApiError, resume } from '../core/api.js';
import { session } from '../core/store.js';
import { dropDevice, getDevice } from './device-store.js';

/** @param {(token: string) => Promise<{pre: string, exp: number}>} [callResume] replaceable in tests */
export async function resumeDevice(callResume = resume) {
  const device = getDevice();
  if (!device) return 'none';
  try {
    const res = await callResume(device.token);
    if (typeof res.pre !== 'string' || !Number.isInteger(res.exp)) throw new ApiError(0, 'bad_answer');
    session.set('pre', { token: res.pre, exp: res.exp });
    return 'ok';
  } catch (error) {
    if (error instanceof ApiError && (error.code === 'network' || error.code === 'rate_limited')) return 'retry';
    dropDevice();
    return 'none';
  }
}
