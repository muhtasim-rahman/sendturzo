/*
 * Purpose: language choice and strings. Order of precedence: `?lang=` in the URL, the saved choice, the device language,
 *   the visitor's country (only when the device offers no supported language), then English. Also fills `[data-i18n]` text.
 * Added: v1.0.0 (resolver, saved choice, placeholders and country fallback added in v1.1.0; admin strings in v1.2.1)
 * Notes: pure helpers plus small async wrappers. Strings live in /i18n/en.json and /i18n/bn.json (rule R2), looked up as
 *   `a.b.c`, with `{name}` placeholders. Bangla countries: BD. Text is always set with textContent, never as markup.
 */
export const SUPPORTED = ['en', 'bn'];
export const BANGLA_COUNTRIES = ['BD'];

const base = (tag) => String(tag || '').toLowerCase().split('-')[0];

/** First supported language in the browser's preference order, or null. */
export function fromDevice(languages) {
  for (const tag of languages || []) if (SUPPORTED.includes(base(tag))) return base(tag);
  return null;
}

/** Kept from v1.0.0: the device language, else English. */
export const pickLang = (languages) => fromDevice(languages) || 'en';

export function fromCountry(country) {
  return BANGLA_COUNTRIES.includes(String(country || '').toUpperCase()) ? 'bn' : 'en';
}

/**
 * @param {{param?: string|null, saved?: string|null, device?: string[], country?: string|null}} input
 * @returns {{lang: string, source: 'url'|'saved'|'device'|'country'|'default', needsCountry: boolean}}
 *   needsCountry is true when only the visitor's country can decide, so the caller may ask the Worker for it.
 */
export function resolveLang({ param, saved, device, country } = {}) {
  if (SUPPORTED.includes(base(param)) && String(param).length <= 8) return { lang: base(param), source: 'url', needsCountry: false };
  if (SUPPORTED.includes(saved)) return { lang: saved, source: 'saved', needsCountry: false };
  const fromDev = fromDevice(device);
  if (fromDev) return { lang: fromDev, source: 'device', needsCountry: false };
  if (country) return { lang: fromCountry(country), source: 'country', needsCountry: false };
  return { lang: 'en', source: 'default', needsCountry: true };
}

/** Read `a.b.c` from a nested strings object. Returns undefined when any step is missing. */
export function lookup(strings, key) {
  return key.split('.').reduce((node, part) => (node && typeof node === 'object' ? node[part] : undefined), strings);
}

/** String for `key` with `{name}` placeholders filled. A missing key returns the key itself, so a gap is visible, not blank. */
export function translate(strings, key, params = {}) {
  const text = lookup(strings, key);
  if (typeof text !== 'string') return key;
  return text.replace(/\{([A-Za-z0-9_]+)\}/g, (whole, name) => (name in params ? String(params[name]) : whole));
}

export async function loadStrings(lang, fetchFn = (...a) => fetch(...a)) {
  const res = await fetchFn(`/i18n/${lang}.json`);
  if (!res.ok) throw new Error(`i18n ${res.status}`);
  return res.json();
}

/** v1.2.1: the admin panel is English only; its strings come from one extra file (never loaded on /send). */
export async function loadAdminStrings(fetchFn = (...a) => fetch(...a)) {
  const res = await fetchFn('/i18n/admin-en.json');
  if (!res.ok) throw new Error(`i18n admin ${res.status}`);
  return res.json();
}

/** Two string trees side by side (their top-level names never overlap). */
export const mergeStrings = (a, b) => ({ ...a, ...b });

/** Fill every `[data-i18n]` element with its string and reveal it. `[data-i18n-label]` sets aria-label. Text only. */
export function applyStrings(root, strings) {
  for (const node of root.querySelectorAll('[data-i18n]')) {
    const text = lookup(strings, node.dataset.i18n);
    if (typeof text === 'string') {
      node.textContent = text;
      node.hidden = false;
    }
  }
  for (const node of root.querySelectorAll('[data-i18n-label]')) {
    const key = node.dataset && node.dataset.i18nLabel;
    const text = key ? lookup(strings, key) : undefined;
    if (typeof text === 'string') node.setAttribute('aria-label', text);
  }
}
