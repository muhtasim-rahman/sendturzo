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
| Filling the owner's Drive | Link limits, per-device limits, Turnstile per link (v1.4.1), kill switch, quota meter |
| Leak of a Drive session URL | One file, bounded by declared size, expires, never logged |
| Leak of the database | Refresh tokens are encrypted with a Worker secret; PIN and secrets are not in it |
| XSS through file names or messages | `textContent` only, strict CSP, gate checks |
| Malware in uploads | Warn in admin panel, never auto-open, optional extension allow-list |
| Link preview bots consuming links | Validation happens by JS calling the Worker; bots fetch static HTML only |
| Cross-site abuse of the Worker | Origin allow-list, no cookies, bearer tokens only |
| Replaying a stolen Google ID token | Bound to the door ticket's nonce, `iat` within 10 minutes, ticket lives 15 minutes |
| Two people racing to be the first admin | A `first-wins` race on database timestamps, exactly one wins; the PIN is still required |
| A burst of parallel PIN guesses | The attempt is counted and re-read before the PIN is checked, so a burst gets at most one check per free slot and then the lock |
| An admin who is removed or revoked | Every admin call re-reads `adm/<sub>`; sessions and proofs issued before the revocation die at once |
| Door-path probing | Wrong guesses look like any 404, 30 per IP per hour, then 429; the path is only a keyed hash in a secret |

