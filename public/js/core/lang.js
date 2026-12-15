/*
 * Purpose: language choice and string loading for pages without the full i18n core.
 * Added: v1.0.0
 * Notes: Pure helpers plus one fetch wrapper. The full resolver (saved choice, link language, switcher) replaces
 *   pickLang in v1.1. Strings live in /i18n/en.json and /i18n/bn.json (rule R2).
 */
export const SUPPORTED = ['en', 'bn'];

/** First supported language in the browser's preference order, else English. */
export function pickLang(languages) {
  for (const tag of languages || []) {
    const base = String(tag).toLowerCase().split('-')[0];
    if (SUPPORTED.includes(base)) return base;
  }
  return 'en';
}

/** Read `a.b.c` from a nested strings object. Returns undefined when any step is missing. */
export function lookup(strings, key) {
  return key.split('.').reduce((node, part) => (node && typeof node === 'object' ? node[part] : undefined), strings);
}

export async function loadStrings(lang, fetchFn = fetch) {
  const res = await fetchFn(`/i18n/${lang}.json`);
  if (!res.ok) throw new Error(`i18n ${res.status}`);
  return res.json();
}

/** Fill every `[data-i18n]` element with its string and reveal it. Text only, never markup. */
export function applyStrings(root, strings) {
  for (const node of root.querySelectorAll('[data-i18n]')) {
    const text = lookup(strings, node.dataset.i18n);
    if (typeof text === 'string') {
      node.textContent = text;
      node.hidden = false;
    }
  }
}
