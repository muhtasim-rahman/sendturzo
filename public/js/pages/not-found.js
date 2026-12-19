/*
 * Purpose: what the 404 page does with an unknown path: a short code goes to /send/<code>; a long single segment is offered
 *   to the Worker as a possible admin door; `/admin` opens the admin panel for a remembered device; everything else is just a
 *   normal "page not found".
 * Added: v1.1.0 (/admin and the remembered device added in v1.2.0)
 * Notes: if the Worker accepts the door path, the door ticket is kept in sessionStorage (store.js) and the browser moves to /hub/.
 *   If not, nothing visible happens: the page looks exactly like any other 404 and the message appears only after the
 *   check, so a visitor cannot tell a guessed door from a missing page. `/admin` follows the same rule: without a device token in
 *   this browser it makes NO request and stays a plain 404; with one, the Worker decides, and a refusal also ends as a plain 404.
 *   The panel then runs on this very page under the strict global CSP (no Google script is needed to come back).
 */
import { classifyPath } from '../core/route.js';
import { door } from '../core/api.js';
import { session } from '../core/store.js';
import { el } from '../core/ui.js';
import { getDevice } from '../hub/device-store.js';
import { resumeDevice } from '../hub/resume.js';

/** Add a stylesheet and wait for it, but never longer than 6 seconds: a slow style file must not keep the PIN screen away. */
function loadStyle(href) {
  return new Promise((resolve, reject) => {
    const link = el('link', { rel: 'stylesheet', href });
    const timer = setTimeout(resolve, 6000);
    link.addEventListener('load', () => {
      clearTimeout(timer);
      resolve();
    });
    link.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('style_failed'));
    });
    document.head.append(link);
  });
}

/** @returns {Promise<'ok'|'none'|'retry'>} 'ok' means the page has been replaced by the hub */
async function openAdmin(ctx) {
  if (!getDevice()) return 'none';
  const outcome = await resumeDevice();
  if (outcome !== 'ok') return outcome;
  try {
    await Promise.all(['/css/hub.css', '/css/admin.css', '/css/send.css'].map(loadStyle));
    const { mount } = await import('../hub/hub.js');
    await mount(ctx);
    return 'ok';
  } catch {
    return 'retry';
  }
}

export async function mount(ctx) {
  const target = classifyPath(location.pathname);
  if (target.kind === 'code') {
    location.replace(`/send/${encodeURIComponent(target.code)}${location.search}`);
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
  if (target.kind === 'admin') {
    const outcome = await openAdmin(ctx);
    if (outcome === 'ok') return;
    ctx.applyStrings();
    if (outcome === 'retry') ctx.root.append(el('button', { class: 'ui-linkbtn', type: 'button', on: { click: () => location.reload() } }, ctx.t('notFound.retry')));
    return;
  }
  ctx.applyStrings();
}
