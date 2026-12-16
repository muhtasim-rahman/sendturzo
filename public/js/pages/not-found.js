/*
 * Purpose: what the 404 page does with an unknown path: a short code goes to /send/<code>; a long single segment is offered
 *   to the Worker as a possible admin door; everything else is just a normal "page not found".
 * Added: v1.1.0
 * Notes: if the Worker accepts the path, the door ticket is kept in sessionStorage (store.js) and the browser moves to /hub/.
 *   If not, nothing visible happens: the page looks exactly like any other 404 and the message appears only after the
 *   check, so a visitor cannot tell a guessed door from a missing page.
 */
import { classifyPath } from '../core/route.js';
import { door } from '../core/api.js';
import { session } from '../core/store.js';

export async function mount(ctx) {
  const target = classifyPath(location.pathname);
  if (target.kind === 'code') {
    location.replace(`/send/${encodeURIComponent(target.code)}`);
    return;
  }
  if (target.kind === 'door') {
    try {
      const res = await door(target.path);
      session.set('door', { ticket: res.ticket, nonce: res.nonce, clientId: res.clientId, exp: res.exp });
      location.replace('/hub/');
      return;
    } catch {
      // Not the door (or the Worker is unreachable): stay a plain 404.
    }
  }
  ctx.applyStrings();
}
