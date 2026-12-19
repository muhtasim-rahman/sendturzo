/*
 * Purpose: the sender's page /send/<code>: asks the Worker about the link and shows the ready screen or the reason it cannot be used.
 * Added: v1.0.0 (a placeholder until v1.2.0, which shows the real ready screen; sending files arrives in v1.3)
 * Notes: the Worker answers with the link's public view only. An unknown, malformed or removed code is shown exactly like any invalid
 *   link. While loading there is a skeleton; a failed request shows a retry. The page language is the usual one (URL `?lang=` first,
 *   so a link with a fixed language works), and `/<code>` links arrive here through pages/not-found.js with their query kept.
 */
import { el, clear, skeleton, errorView } from '../core/ui.js';
import { ApiError, linkInfo } from '../core/api.js';
import { renderLinkState } from './send-ready.js';

export async function mount(ctx) {
  const { root, t } = ctx;
  const code = location.pathname.split('/').filter(Boolean)[1] || '';
  root.classList.remove('ui-entry');
  const host = el('main', { class: 'snd-screen' });

  async function load() {
    clear(host);
    host.append(el('div', { class: 'snd-card' }, skeleton(4)));
    try {
      const view = await linkInfo(code);
      renderLinkState(host, t, view, { lang: ctx.lang });
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.code === 'not_found')) renderLinkState(host, t, { state: 'invalid' }, { lang: ctx.lang });
      else {
        clear(host);
        host.append(el('div', { class: 'snd-card' }, errorView({ title: t('error.title'), text: t('error.text'), actionLabel: t('error.retry'), onAction: load })));
      }
    }
  }

  clear(root);
  root.append(el('div', { class: 'snd-top' }, ctx.langToggle(), ctx.themeToggle()), host);
  load();
}
