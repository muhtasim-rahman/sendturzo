/*
 * Purpose: "Photo or video link" in the link editor: the address the owner pastes, what it was recognised as, and a warning when
 *   senders will not be able to see it.
 * Added: v1.4.0
 * Notes: the Worker recognises the address (`/admin/links/media`); the panel loads nothing from it (the panel's content policy stays
 *   closed to other hosts), so there is no preview here, only "Open" in a new tab. The sender's page shows it in a popup.
 */
import { el, fill } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError } from '../core/api.js';

const WAIT_MS = 700;
const ICONS = { img: 'image', vid: 'film', yt: 'film', vimeo: 'film', drive: 'folder', link: 'link' };

/**
 * @param {{t: Function}} ctx
 * @param {{value: string, known?: {kind: string, url: string}|null, check: (url: string) => Promise<object>, onChange: (value: string) => void}} options
 * @returns {HTMLElement}
 */
export function mediaField({ t }, { value, known = null, check, onChange }) {
  const input = el('input', { id: 'lf-media', class: 'ui-input adm-plain', type: 'url', inputmode: 'url', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: '600', placeholder: t('admin.links.media.placeholder'), value });
  const clear = el('button', { class: 'ui-iconbtn', type: 'button', 'aria-label': t('admin.links.media.remove'), title: t('admin.links.media.remove'), on: { click: () => {
    input.value = '';
    input.dispatchEvent(new Event('input'));
    input.focus();
  } } }, icon('xmark', { size: 16 }));
  const state = el('div', { class: 'adm-media-state', role: 'status', 'aria-live': 'polite' });
  let timer = 0;
  let asked = 0;

  const line = (iconName, text, extra = '') => el('p', { class: `adm-media-line ${extra}`.trim() }, icon(iconName, { size: 14 }), el('span', { text }));
  function show(media, shared) {
    fill(
      state,
      el('div', { class: 'adm-media-found' }, line(ICONS[media.kind] || 'link', t(`admin.links.media.kind.${media.kind}`)), el('a', { class: 'ui-linkbtn', href: media.url, target: '_blank', rel: 'noopener noreferrer', text: t('admin.links.media.open') })),
      shared === false ? line('triangle-exclamation', t('admin.links.media.notShared'), 'adm-status-bad') : null,
    );
  }

  async function describe() {
    const url = input.value.trim();
    const mine = ++asked;
    if (!url) return fill(state);
    fill(state, line('clock', t('admin.links.media.checking')));
    try {
      const res = await check(url);
      if (mine === asked) show(res.media, res.shared);
    } catch (error) {
      if (mine !== asked || (error instanceof ApiError && error.status === 401)) return undefined;
      fill(state, line('triangle-exclamation', t(error instanceof ApiError && error.code === 'bad_media' ? 'admin.links.errors.badMedia' : 'admin.links.media.failed'), 'adm-status-bad'));
    }
    return undefined;
  }

  input.addEventListener('input', () => {
    clear.hidden = !input.value;
    onChange(input.value.trim());
    clearTimeout(timer);
    asked++;
    fill(state);
    timer = setTimeout(describe, WAIT_MS);
  });
  clear.hidden = !value;
  if (value && known && known.url === value) show(known, null);
  else if (value) describe();
  return el('div', { class: 'ui-field' }, el('label', { class: 'ui-label', for: 'lf-media', text: t('admin.links.media.label') }), el('div', { class: 'adm-media-row' }, input, clear), state, el('p', { class: 'ui-hint', text: t('admin.links.media.hint') }));
}
