/*
 * Purpose: the home page (/): one bar to type or paste a link or its ID and open it; the developer card; the version.
 * Added: v1.1.0 (v1.3.4: theme button and the installed app's jump; v1.4.1: the box that opens a link, instead of the jump)
 * Notes: the text and the form are static in index.html, so a visitor without scripts (Google's app check) still sees what the
 *   site is. The address is checked with the Worker before the page leaves; wrong ones are counted there (guard.js). The button to
 *   the admin panel is loaded only in a browser that is remembered or signed in as an admin.
 */
import { el, fill, errorDetails, versionTag } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, linkInfo } from '../core/api.js';
import { withHuman } from '../core/human.js';
import { prefs, session } from '../core/store.js';
import { clock } from '../core/idle.js';
import { CODE_PATTERN } from '../core/route.js';
import { creatorCard } from '../send/creator.js';
import { readInput } from './home-code.js';

export async function mount(ctx) {
  const t = (key, params) => ctx.t(key, params);
  const form = document.getElementById('home-form');
  const input = document.getElementById('home-input');
  const paste = document.getElementById('home-paste');
  const go = document.getElementById('home-go');
  const status = document.getElementById('home-status');
  const tools = document.getElementById('home-tools');
  const extra = document.getElementById('home-extra');
  const footer = document.getElementById('home-footer');
  let busy = false;
  let timer = null;
  let admin = null;

  const say = (key, params, error) => {
    status.classList.toggle('is-bad', Boolean(key));
    fill(status, key ? el('span', { text: t(key, params) }) : null, error ? errorDetails(error, { details: t('error.details'), copy: t('error.copy'), copied: t('common.copied') }) : null);
  };
  const setBusy = (on) => {
    busy = on;
    go.disabled = on;
    go.classList.toggle('is-busy', on);
    form.setAttribute('aria-busy', String(on));
  };

  /** Too many wrong addresses: count the wait down, then let the person try again. */
  function wait(seconds) {
    const until = Date.now() + seconds * 1000;
    clearInterval(timer);
    const tick = () => {
      const left = Math.ceil((until - Date.now()) / 1000);
      if (left > 0) {
        go.disabled = true;
        return say('home.errors.wait', { time: clock(left) });
      }
      clearInterval(timer);
      go.disabled = false;
      return say('');
    };
    timer = setInterval(tick, 1000);
    tick();
  }

  async function submit() {
    if (busy || go.disabled) return;
    const read = readInput(input.value, location.host);
    if (read.error) return say(`home.errors.${read.error}`);
    say('');
    setBusy(true);
    try {
      await withHuman(t, (human) => linkInfo(read.code, { human }));
      location.assign(`/send/${encodeURIComponent(read.code)}`);
      return undefined; // the button keeps turning until the next page is there
    } catch (error) {
      setBusy(false);
      if (error.message === 'cancelled') return undefined;
      if (!(error instanceof ApiError)) return say('home.errors.server', {}, error);
      if (error.status === 404) return say('home.errors.missing');
      if (error.code === 'rate_limited') return wait(error.retryAfter || 60);
      return say(error.code === 'network' ? 'home.errors.network' : 'home.errors.server', {}, error);
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submit();
  });
  input.addEventListener('input', () => {
    if (!go.disabled) say('');
  });
  paste.addEventListener('click', async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) return say('home.errors.empty');
      input.value = text.slice(0, 500);
      say('');
      go.focus();
    } catch {
      input.focus(); // the browser did not allow reading: the person pastes by hand
      say('home.errors.paste');
    }
    return undefined;
  });

  const paint = () => {
    ctx.applyStrings();
    input.placeholder = t('home.placeholder');
    for (const [button, label] of [[paste, t('home.paste')], [go, t('home.open')]]) {
      button.setAttribute('aria-label', label);
      button.title = label;
    }
    fill(paste, icon('paste', { size: 18 }));
    fill(go, icon('arrow-right', { size: 18 }));
    const last = prefs.get('lastLink'); // v1.3.4 remembered it; here it is one tap away
    fill(extra, typeof last === 'string' && CODE_PATTERN.test(last) ? el('a', { class: 'home-last', href: `/send/${encodeURIComponent(last)}`, title: t('home.last') }, icon('clock', { size: 13 }), el('span', { class: 'ui-sr', text: t('home.last') }), el('strong', { text: last })) : null);
    fill(tools, admin ? admin(t) : null, ctx.langToggle(), ctx.themeToggle());
    fill(footer, creatorCard(t), versionTag());
  };
  for (const node of document.querySelectorAll('[data-icon]')) node.prepend(icon(node.dataset.icon, { size: 17 }));
  paint();
  window.addEventListener('st-lang', paint);
  if (prefs.get('dev') || session.get('ses')) {
    import('./home-admin.js')
      .then((module) => {
        admin = module.adminButton;
        paint();
      })
      .catch(() => {});
  }
}
