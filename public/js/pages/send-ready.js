/*
 * Purpose: draw what a sender sees for a link without running a send: the plain message for a link that cannot be used, or the welcome screen
 *   for one that can. Used by the live preview in the admin link form.
 * Added: v1.2.0
 * Notes: shared with the admin's preview so the preview is the same drawing as the real page, not a copy of it. It takes the link's PUBLIC view
 *   only (the Worker never sends more) and a translate function, so the preview can be shown in the link's own language. v1.3.0: the drawing moved
 *   to send/view-state.js (closed links) and send/compose.js (the welcome screen); this file only chooses between them. The real page
 *   (pages/send.js) calls those two directly and adds everything that happens after.
 */
import { renderClosed } from '../send/view-state.js';
import { renderCompose } from '../send/compose.js';

/**
 * @param {HTMLElement} host where to draw (emptied first)
 * @param {(key: string, params?: object) => string} t translate function of the language to show
 * @param {object} view the public view of a link (`state`, `passcode`, `prefillName`, ...) or `{state: 'invalid'}`
 * @param {{lang: string, preview?: boolean}} options
 */
export function renderLinkState(host, t, view, { lang, preview = false }) {
  if (view.state !== 'ready') return renderClosed(host, t, view, { lang });
  return renderCompose(host, t, view, { lang, preview });
}
