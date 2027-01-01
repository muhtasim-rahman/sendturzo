/*
 * Purpose: what was typed or pasted on the home page → a link code, or why it cannot be one.
 * Added: v1.4.1
 * Notes: pure (site tests run it in Node). Accepts the link ID alone, any form of this site's link (/send/<code>, /<code>,
 *   /s/<code>), also inside a pasted message. A link of another website is refused and never opened.
 */
import { CODE_PATTERN, classifyPath } from '../core/route.js';

export const SITE_HOSTS = ['sendturzo.web.app', 'sendturzo.firebaseapp.com'];
const LINKISH = /^(https?:\/\/|[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?\/)/i;

/** @returns {{code: string} | {error: 'empty'|'foreign'|'bad'}} */
export function readInput(value, here = '') {
  const text = String(value ?? '').trim();
  if (!text) return { error: 'empty' };
  const words = text.split(/\s+/);
  const link = words.find((word) => LINKISH.test(word));
  if (link) {
    let url;
    try {
      url = new URL(/^https?:/i.test(link) ? link.replace(/[.,;:)\]}>"'।]+$/, '') : `https://${link.replace(/[.,;:)\]}>"'।]+$/, '')}`);
    } catch {
      return { error: 'bad' };
    }
    if (![...SITE_HOSTS, here].includes(url.host.toLowerCase())) return { error: 'foreign' };
    const path = url.pathname.toLowerCase();
    const parts = path.split('/').filter(Boolean);
    if (parts[0] === 'send') return parts.length === 2 && CODE_PATTERN.test(parts[1]) ? { code: parts[1] } : { error: 'bad' };
    const target = classifyPath(path);
    return target.kind === 'code' ? { code: target.code } : { error: 'bad' };
  }
  if (words.length !== 1) return { error: 'bad' };
  const code = words[0].toLowerCase().replace(/^\/+(s\/|send\/)?|\/+$/g, '');
  return CODE_PATTERN.test(code) ? { code } : { error: 'bad' };
}
