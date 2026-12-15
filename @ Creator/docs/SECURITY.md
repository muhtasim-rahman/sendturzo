# SECURITY

## 1. Layers (admin)
Hidden door, Google sign-in, whitelist by Google account id, 6-digit PIN, short session, 10-minute idle lock, rate limits, Turnstile after failures. Any single layer failing must not expose data. Nothing of the admin UI or data loads before step 5 of the flow in ARCHITECTURE.

## 2. Threat model
| Threat | Defence |
|---|---|
| Someone finds `/admin` | It is a plain 404. The door path is long, random, only hashed in the Worker |
| Brute force of the PIN | Peppered hash, constant time, per-IP and per-account lockout with escalation, Turnstile, alert push |
| A stranger signs in with Google | Refused generically; no record is created beyond a counter |
| Stolen unlocked admin phone | PIN after 10 minutes idle; session revocable; kill switch |
| Guessing a link code | 10 chars by default, rate limit, optional passcode, short expiry |
| Filling the owner's Drive | Link limits, per-IP limits, Turnstile, kill switch, quota meter |
| Leak of a Drive session URL | One file, bounded by declared size, expires, never logged |
| Leak of the database | Refresh tokens are encrypted with a Worker secret; PIN and secrets are not in it |
| XSS through file names or messages | `textContent` only, strict CSP, gate checks |
| Malware in uploads | Warn in admin panel, never auto-open, optional extension allow-list |
| Link preview bots consuming links | Validation happens by JS calling the Worker; bots fetch static HTML only |
| Cross-site abuse of the Worker | Origin allow-list, no cookies, bearer tokens only |

## 3. Headers (set in firebase.json)
- `Content-Security-Policy` (global, from v1.0.0): `default-src 'self'; script-src 'self'; connect-src 'self' <Worker origin>; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self'; font-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`. No Google or Cloudflare host is allowed globally. A page that needs one gets a path rule that overrides the header (Firebase applies the last matching rule for the same header; `tools/smoke.mjs` asserts this on the live site). v1.0.0: `/spike/**` adds `https://accounts.google.com/gsi/client` (script), `https://accounts.google.com/gsi/` (frame, connect), `https://accounts.google.com/gsi/style` (style) and `https://www.googleapis.com` (connect), as Google's Identity Services guide lists. The admin page gets the same Google hosts in v1.1, the receiver page gets Turnstile hosts in v1.4. The gate allows only the hosts listed in `tools/gate/rules.mjs`.
- `Referrer-Policy: no-referrer` (the `/spike/**` rule uses `strict-origin-when-cross-origin`, which Google recommends for Identity Services; cross-site it sends only the origin, never the path). `Cross-Origin-Opener-Policy: same-origin` (`/spike/**`, and later the admin page, use `same-origin-allow-popups` so the Google sign-in popup can answer). `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `X-Robots-Tag: noindex, nofollow`. `Permissions-Policy` switches off camera, microphone, geolocation, payment, usb, bluetooth, serial, hid and motion sensors, and keeps `screen-wake-lock` and `fullscreen` for this origin.
- `Cache-Control: no-cache` for html, js, css, json and the manifest, so a new deploy is picked up on the next load.
- Previews of sender files use `blob:` object URLs created in the browser. Nothing is uploaded for preview.

## 4. Secrets handling
- Only Cloudflare secrets, GitHub secrets, or the owner's private folder outside the project. Names and meanings: `docs/SETUP-GUIDE.md`.
- Rotation: if any secret appears in chat, a zip, a screenshot or a commit, treat it as leaked: rotate it first, then clean up. Private repo history still counts.
- The AI never asks for secret values. It asks the owner to set them in the dashboard and to confirm by name only.

## 5. Right-click and F12
Soft deterrent only (context menu and common DevTools shortcuts disabled outside inputs). It stops casual curiosity, nothing more. Real protection is server-side. No DevTools-detection traps (false positives, bad for users).

## 6. Incident steps
1. Pause all links (kill switch). 2. Rotate the affected secret. 3. Revoke sessions (change `SESSION_KEY`). 4. Review the audit log and send log. 5. Write a context entry.

## 7. Review checklist (every version before delivery)
Inputs validated and size-limited; every endpoint rate limited; no secret or id leaks in responses; errors generic; CSP still holds; no new third-party host; storage only via `store.js`; tests cover the new logic; run the `code-review` skill on Worker and auth code.
