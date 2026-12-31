/*
 * Purpose: the photo or video an owner adds to a link: a popup on the sender's page, and a small button to open it again.
 * Added: v1.4.0
 * Notes: the popup opens by itself once per visit, on the page where files are chosen, never over an upload or another popup.
 *   "Hide for now" (also a tap outside, Esc or back) keeps it away until the page is loaded again; the close button keeps it away for
 *   3 hours on this device, for this address only, so a new photo shows at once. A link with a passcode gives the address only after
 *   the passcode. Nothing plays by itself; closing removes the player. A file that will not load leaves the "Open" button.
 *   `snoozed` and `snooze` are pure (media.test.mjs).
 */
import { el, openSheet } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { prefs } from '../core/store.js';

export const SNOOZE_SEC = 3 * 3600;
const PLAYERS = ['yt', 'drive', 'vimeo'];
const OPEN_DELAY_MS = 450; // the new screen settles first

export const snoozed = (all, code, url, now) => {
  const mine = all?.[code];
  return Boolean(mine && mine.u === url && mine.e > now);
};
/** The list of hidden popups with this one added; old entries are dropped. */
export const snooze = (all, code, url, now) => ({ ...Object.fromEntries(Object.entries(all || {}).filter(([, v]) => v && v.e > now)), [code]: { u: url, e: now + SNOOZE_SEC } });

const safe = (address) => /^https:\/\//i.test(String(address || ''));

/**
 * @param {{t: Function, code: string, fetchMedia: (pass: string) => Promise<object|null>, canOpen: () => boolean}} options
 * @returns {{chip: HTMLElement, sync: (view: object|null, pass: string) => Promise<void>}}
 */
export function createMediaPopup({ t, code, fetchMedia, canOpen }) {
  let media = null;
  let shown = ''; // the address already offered in this visit
  let sheet = null;
  let fetched = { pass: '', promise: null };
  let timer = 0;
  const chip = el('button', { class: 'snd-media-chip', type: 'button', hidden: true, on: { click: () => open() } });
  const nowSec = () => Math.floor(Date.now() / 1000);

  function paintChip() {
    chip.hidden = !media;
    if (media) chip.replaceChildren(icon(media.kind === 'img' ? 'image' : media.kind === 'link' ? 'link' : 'film', { size: 14 }), el('span', { text: t('send.media.view') }));
  }

  function content(m) {
    if (m.kind === 'link' || !safe(m.src)) return null;
    const box = el('div', { class: 'snd-media-box' });
    const failed = () => box.replaceChildren(el('p', { class: 'snd-media-failed', text: t('send.media.failed') }));
    if (m.kind === 'img') box.append(el('img', { class: 'snd-media-img', src: m.src, alt: t('send.media.title'), referrerpolicy: 'no-referrer', on: { error: failed } }));
    else if (m.kind === 'vid') box.append(el('video', { class: 'snd-media-video', src: m.src, controls: true, playsinline: true, preload: 'metadata', on: { error: failed } }));
    else if (PLAYERS.includes(m.kind)) {
      // YouTube refuses to play without knowing the site, so this one frame sends the origin (and nothing of the path).
      box.append(el('iframe', { class: `snd-media-frame is-${m.kind}${m.portrait ? ' is-portrait' : ''}`, title: t('send.media.title'), allow: 'fullscreen; picture-in-picture; encrypted-media', referrerpolicy: 'strict-origin-when-cross-origin', src: m.src }));
    } else return null;
    return box;
  }

  function open() {
    if (!media || sheet) return;
    const current = media;
    shown = current.url;
    let closedByButton = false;
    const view = content(current);
    const link = safe(current.url) ? el('a', { class: view ? 'ui-btn' : 'ui-btn ui-btn-primary', href: current.url, target: '_blank', rel: 'noopener noreferrer' }, icon('arrow-up-right-from-square', { size: 14 }), t('send.media.openLink')) : null;
    const later = el('button', { class: view ? 'ui-btn ui-btn-primary' : 'ui-btn', type: 'button', 'data-autofocus': true, on: { click: () => sheet?.close() } }, t('send.media.later'));
    const body = el('div', { class: 'snd-media' }, view, el('div', { class: 'snd-media-actions' }, view ? [link, later] : [later, link]), el('p', { class: 'snd-media-hint', text: t('send.media.hint') }));
    sheet = openSheet({
      title: t('send.media.title'),
      closeLabel: t('send.media.close'),
      className: 'snd-media-sheet',
      body,
      onClose: () => {
        if (closedByButton) prefs.set('mediaHidden', snooze(prefs.get('mediaHidden'), code, current.url, nowSec()));
        body.replaceChildren(); // the player stops with it
        sheet = null;
      },
    });
    sheet.element.addEventListener('click', (event) => {
      if (event.target.closest?.('.ui-sheet-head button')) closedByButton = true;
    }, true);
  }

  function offer() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!media || sheet || shown === media.url || !canOpen()) return;
      if (!snoozed(prefs.get('mediaHidden'), code, media.url, nowSec())) open();
    }, OPEN_DELAY_MS);
  }

  async function sync(view, pass) {
    let next = view?.state === 'ready' ? view.media || null : null;
    if (next?.locked) {
      if (!pass) next = null;
      else {
        if (fetched.pass !== pass) fetched = { pass, promise: fetchMedia(pass).catch(() => ((fetched = { pass: '', promise: null }), null)) };
        next = await fetched.promise;
      }
    }
    media = next;
    paintChip();
    if (media) offer();
  }

  return { chip, sync };
}