## 3. Headers (set in firebase.json)
- `Content-Security-Policy` (global, from v1.0.0): `default-src 'self'; script-src 'self'; connect-src 'self' <Worker origin>; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self'; font-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`. No Google or Cloudflare host is allowed globally. A page that needs one gets a path rule that overrides the header (Firebase applies the last matching rule for the same header; `tools/smoke.mjs` asserts this on the live site). v1.1.0: `/admin/**` adds `https://accounts.google.com/gsi/client` (script), `https://accounts.google.com/gsi/` (frame, connect) and `https://accounts.google.com/gsi/style` (style), as Google's Identity Services guide lists (the v1.0.0 `/spike/**` rule is gone). The receiver page gets Turnstile hosts in v1.4. The gate (`checkThirdPartyPaths`) fails the build if the global CSP names a third-party host or any other path adds one. The gate allows only the hosts listed in `tools/gate/rules.mjs`.
- `Referrer-Policy: no-referrer` (the `/admin/**` rule uses `strict-origin-when-cross-origin`, which Google recommends for Identity Services; cross-site it sends only the origin, never the path). `Cross-Origin-Opener-Policy: same-origin` (`/admin/**` uses `same-origin-allow-popups` so the Google sign-in popup can answer). `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `X-Robots-Tag: noindex, nofollow`. `Permissions-Policy` switches off camera, microphone, geolocation, payment, usb, bluetooth, serial, hid and motion sensors, and keeps `screen-wake-lock` and `fullscreen` for this origin.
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

## 8. Admin door numbers (v1.1.0, `@ Creator/worker/src/admin-policy.js`)
| Item | Value |
|---|---|
| Door ticket life | 15 minutes |
| Google proof (`pre`) | 12 hours for an admin, 15 minutes for a claim or an invite |
| Session idle life / absolute life | 10 minutes without a refresh / 12 hours |
| Invite | 12 characters, single use, 24 hours, 5 unused per admin |
| Wrong door guesses | 30 per IP per hour |
| Refused Google sign-ins | 10 per IP per hour |
| Wrong PINs | lock after 5 attempts in a row: 1 min, 5 min, 15 min, 1 h, 6 h, 24 h, from the newest attempt (per account and per IP); counted before the PIN is checked |
| In-isolate burst guard (best effort) | door 20, login 12, pin 12, session 60, admin 60, hello 60 per IP per minute |
Secrets are compared in constant time. Responses never contain the PIN hash, the path hash, any secret or a Google account id (tests assert it). The page never stores the PIN. Session data lives in sessionStorage (this tab only) and dies with the tab.

## 9. Source visibility (asked by the owner on 2026-12-16)
**Question:** the Worker and the database rules are pushed to GitHub; whoever sees them learns how the admin panel and the security work and may find a fault. Is there a better option?
**Rule of this project:** security must not depend on the source being secret (Kerckhoffs). Everything that must stay secret is outside the repo: `SESSION_KEY`, `PIN_PEPPER`, `ADMIN_PIN_HASH`, `ADMIN_PATH_HASH`, the service-account key and every token live only in Cloudflare secrets (and the owner's private folder). The hashes are keyed with the pepper, so even the hashes alone are useless. Knowing the code does not give a PIN, a door path or a session.
**What a reader of the source would learn:** the flow, the limits and lockout numbers, the endpoint names, where a bug could hide. That does help a patient attacker a little. It is why every security check has a test that was verified by breaking the check on purpose, and why the Worker is small and reviewed each version.
**What is not hidden by a private repo anyway:** `public/` is served to every visitor, so the browser code (including `js/admin/`, which is only *loaded* after sign-in, not *protected*) is readable by anyone who guesses its path. The `database/rules.json` file is deny-all and reveals nothing but that. Only the Worker source is truly server-side.
**Options, cheapest first:**
1. *Keep the repo private (current, D-03).* Only the owner can see it. Turn on 2-step verification, add no collaborators, enable secret scanning and push protection, never share zips. This is enough for a personal tool.
2. *Delete `@ Creator/` before the repo goes public (done in v1.1.2).* The Worker source, its tests, the version files and every doc now live inside `@ Creator/`, and nothing outside it depends on it (the gate and the remaining tests pass with it deleted, and this is tested). The Worker is pasted by hand into Cloudflare, so no workflow or Cloudflare connection needs the repo. What stays public then: `public/`, `firebase.json`, `database/rules.json` (deny-all), the CI file, the gate and the site tests. The history still contains `@ Creator/`; remove it from history first (D-18, `git filter-repo`) or start the public repo from a clean copy.
3. *Public showcase only.* Keep everything private and publish a separate hand-made repo with the front-end screens and a README for the portfolio. No auto-sync; the real code stays private.
Not recommended: hiding code by obfuscation, encrypting the repo, or inventing secret schemes. They add risk and maintenance and stop nothing a keyed hash and a PIN do not already stop.

## 10. v1.2.0: remembered devices, Drive, links
| Risk | Control |
|---|---|
| A stolen or copied browser profile with a device token | The token only yields a Google-stage proof; the 6-digit PIN (with lockout) is still needed. The admin can forget a device or sign out everywhere (kills all). Tokens stop 30 days after last use and at 90 days at most. |
| Someone probing `/admin` | Without a token in the browser the page makes no request and is a normal 404 (real 404 status). A forged or dead token gets the same generic refusal; 20 tries a minute per address. |
| Device tokens read from the database | The database holds only a coarse label and times; the token itself is never stored. It is signed, so it cannot be made up. |
| Guessing invite codes through the pre-check | Needs the door ticket, shares the 10-per-hour refused counter of sign-in, one generic answer, 60-bit codes. |
| Drive refresh token theft from the database | Sealed with AES-256-GCM, key from `TOKEN_KEY` (a Cloudflare secret), bound to its record; never returned by any route; revoked at Google on disconnect. |
| Forged Drive callback | The signed `state` (10 minutes, one admin, `k:'drv'`) and a still-whitelisted admin are required; every failure ends at the hub with a short word. |
| Folder chosen by a client | The Worker verifies it with Drive before saving; ids are matched against a strict pattern before they reach a URL or query. |
| Link code guessing | 10 characters of a 31-letter alphabet (about 50 bits), per-address limit on `/link`, unknown and malformed codes look the same. |
| What a sender learns from a link | The public view has no folder, label, passcode hash or admin; passcodes are stored as salted keyed hashes. |
| Picker CSP | The hub path (and only it) also allows `apis.google.com` for scripts and connections and `docs.google.com` and `content.googleapis.com` for frames; the gate allow-list is `PICKER_FRAME_ORIGINS`. Exact hosts to be confirmed on a real device. |
Numbers are in `@ Creator/worker/src/admin-policy.js` (`deviceSec`, `deviceMaxSec`, `deviceMax`, `deviceTouchSec`, `burst`).

## 11. v1.3.0: sender routes, the Picker's CSP, tokens
- **No sign-in for senders:** the link code is the secret. Every sender route needs the site's own browser Origin (`router.js`) and has an in-isolate burst limit (v1.4.1 removed `send` and `file`, see the v1.4.1 notes; before it: `pass` 12, `send` 30, `file` 120 per address per minute, `admin-policy.js`). Per-IP durable limits and Turnstile on suspicion arrive in v1.4.
- **Tokens:** `pass` (link code, the first 12 characters of the passcode hash, one day) and `send` (link code, send id, 3 days), both signed with `SESSION_KEY` and kind-checked, so an admin session is never a send token and a pass token is never a send token. Changing the link's passcode ends every earlier pass proof. Wrong passcodes are counted per address and link (10 an hour) and answered with 429 and `Retry-After`.
- **Limits are checked by the Worker** at every file from what the send already holds (files not given up, and their bytes), not from what the page says. A retried file replaces its first try. `full` stops only new sends.
- **Drive session address:** made by the Worker, returned to that sender only, never stored or logged by the Worker. The browser keeps it (and, for resuming after a reload, IndexedDB on that device) until the send ends. The Worker never accepts an address from a page, so there is no way to make it call another host.
- **Integrity:** `file/done` asks Drive for the file and requires the declared size, the tag `<send>.<file>` written when the session was made, and the send's folder as parent. A file that fails is marked failed and has to be sent again.
- **CSP for the Picker (RULES A10):** `/admin{,/**}` alone allows inline styles; the reason, the limit (styles only) and the gate rule are in RULES A10. If a style or frame host is still blocked, the way-out sheet prints its name.
- **What a sender's page can set:** name 60, message 200, file name 200, mime type, device fields (platform 40, screen size, languages 80, time zone 60, connection 16). Control and direction-override characters are removed first. The user agent comes from the request header. Coordinates and postal codes are never read from Cloudflare's data.
- **Archived looks stopped** to a sender; an unknown code looks invalid. A paused link and a stopped link stay different on purpose (the owner chose them).

## 12. v1.3.2
- Addresses may be 1 to 128 characters (owner's choice). A short one can be guessed; anyone who has it can send files. The editor warns below 6 and suggests a passcode; per-IP rate limits for wrong codes stay in-memory only until v1.4.
- Per-device send limits and "different visitors" rest on a random id the browser holds: clearing site data resets them. They are conveniences, not controls.
- Allow-list: checked at Google sign-in, PIN and device resume; turning it on or removing an entry ends the other admin's sessions and remembered devices. An empty list restricts nothing; `ADMIN_EMAILS` is always allowed.
- `ADMIN_PATH` (optional secret) is returned only to a signed-in admin, only when it matches `ADMIN_PATH_HASH`.
- A link's own folder keeps its Drive account (`da`); an account a link depends on (the Bin included) cannot be removed.

## v1.3.3 notes
- Link passcodes now also exist sealed with `TOKEN_KEY` (A25). A leak of the database alone does not reveal them; a leak of the database and `TOKEN_KEY` together would.
- The hourly and per-device limits count the browser's random id and are advisory: clearing browser data starts the count again. They are a politeness limit, not an abuse defence; the per-address flood guards stay.
- Gmail dots and `+tag` are ignored only for `gmail.com` and `googlemail.com`.

## v1.3.4 notes
- Lock waits are shorter than before (at most 30 minutes, attempts forgotten after 6 hours). A PIN guess still needs a Google-authenticated admin or a remembered device.
- The direct invite link holds the secret admin address and a code. The code sits after `#`, so it is not sent to a server. Whoever holds the link still needs a Google account and the PIN. It can be revoked.
- Invite codes are still stored only as keyed hashes; the list keeps the last four characters.
- Any Google account can now be connected as a Drive; only a signed-in admin can start that.

## v1.4.0 notes
- Media links: the host of a picture or video sees the sender's IP and browser (privacy page). No referrer for pictures and files; the three players get only the site's origin (YouTube needs it).
- The Worker reads a pasted page only for a signed-in admin, over https to a named host (no IP numbers, ports or credentials), 8 seconds and 300 KB at most; only Open Graph and Twitter tags are used, never markup.
- On a passcode link the media address is not sent before the passcode proof.
- `img-src https:` and `media-src https:` exist on `/send` only; the gate fails on them anywhere else. The admin path's policy is unchanged.

## v1.4.1: review of this version
**Added**
- PIN before sensitive actions (`su` in the session token, 60 s, decided by the Worker): delete a link or empty the Bin; change a link's address, passcode or folder; see a passcode; kill switch; invites, admins, allowed emails; Drive connect, disconnect, default folder, folder removal; forget a device; sign out everywhere; delete a send record. Same counting and lock as the sign-in PIN.
- Kill switch (`sys/off`): link records untouched; new sends and new files refused; running pages stop at their next status call.
- Guessing: wrong addresses (`/link`, `/link/media`, `/link/pass`, `/send/start`) counted by a keyed IP hash; Turnstile from 5, the stepped wait from 10; one wrong address counts once. A proof is bound to the address and lasts an hour.
- No limit by address on sending (owner's rule). A link with 15 sends in 10 minutes asks the next sender for Turnstile.
- Push: endpoints accepted only for the browsers' push services, https, no port; redirects not followed; payload encrypted (RFC 8291); no message, file name or IP in it. Notification taps open only `/admin…`.
- Admin log (180 days), without secrets. Send log and admin log render every value as text.
- Bin restore and delete in bulk (they failed past Cloudflare's 50 calls per request; the test double now enforces 50).

**Known limits (accepted or open)**
- File bytes go straight to Google. The kill switch, a pause or a delete cannot take back an upload address already handed out; a changed client could finish that one file.
- [verify] whether Drive itself refuses more bytes than the size declared for an upload session. The Worker marks a mismatch as failed and never deletes from Drive.
- The Turnstile guards need both Turnstile variables. Without them only the stepped wait on wrong addresses remains, and nothing slows a script that holds a valid link (the per-device limit uses an id the script can change). The kill switch is the answer then.
- People behind one mobile address share the wrong-address count: heavy guessing by one can make another wait up to 30 minutes to OPEN a link (running sends are not affected).
- The PIN popup protects an unlocked panel in the wrong hands, not a stolen PIN.
- The send log reads its whole index for each page; [verify] CPU time once there are many thousands of sends.
- [verify] on the live Worker: CPU time of push encryption within the free plan's limit; Turnstile widget under the page's CSP.
