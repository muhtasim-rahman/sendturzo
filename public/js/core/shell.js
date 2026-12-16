/*
 * Purpose: the shared start-up of every page: soft deterrent, theme, language and strings, service worker with the update
 *   prompt, a global error net, then the page module for the current route inside an error boundary.
 * Added: v1.1.0
 * Notes: the route comes from `<body data-route>` (landing, 404, send, hub). Page modules export `mount(ctx)`. The context hands
 *   a page its strings (`t`), the root element, small controls (theme and language buttons) and `applyStrings`. Changing the
 *   language reloads the page; state that must survive (the sign-in proof) already lives in sessionStorage.
 */
import { installDeterrent } from './deterrent.js';
import { initTheme, toggleTheme, effectiveTheme, savedMode } from './theme.js';
import { applyStrings, loadStrings, resolveLang, translate } from './lang.js';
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
  hub: () => import('../hub/hub.js'),
};

async function chooseLanguage() {
  const device = navigator.languages && navigator.languages.length ? [...navigator.languages] : [navigator.language];
  const input = { param: new URLSearchParams(location.search).get('lang'), saved: prefs.get('lang'), device };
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

async function createContext(root) {
  const lang = await chooseLanguage();
  document.documentElement.lang = lang;
  let strings = {};
  try {
    strings = await loadStrings(lang);
  } catch {
    log('warn', 'strings_failed', { reason: lang });
  }
  const t = (key, params) => translate(strings, key, params);
  const ctx = {
    root,
    lang,
    strings,
    t,
    applyStrings: () => applyStrings(document, strings),
    setLang(next) {
      prefs.set('lang', next);
      location.reload();
    },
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
      const other = lang === 'bn' ? 'en' : 'bn';
      return el('button', { class: 'ui-btn ui-btn-quiet ui-btn-compact', type: 'button', 'aria-label': t('common.language'), on: { click: () => ctx.setLang(other) } }, icon('language', { size: 16 }), t('common.languageName'));
    },
  };
  return ctx;
}

export async function startShell() {
  const route = document.body.dataset.route || 'landing';
  const root = document.getElementById('app');
  installDeterrent();
  initTheme();
  const ctx = await createContext(root);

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
