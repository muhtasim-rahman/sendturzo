/*
 * Purpose: tiny script for the entry pages (landing, 404, /send placeholder): short-link redirect, language, strings, service worker.
 * Added: v1.0.0
 * Notes: Replaced by the shell and router in v1.1. Short codes on the 404 page go to /send/<code>; the admin door
 *   candidate is ignored until the Worker gate exists (v1.1).
 */
import { pickLang, loadStrings, applyStrings } from './core/lang.js';
import { classifyPath } from './core/route.js';

function redirectShortLink() {
  if (document.body.dataset.route !== '404') return;
  const target = classifyPath(location.pathname);
  if (target.kind === 'code') location.replace(`/send/${encodeURIComponent(target.code)}`);
}

async function showStrings() {
  const lang = pickLang(navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language]);
  document.documentElement.lang = lang;
  try {
    applyStrings(document, await loadStrings(lang));
  } catch {
    // The line stays hidden; the logo and name still show.
  }
}

function registerWorker() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
}

redirectShortLink();
showStrings();
registerWorker();
