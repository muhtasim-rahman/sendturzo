/*
 * Purpose: the landing page (/): logo, name and one line, no actions beyond the theme button (D-04). Opened as the installed app it
 *   goes to the last link this device used.
 * Added: v1.1.0 (v1.3.4: theme button and the installed app's jump)
 * Notes: the markup is static in index.html; this module only fills in the translated line.
 */
import { addThemeCorner } from '../core/corner.js';
import { prefs } from '../core/store.js';
import { isInstalled } from '../send/install-card.js';
import { CODE_PATTERN } from '../core/route.js';

export async function mount(ctx) {
  // v1.3.4: the installed app opens here; it goes straight to the last link this device used.
  const last = prefs.get('lastLink');
  if (isInstalled() && typeof last === 'string' && CODE_PATTERN.test(last)) return location.replace(`/send/${encodeURIComponent(last)}`);
  ctx.applyStrings();
  addThemeCorner(ctx);
}
