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
- `Content-Security-Policy`: `default-src 'self'; script-src 'self' https://accounts.google.com https://challenges.cloudflare.com https://www.gstatic.com https://apis.google.com; connect-src 'self' https://sendturzo.programs-turzo.workers.dev https://www.googleapis.com https://*.googleapis.com; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self'; frame-src https://accounts.google.com https://challenges.cloudflare.com https://docs.google.com; frame-ancestors 'none'; base-uri 'none'; form-action 'none'` (tune in v1.0.0 with real traffic; keep it as strict as it works).
- `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Permissions-Policy` limited to what is used (wake-lock, notifications), `X-Robots-Tag: noindex, nofollow`.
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
