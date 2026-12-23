# CONTEXT-00 — universal (APPEND-ONLY)

Never edit or delete earlier text. Append a dated entry to add or supersede something. Keep entries under 2 KB.

## Entry 2026-12-14 — Planning chat result

### Identity and IDs (non-secret)
- Name: SendTurzo (one word). Site https://sendturzo.web.app. Worker https://sendturzo.programs-turzo.workers.dev (name `sendturzo`). Repo github.com/muhtasim-rahman/sendturzo, PRIVATE, `@ Creator` is tracked.
- Firebase project (id, authDomain, messagingSenderId, appId, apiKey): the values live in the owner's private `.env` (see D-17), not here. Restrict the API key by HTTP referrer. `measurementId` and Analytics are NOT used. Storage bucket unused.
- Default Drive parent: `projects/SendTurzo`. Its folder id and the current Drive size live in the private `.env`. The Drive size returns to the standard 15 GB later.
- Brand: logo Mirror, icon/favicon Corner, accent Rose (#B33A5A / #F08AA3). Creator card in Linkivo style, photo with transparent background.
- Owner contact line for senders: mdturzo.web.app/contact

### Decision log (L = locked by owner, D = default set by AI, P = proposed by AI, owner did not object)
- D-01 L Stack: plain JS, no build, Firebase Hosting + RTDB, Cloudflare Worker, Google Drive. Free tools only, fewest platforms.
- D-02 L Versioning: v1.0 setup base; v1.x = a new part; v1.x.y = fix or addition. Five parts (v1.1 to v1.5) finish the project. Per-version context files. No separate memory files; context files plus Claude Project memory only.
- D-03 L Repo private; `@ Creator` not ignored; secrets never committed.
- D-04 L Links: 10-char code by default, customisable or regenerate. `/s/<code>` and `/<code>` redirect to `/send/<code>`. All sender work happens on `/send`. Landing page simple with no actions.
- D-05 L Admin: Google sign-in only; non-admin accounts refused; 2 to 3 admins; PIN is 6 digits, one value in a Cloudflare secret, auto lock after 10 minutes, nothing visible without it. PIN-before-Google was rejected (it exposes a PIN screen at /admin).
- D-06 P Admin workflow: hidden door path, Google sign-in (no Firebase Auth), whitelist by Google account id, then PIN; invite codes for new admins; first-admin claim. Owner said "do whichever is more secure".
- D-07 L Drive: default send folder inside `projects/SendTurzo`; any other folder selectable; sender gets no Drive access after upload. Each send goes into its own subfolder `<Name>_<YYYY-MM-DD>_<HHmm>` (name if given), recorded in the admin panel with a link.
- D-08 L Upload: chunked, resumable, pause/resume/stop/retry, byte-exact; screen stays on; reload or close then reopen continues; queue and progress survive reload even before sending.
- D-09 L Sender UX: step guide; name and optional message (admin can prefill via the link); drag and drop on the whole site; preview before sending with removal; full-screen preview via a library for images/video plus text and others; send-again is a per-link switch, default on; passcode per link with 1-day verified cache; small convenience caches; bot check only when suspicious; language from device then IP; contact line on success/error/end; muted notice about recorded details; PWA; creator card above the footer on `/send` only.
- D-10 L Data: store IP, device, network, name, message and all identifying info per send; log never auto-deleted but compact; RTDB holds as little as possible; no Telegram; push notification on completion; live preview while creating a link; admin live screen pauses after 30 s without activity.
- D-11 L Design: mobile-app feel, very clean, light and dark, no AI look, no emojis, no AI-style buttons or badges, no Google Fonts.
- D-12 L Right-click/F12 blocked. AI note: cosmetic only; soft deterrent, no DevTools trap (D).
- D-13 L Deploy: Firebase hosting and rules via GitHub Actions; Worker via Cloudflare Workers Builds (easiest, no Cloudflare token in GitHub). RTDB rules are deny-all.
- D-14 L Process: plan first and build after explicit approval; never run git commit; all files in one zip; commit message in one code block, dash per line; progress at 20/40/60/80; replies in Bangla script.
- D-15 L Metadata: bytes are never touched; owner tests on his phones whether the photo picker strips metadata; page shows a small note for photos.
- D-16 L Later: always-on small-data link with rate limits (not now).

### Open decisions (see PLAN.md section 7)
O-01 reload level 3 (OPFS) cap; O-02 font; O-03 digits; O-04 notice wording; O-05 default limits; O-06 integrity method; O-07 Picker grant for default parent; O-08 near-full Drive behaviour.

### Owner working notes
Codes often from a phone (Termux). No iPhone. Free tools only, no card. Expects careful security thinking and honest limits. Wants iterative refinement.

## Entry 2026-12-14 (later) — Start pack re-issued without environment values
- D-17 L Environment values stay out of the repo, even when public by design (Firebase web config, Drive folder ids and size, OAuth client id, Turnstile site key, Picker key, VAPID key). They live in two places only: the owner's private `.env` (git-ignored, template `.env.example`, uploaded to the AI chat each time, used by the AI at build time) and Cloudflare variables (runtime). From v1.1 the Worker hands a page the public values it needs. The only value that stays in code and docs is the Worker URL (the browser calls it, the CSP needs it).
- D-18 L The repo must be publishable. Before going public the owner removes `@ Creator/` from the tree and from all history. Nothing outside `@ Creator/` may read, import or link to anything inside it, and the site, Worker and CI must work without it.
- D-19 D Values that need no storage quota or per-request cost go into Cloudflare variables, not into code.
- Redacted in the first entry above, at the owner's request (the single exception to append-only, because the old commit is deleted and replaced): the Firebase web config values, the Drive default parent folder id, the Drive size.
- Also done: the C2PA metadata chunk was stripped from `resources/brand/creator-photo.png` and `.webp` (R4 says strip all metadata).

## Entry 2026-12-15 — v1.0.0 decisions (all defaults, change by a new entry)
- D-20 D Spike approach: the browser gets a short-lived `drive.file` token from Google Identity Services (popup, no client secret, no refresh token, no redirect URI). The Worker creates the Drive resumable session with the sender's Origin forwarded. The `/spike/*` Worker routes and the `/spike/` page are temporary, dark unless the `SPIKE_KEY` secret exists, and removed in v1.1.
- D-21 D CI takes the Firebase project id from the service-account key itself, so no project id and no `.firebaserc` live in the repo. Hosting and RTDB rules are separate CI jobs; a rules failure must not block Hosting. Tools are pinned: firebase-tools 15.37.0, actions by commit SHA.
- D-22 D Headers: one strict global CSP with no third-party host; pages that need a host get a path rule that overrides the header (last matching rule wins). `/spike/**` is the first such rule.
- D-23 D `wrangler.toml` sets `keep_vars = true`, so Cloudflare dashboard variables survive every deploy; the dashboard is the source of truth for variables (D-17).
- D-24 D Tests run as `node --test` with no directory argument (Node 22 reads `tests/` as a file). Root `package.json` only marks `.js` as ES modules and holds script shortcuts; no dependencies.
- O-02 resolved by default: system font stack, no font file, wordmark is live text. Owner can still ask for a font later.

## Entry 2026-12-16 — v1.1.0 decisions (all defaults, change by a new entry)
- D-25 D Spike results settled (see CONTEXT-v1.0, entry 2026-12-16): direct browser upload, `modifiedTime` from `File.lastModified`, browser reads the resume offset, Layer 2 persistence on Chromium, O-01 OPFS copy stays off, adaptive chunk size in v1.3. GPS stripping and Worker CPU time are still open.
- D-26 D Admin door flow: `POST /door` (the page asks about a long single-segment path) returns a 15-minute ticket and the Google client id; the page moves to the real static page `/hub/`, which looks exactly like the 404 page until a ticket, proof or session exists. Reason: the Google sign-in needs its own CSP rule, and a rule needs a fixed path, while the door path must stay secret.
- D-27 D Sign-in: Google ID token (Sign in with Google button), verified inside the Worker against Google's public keys; the nonce is bound to the door ticket. A stranger is refused at the Google step with the same `denied` for every reason and never reaches the PIN. After a correct PIN: first-admin claim by a conditional write, invite redemption by a transaction.
- D-28 D PIN and door path are keyed hashes: `HMAC-SHA256(PIN_PEPPER, label + value)`, compared in constant time. `tools/make-pin-hash.mjs` imports the Worker's own hash code. The tool refuses PINs that are all one digit, a run in order, or a repeated pattern.
- D-29 D Numbers (all in `worker/src/admin-policy.js`): door ticket 15 min; Google proof 12 h for an admin, 15 min for a claim or invite; session idle 10 min, absolute 12 h; invite 12 characters, 24 h, single use, 5 unused per admin; wrong door guesses 30 per IP per hour; refused sign-ins 10 per IP per hour; PIN lock after 5 wrong: 1 min, 5 min, 15 min, 1 h, 6 h, 24 h, per account and per IP. Timestamps are epoch seconds. Rate-limit and lock keys are keyed hashes, so no IP or account id sits in the database.
- D-30 D The idle lock is enforced by the page and by the Worker (the session token itself expires 10 minutes after the last refresh). Locking keeps the Google proof, so only the PIN is asked again. A claim or invite proof is single-purpose and is replaced by a normal 12-hour proof after success. Admin code is imported only after the PIN. Sessions are revocable per admin (`adm/<sub>/r`) and all at once (change `SESSION_KEY`).
- D-31 D Language order: `?lang=`, saved choice, device language, visitor country (only when the device offers no supported language; `GET /hello` returns the Cloudflare country), then English. Changing the language reloads the page.
- D-32 D Update flow: a new service worker waits; the page shows "A new version is ready" with a Reload button; nothing reloads by itself. The theme follows the system; a manual toggle exists in the hub and panel only (the landing page has no actions). `js/core/theme-boot.js` is the one allowed storage reader besides `store.js` (no flash of the wrong theme).
- D-33 D Admin routes are dark: with any required secret missing they answer as a plain 404 and the Worker logs `admin_dark` once per missing variable name.
- O-05 O Source visibility (owner asked on 2026-12-16): default = the repo stays private (D-03). Security does not rely on secret source; secrets are only in Cloudflare. If the owner wants a public repo later, split `worker/`, `database/` and `@ Creator/` into a private repo (Workers Builds can read it) and keep only `public/` public, or publish a separate showcase repo. See `docs/SECURITY.md` section 9. Not decided.

## Entry 2026-12-16 (later) — v1.1.1 decisions (default, change by a new entry)
- D-34 D The Worker uses only plain Realtime Database REST calls (GET, shallow GET, PUT, PATCH, DELETE). No ETag, no `if-match`, no transactions: they failed on the live database and could not be tested in the sandbox. Anything that must be atomic is built from unique child keys and database timestamps: attempt lists (`sec/<key>/<id>`), reserve-before-verify for PIN attempts, and `first-wins` races for the first-admin claim and invite redemption.
- D-35 D Database failures are logged with HTTP status and a short label (method plus first path segment, never a key). Unexpected errors log their error name. Nothing else about a failure is logged.
- D-36 D Test doubles must be stricter than the real service when the real behaviour is unverified: the fake database refuses calls the Worker should not make.

## Entry 2026-12-17 — v1.1.2 decisions (default, change by a new entry)
- D-37 D The Worker is deployed by hand. Cloudflare Workers Builds is dropped, `deploy.yml` has no Worker step, and every delivery carries `@ Creator/worker/v<version>/worker.js` (one pasteable file). Older version files are never edited or deleted. This replaces the earlier wish for Worker auto-deploy (FEATURES W-02).
- D-38 D The Worker source and everything that needs it (tests, PIN hash tool, door check, bundler) live in `@ Creator/worker/`. Nothing outside `@ Creator/` depends on it, and every delivery proves it by deleting `@ Creator/` in a copy and running the gate and tests. Deleting `@ Creator/` is therefore also the way to take the Worker source out of a public repo (history must be cleaned separately, D-18).
- D-39 D The single file is made by our own bundler (no dependencies), is deterministic, keeps comments, is checked fresh by the gate, and is itself run through the end-to-end Worker tests.
- D-40 D Google OAuth: the admin sign-in needs no Publish (only openid, email, profile). Drive in v1.2 needs Production or a "reconnect Drive" button because Testing refresh tokens last 7 days. Name and logo on the consent screen need brand verification. Not decided: O-06 static About, Privacy and Terms pages for the branding links.
- D-41 D A zip never deletes files, so every version that moves or removes a file adds its old paths to the gate's leftover list.

## Entry 2026-12-19 — v1.2.0 decisions (default, change by a new entry)
- D-42 D Remembered device replaces retyping the secret path: signed device token (30 days sliding, 90 days at most, 10 per admin) plus a child `adm/<sub>/d/<did>`. It yields only a Google-stage proof; the PIN is still asked. `/admin` is served as a real 404 and opens the PIN screen only for a browser holding a valid token; a stranger causes no request. Asked by the owner on 2026-12-18 (secret path "too painful to type each time").
- D-43 D The invite code is checked before Google (`/admin/invite/check`): door ticket needed, consumes nothing, shares the sign-in guess counter. The Google step is a grey button of our own until the code is accepted (Google's button is an iframe and cannot be disabled).
- D-44 D Drive: OAuth code flow in the Worker, scope `drive.file` plus `openid email`, refresh token sealed with AES-GCM and `TOKEN_KEY`, stored per account (`drv/<id>`), one account used. Folder by the Picker (the Worker hands over a short access token), with "use DEFAULT_FOLDER_ID" and "create a new folder" as fallbacks.
- D-45 D Links: 10-character code (31-letter alphabet), custom 6 to 24, reserved words refused, at most 200, open 1 to 365 days (default 7), status a/p/x, passcode as a salted keyed hash, link language travels as `?lang=` in the shared address, `/<code>` keeps the query when it forwards to `/send/<code>`.
- D-46 L The owner dropped the Terms page (2026-12-19). Only `/privacy/` exists and the landing page links only to it, so nothing on the landing page leads to a missing page. O-06 is closed that way.
- D-47 D The QR code has its own small encoder (no dependency), checked against an independent implementation and a real decoder.
- D-48 P Admin accounts mirrored in Firebase Authentication (the owner suggested it on 2026-12-19 "for extra safety"): proposed as v1.2.1, see CONTEXT-v1.2. Not built yet.
- D-49 D `TIMEZONE` is not needed before v1.3 (folder names). The sender screen is a ready screen only until v1.3.

## Entry 2026-12-20 — Decisions from v1.2.1
- D-50 D The admin panel is English only; bn and en stay on the sender pages (admin strings in `admin-en.json`, RULES A7).
- D-51 D One admin page, `/admin/`; `/hub/` is gone. It looks like the 404 page to a stranger (status 200).
- D-52 D The panel has app-like back navigation: layers in the browser history, back on Links shows a hint and a second press leaves, unsaved work asks first. Not applied to the sign-in and PIN screens or sender pages.
- D-53 D A link whose time has ended is Archived (by `e`, regardless of status). Reopen and Extend add time (`extend`), Duplicate makes a new link; stopped or paused links that are still in time stay Active.
- D-54 D "New folder" asks for a name and a place (top of My Drive or a Picker choice) and reuses a same-name folder; the old "SendTurzo at the top every time" is gone.
- D-55 D One logo everywhere: the corner-arrow tile. Mirror is kept only in resources.
- D-56 D The Search Console verification file lives in `public/` (RULES A8).
- D-57 D Worker layout: `worker/worker.js` newest, `worker/history/` every version, `src/`; tests and tools in `@ Creator/tests` and `@ Creator/tools` (RULES A6).
- D-58 D The right-click and F12 deterrent is off for an admin browser (device token or session), on for everyone else; it is a hint, not protection.
- D-59 P Link options to choose from for v1.3.0 (limits: total size, file count, size per file, file types; N senders; one-time link; schedule; instructions and thank-you text; extra fields; subfolder naming; private note; per-link push; receipt). The owner picks later.


## Entry 2026-12-22 — Decisions from v1.3.0 (approved with the kickoff brief's default answers)
- D-60 D `trailingSlash: false` for the whole site and the admin header rule `/admin{,/**}` (RULES A11); the admin page lives at `/admin`.
- D-61 D `style-src 'unsafe-inline'` and `https://www.gstatic.com` on the admin path only, for the Google Picker (RULES A10); the owner approved it.
- D-62 D Link status `r` is Archived by hand: closed for senders (who see "stopped"), listed under Archived, Restore returns it to Active (a link whose time ended gets the time sheet first). `x` Stopped stays.
- D-63 D Link options added: limits (largest file, most files [default 100], most data in one send [default 20 GB]), most sends (advisory counter; the send that fills a link can finish), a note shown on the sender page (300 characters), and an opening time (the open time counts from it). File types (option ge) were not chosen and are not built.
- D-64 D A send gets one Drive folder `<Name>_<date>_<time>` in the owner's time zone (`TIMEZONE`, UTC when unset), `_2`, `_3` when taken; a link with the subfolder switch off sends into its own folder directly.
- D-65 D Drive's resumable session is made by the Worker with the sender's Origin forwarded; bytes go browser to Drive; the Worker confirms each file by asking Drive for its size and a tag (`appProperties.sk = <send>.<file>`). The session address is never stored by the Worker.
- D-66 D The send record `snd/<code>/<send>` holds only what docs/PRIVACY-RULES.md section 3 lists; the Worker cuts every field short.
- D-67 D Upload engine: 2 to 3 files at once, chunk size follows the speed (about 8 seconds of data, 1 to 16 MiB), growing waits, Drive is asked for its offset after any failure, dead sessions restart at most twice, the owner's Pause / Stop / expiry stops running files within a minute, failed files wait for the sender's choice before the send is ended.
- D-68 D A folder chooser for the admin panel that cannot dead-end: Google's Picker with a 10 second load check and a style check, then a sheet with Try again and the list of folders the app can use (`POST /admin/drive/folders`), because `drive.file` allows nothing more.
- D-69 D The passcode proof lasts one day (R-02) and is remembered in the browser per link.
- D-70 D PDF files in the sender's preview show the icon card, not an embedded viewer (the CSP has no frame or object source for blobs). The folder drop works on browsers that give directory entries.
- D-71 D `TURNSTILE_SITE_KEY` is a Cloudflare Text variable (and in the private `.env`); the Worker hands it to the sender page only when it is well formed. Nothing uses it before v1.4.
- D-72 D The sender page follows Layout A (one column, compact list, bar of actions at the bottom; two columns on a PC). The layouts are in `resources/layouts/`.
- D-73 D What a sender chose survives a reload (RULES A17); kept at most 3 days and never longer than the link.
- D-74 D The work planned as three versions is two: v1.3.1 (fixes, sender page, admin polish), v1.3.2 (new admin features and analytics).
- D-75 D Previews: pictures with zoom, video, sound, PDF, text and code, Markdown, CSV, HTML (locked frame), SVG, zip list, docx and xlsx as text (own small reader, no library).
- D-76 D The owner's note sits above the sender page; per link the owner says whether it can be closed; closed means hidden for 3 hours on that device.
- D-77 D Link time: 1 hour, 1, 7, 30 days, an own amount (min, hours, days) or a date from the calendar.
