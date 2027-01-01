/*
 * Purpose: what the 404 page does with an unknown path: a short code goes to /send/<code>; a long single segment is offered
 *   to the Worker as a possible admin door; a bare `/admin` (any capitals) goes to the real admin page; everything else is just a
 *   normal "page not found".
 * Added: v1.1.0 (/admin added in v1.2.0; the panel moved to its own page /admin/ in v1.2.1)
 * Notes: if the Worker accepts the door path, the door ticket is kept in sessionStorage (store.js) and the browser moves to
 *   /admin. If not, nothing visible happens: the page looks exactly like any other 404 and the message appears only after the
 *   check, so a visitor cannot tell a guessed door from a missing page. Before v1.2.1 this page also ran the panel for a remembered
 *   device (under the strict CSP); the one /admin/ page does that now, with the header rule that lets Google sign-in work.
 */
import { classifyPath } from '../core/route.js';
import { door } from '../core/api.js';
import { session } from '../core/store.js';
import { addThemeCorner } from '../core/corner.js';
import { versionTag } from '../core/ui.js';

export async function mount(ctx) {
  const target = classifyPath(location.pathname);
  if (target.kind === 'code') {
    location.replace(`/send/${encodeURIComponent(target.code)}${location.search}`);
    return;
  }
  if (target.kind === 'admin') {
    location.replace('/admin');
    return;
  }
  if (target.kind === 'door') {
    // v1.3.4: a direct invite link carries the code after `#`, which never reaches any server. It is kept for the sign-in page and
    // taken out of the address at once.
    const invite = new URLSearchParams(location.hash.slice(1)).get('invite') || '';
    if (/^[A-Za-z0-9-]{12,16}$/.test(invite)) {
      session.set('invite', invite);
      history.replaceState(history.state, '', location.pathname + location.search);
    }
    try {
      const res = await door(target.path);
      session.set('door', { ticket: res.ticket, nonce: res.nonce, clientId: res.clientId, exp: res.exp });
      location.replace('/admin');
      return;
    } catch {
      // Not the door (or the Worker is unreachable): stay a plain 404.
    }
  }
  // v1.3.1: every unknown address ends without the slash, like /admin/ does, so the two behave the same in the address bar.
  if (location.pathname.length > 1 && location.pathname.endsWith('/')) history.replaceState(history.state, '', location.pathname.replace(/\/+$/, '') + location.search + location.hash);
  ctx.applyStrings();
  ctx.root.append(versionTag());
  addThemeCorner(ctx);
}
