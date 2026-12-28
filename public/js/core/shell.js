/*
 * Purpose: the shared start-up of every page: soft deterrent, theme, language and strings, floating scrollbar, service worker with
 *   the update prompt, a global error net, then the page module for the current route inside an error boundary.
 * Added: v1.1.0 (admin route, switchable deterrent and floating scrollbar in v1.2.1)
 * Notes: the route comes from `<body data-route>` (landing, 404, send, admin). Page modules export `mount(ctx)`. The context hands
 *   a page its strings (`t`), the root element, small controls (theme and language buttons) and `applyStrings`. Changing the
 *   language reloaded the page until v1.3.1; now the strings are swapped and `st-lang` is fired, and a page that built its own text draws it again. v1.2.1: the admin route
 *   is English only (strings = en.json plus admin-en.json, no language choice). The right-click deterrent is off on an admin
 *   page in a browser that holds a remembered-device token or a signed-in session (`ctx.deterrent.refresh`).
 */
import { deterrentWanted, installDeterrent } from './deterrent.js';
import { installScrollbar } from './scrollbar.js';
import { installScrollLock } from './scroll-lock.js';
import { initTheme, toggleTheme, effectiveTheme, savedMode } from './theme.js';
import { applyStrings, loadAdminStrings, loadStrings, mergeStrings, resolveLang, translate } from './lang.js';
import { prefs, session } from './store.js';
import { registerWorker } from './update.js';
import { hello } from './api.js';
import { boundary, clear, el, errorView, toast } from './ui.js';
import { icon } from './icons.js';
import { log } from './log.js';

const PAGES = {
  landing: () => import('../pages/landing.js'),
  404: () => import('../pages/not-found.js'),
  send: () => import('../pages/send.js'),
  admin: () => import('../hub/hub.js'),
};

async function chooseLanguage(route) {
  const param = new URLSearchParams(location.search).get('lang');
  const saved = prefs.get('lang');
  // v1.3.2: a send link carries its own language (English unless the owner chose Bangla), so only `?lang=` or the sender's own earlier
  // choice come before it; the page applies the link's language once it knows it (ctx.setLang with keep: false).
  if (route === 'send') return resolveLang({ param, saved, device: [], country: 'XX' }).lang;
  const device = navigator.languages && navigator.languages.length ? [...navigator.languages] : [navigator.language];
  const input = { param, saved, device };
  let decision = resolveLang(input);
  if (decision.needsCountry) {
    let country = session.get('country');
    if (!country) {
      try {
        country = (await hello()).country || 'XX';
      } catch {
        country = 'XX';
      }
      session.set('country', country);
    }
    decision = resolveLang({ ...input, country });
  }
  return decision.lang;
}

async function createContext(root, admin, route) {
  const lang = admin ? 'en' : await chooseLanguage(route);
  document.documentElement.lang = lang;
  let strings = {};
  try {
    strings = await loadStrings(lang);
    if (admin) strings = mergeStrings(strings, await loadAdminStrings());
  } catch {
    log('warn', 'strings_failed', { reason: lang });
  }
  const t = (key, params) => translate(strings, key, params);
  let switching = false;
  const ctx = {
    root,
    lang,
    strings,
    t,
    applyStrings: () => applyStrings(document, strings),
    /** v1.3.1: the words change in place, so a running upload and the typed text are never lost. `?lang=` is taken out of the address: it would win over this choice on the next load. */
    /** `keep: false` (v1.3.2) shows a language without remembering it as this person's choice. */
    async setLang(next, { keep = true } = {}) {
      if (switching || next === ctx.lang) return;
      switching = true;
      try {
        const loaded = await loadStrings(next);
        strings = loaded;
        ctx.strings = loaded;
        ctx.lang = next;
        if (keep) prefs.set('lang', next);
        document.documentElement.lang = next;
        const url = new URL(location.href);
        if (keep && url.searchParams.has('lang')) {
          url.searchParams.delete('lang');
          history.replaceState(history.state, '', url);
        }
        applyStrings(document, loaded);
        window.dispatchEvent(new Event('st-lang'));
      } catch {
        toast(t('error.text'), { ms: 3000 });
      } finally {
        switching = false;
      }
    },
    /** Did this person (or their address) already choose a language? */
    chosen: () => Boolean(new URLSearchParams(location.search).get('lang') || prefs.get('lang')),
    themeToggle() {
      const button = el('button', { class: 'ui-iconbtn', type: 'button', 'aria-label': t('common.theme') });
      const paint = () => button.replaceChildren(icon(effectiveTheme(savedMode(), window.matchMedia('(prefers-color-scheme: dark)').matches) === 'dark' ? 'sun' : 'moon'));
      button.addEventListener('click', () => {
        toggleTheme();
        paint();
      });
      paint();
      return button;
    },
    langToggle() {
      const other = ctx.lang === 'bn' ? 'en' : 'bn';
      return el('button', { class: 'ui-btn ui-btn-quiet ui-btn-compact', type: 'button', 'aria-label': t('common.language'), on: { click: () => ctx.setLang(other) } }, icon('language', { size: 16 }), t('common.languageName'));
    },
  };
  return ctx;
}

export async function startShell() {
  const route = document.body.dataset.route || 'landing';
  const root = document.getElementById('app');
  const admin = route === 'admin';
  const control = installDeterrent(document, true);
  initTheme();
  installScrollbar();
  installScrollLock(); // v1.3.3: no scrolling behind a popup
  const ctx = await createContext(root, admin, route);
  /** `signedIn` is set by the admin page while a session is open. A remembered-device token also switches the deterrent off. */
  let signedIn = false;
  const refresh = async (state) => {
    if (typeof state === 'boolean') signedIn = state;
    let hasDevice = false;
    if (admin) hasDevice = Boolean((await import('../hub/device-store.js')).getDevice());
    control.set(deterrentWanted({ adminPage: admin, hasDevice, signedIn }));
  };
  ctx.deterrent = { refresh };
  if (admin) {
    window.addEventListener('st-device', () => refresh());
    refresh();
  }

  registerWorker({
    onReady: (apply) => toast(ctx.t('update.ready'), { actionLabel: ctx.t('update.reload'), onAction: apply }),
  });

  const fatal = () => {
    if (root.childElementCount === 0) {
      clear(root);
      root.append(errorView({ title: ctx.t('error.title'), text: ctx.t('error.text'), actionLabel: ctx.t('error.retry'), onAction: () => location.reload() }));
    }
  };
  window.addEventListener('error', () => log('error', 'window_error', { reason: 'error' }));
  window.addEventListener('unhandledrejection', () => log('error', 'unhandled_rejection', { reason: 'rejection' }));

  const load = PAGES[route] || PAGES.landing;
  await boundary(root, async () => (await load()).mount(ctx), { title: ctx.t('error.title'), text: ctx.t('error.text'), retry: ctx.t('error.retry') }).catch(fatal);
}
