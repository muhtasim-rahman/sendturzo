# RULES

Hard rules. A gate failure or a rule break blocks delivery.

## R1 Tech
- Plain JavaScript ES modules, no framework, no bundler, no runtime dependencies in the site or the Worker.
- CDN libraries only when lazy-loaded and unavoidable: exact pinned version at least 14 days old, host on the CSP allow-list. Allowed script hosts: `accounts.google.com` (Google sign-in), `challenges.cloudflare.com` (Turnstile), `www.gstatic.com` (FCM, Picker via `apis.google.com`). Anything else needs approval.
- Tools in `tools/` use only Node built-ins.

## R2 Files and code
- One purpose per file. Soft limit 500 lines, hard limit 800. Split before the hard limit.
- Every file starts with a header comment: purpose, version added, notes.
- Strings for people live in `public/i18n/en.json` and `bn.json`. No hardcoded UI text. Keys must match in both files (tested).
- Logging only through `js/core/log.js` and `worker/src/log.js`. Never log tokens, PINs, IPs of receivers, or file names in production.
- Naming: files kebab-case, functions camelCase, constants UPPER_SNAKE, CSS classes kebab-case with a short prefix per area (`snd-`, `adm-`, `ui-`).

## R3 Security
- Receivers get zero database access. RTDB rules are deny-all. All data goes through the Worker.
- The Worker is the only place that holds secrets. Secrets are Cloudflare secrets, never code, never repo, never chat.
- Never return a Drive folder id, refresh token, service account data, admin identity or internal error text to a receiver.
- Every Worker endpoint: validate input shape and size, check method, check Origin against the allow-list, apply rate limits, return generic errors.
- Constant-time comparison for PIN, tokens and hashes. Hash PIN with a pepper. Lockout escalates on wrong attempts.
- Admin session token lives in memory plus `sessionStorage` through `store.js`, expires, and is revocable.
- No `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write` or `eval` with any non-constant string. User text uses `textContent`. File names from receivers are always untrusted.
- Browser storage only through `js/core/store.js` (small prefs in localStorage, queues and sessions in IndexedDB).
- Strict CSP, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `noindex` on every page. Details: `docs/SECURITY.md`.

## R4 Privacy
- The repo is private but write it as if it were public. Nothing secret is ever committed. See `docs/PRIVACY-RULES.md`.
- No environment-specific values (IDs, keys, folder ids, sizes) in the repo, docs or zips, even when public by design (D-17). Template: `.env.example`. Nothing outside `@ Creator/` may depend on `@ Creator/` (D-18).
- What is stored about a sender is listed in `docs/PRIVACY-RULES.md` and nothing more. A muted notice on `/send` tells senders their connection and device details are recorded.
- Strip EXIF and other metadata from every image added to the repo.
- No analytics, trackers, third-party fonts or third-party images. The Firebase `measurementId` is not used.

## R5 UI and design
- Follow `docs/DESIGN.md`. Mobile first (360 px), then tablet and desktop. Light mode first, dark mode responsive and complete.
- It must not look AI-generated: no blue-purple gradients, no glass cards stacked in rows, no badges and pills for decoration, no emojis, no generic hero sections, no filler icons.
- Icons: FontAwesome Free (self-hosted SVG subset) first. If no exact icon exists, draw a custom SVG in the same stroke style. Favicon and logo are custom SVG.
- Every async view has a skeleton and an error state. Every screen has an error boundary. Empty states are written, not blank.
- Motion is purposeful, short, interruptible, and respects `prefers-reduced-motion`.
- Touch targets at least 44 px. Respect safe-area insets. Haptics (`navigator.vibrate`) only for confirmations, never required.
- The sender flow (`/send`) stays as simple as possible, however rich the admin panel gets.

## R6 Performance
- `/send` first load: HTML + CSS + JS at most 80 KB gzip (lazy modules excluded). No layout shift. Interactive in under 2 s on a mid Android phone over 4G.
- Admin code and heavy viewers load lazily, admin code only after auth.
- Worker requests are precious (100k per day on the free plan). Budget in `docs/ARCHITECTURE.md`. No polling faster than documented.

## R7 Accessibility
- Keyboard reachable, visible focus, labelled inputs, ARIA only where needed, contrast at least 4.5:1 for text (3:1 for large text and UI fills), live regions for upload progress.

## R8 Data (RTDB)
- Store the least possible. Compact keys. No duplicates. Schema lives in `docs/ARCHITECTURE.md`; change it there first.
- Rules stay deny-all unless a version plan explicitly says otherwise.

## R9 Testing and gate
- `node tools/check.mjs` must pass: syntax, JSON validity, no emojis, no forbidden APIs (R3), no secrets patterns, file size limits, i18n key parity, version consistency.
- `node --test` must pass (no directory argument; it finds `tests/*.test.mjs`). Add tests with every slice that has logic.
- Manual device checks are listed in `docs/TESTING.md` and reported in the delivery message.

## R10 Versioning
- v1.0.0 is the setup base. v1.1 to v1.5 are the five major parts. `v1.x.0` starts a part; `v1.x.y` (y at least 1) is a fix or addition inside that part.
- One version per chat. The version string appears in `public/app.json`, `public/sw.js`, `worker/src/version.js`, the commit file name and the context entry. The gate checks they agree.

## R11 Delivery and context
- All files in one zip. Commit message in one code block, dash per line. Never run git commit.
- Context files are APPEND-ONLY: add a dated entry, never edit or delete earlier text. If a decision changes, append a new entry that supersedes the old id.
- Keep context small: entries under 2 KB, per-version files, `CONTEXT-00-universal.md` only for stable facts and decisions.

## R12 Working style
- Plan first, build after approval. Iterate in small steps. Be honest about limits. Prefer the simplest design that is secure.
- Free tools only. Fewest platforms. If something needs a paid plan, say so and offer a free path.

## Amendments (append-only; each one adds to or changes the rule above it, dated)
- **A1 (2026-12-16, v1.1.0)** to R3 browser storage: one listed exception, `public/js/core/theme-boot.js` reads the saved theme key before first paint so there is no flash. It is on the gate's allow-list.
- **A2 (2026-12-16, v1.1.2)** to R3, R10 and the paths in this file: the Worker no longer lives in `worker/`. Its source is `@ Creator/worker/src/` (so `worker/src/log.js` is now `@ Creator/worker/src/log.js`, `worker/src/version.js` is `@ Creator/worker/src/version.js`). The Worker is deployed by hand: each version has a single file `@ Creator/worker/v<version>/worker.js` that the owner pastes into the Cloudflare dashboard. Old version files are never edited or deleted. The gate checks that the file of the current version equals a fresh bundle of the source (`node "@ Creator/worker/tools/bundle.mjs"` makes it). Cloudflare Workers Builds and any GitHub step that waits for the Worker are not used.
- **A3 (2026-12-16, v1.1.2)** to D-18 (nothing outside `@ Creator/` may depend on it): everything that needs the Worker source (its tests, the PIN hash tool, the door check, the bundler) lives in `@ Creator/worker/`, so deleting `@ Creator/` leaves a repo whose gate and tests still pass. A test of this is part of every delivery (copy the project, delete `@ Creator/`, run `node tools/check.mjs --tests`).
- **A4 (2026-12-19, v1.2.0)** to R1 and R3 (third-party hosts): the hub path `/hub/**` may also name `https://apis.google.com` (scripts and connections) and the frame hosts `https://docs.google.com` and `https://content.googleapis.com`, only for the Google Picker. The gate lists them as `PICKER_FRAME_ORIGINS`. No other path gets them, and the global CSP stays free of third-party hosts.
- **A5 (2026-12-19, v1.2.0)** to R3 (browser storage): the remembered-device token is the one new thing kept in localStorage, under the key `dev` of `prefs` in `store.js`. It proves nothing alone (the PIN is still asked) and is forgotten on "Use another account" and "Sign out of all devices".
- **A6 (2026-12-20, v1.2.1)** to R9, R10 and the paths in A2 and A3: the Worker folder is `@ Creator/worker/` with `worker.js` (always the newest single file, generated by `node "@ Creator/tools/bundle.mjs"`), `history/worker-vX.Y.Z.js` (one stored copy per version, older ones never edited; the current one equals `worker.js`) and `src/`. The Worker's tests and tools live in `@ Creator/tests/` and `@ Creator/tools/`. `wrangler.toml` is gone. Every Worker change ends with the bundle command; the gate checks `worker.js` and the history copy of the current version against a fresh bundle.
- **A7 (2026-12-20, v1.2.1)** to R2 (i18n parity): the admin panel (sign-in, PIN, panel) is English only. Its strings are `public/i18n/admin-en.json` (top-level `hub` and `admin`), loaded only on `/admin/`. `en.json` and `bn.json` keep the sender, landing, 404 and shared strings and must match each other; the gate also checks that every literal `admin.` or `hub.` key used in code exists in `admin-en.json`.
- **A8 (2026-12-20, v1.2.1)** to D-17 and R2: Google's site-verification file `public/google<16 hex>.html` is a public value that must sit in `public/` to work. It is the one file allowed there without a header comment and page meta tags; the gate requires its content to be exactly `google-site-verification: <file name>`.
- **A9 (2026-12-20, v1.2.1)** to R3 (DOM safety): never pass a value that can be null, undefined or false to the native `append()`, `prepend()`, `replaceChildren()`, `before()` or `after()`: the browser writes the text "null". Use `fill()` and `add()` from `core/ui.js`, which skip such values. The gate refuses the pattern outside `core/ui.js`.
- **A10 (2026-12-22, v1.3.0)** to R3 (strict CSP): the admin path rule (now `/admin{,/**}` in `firebase.json`) may add `'unsafe-inline'` to `style-src`, and `https://www.gstatic.com` as a style host, because Google's Picker writes its own style sheet and inline styles and without them its window is drawn as plain text far down the page. Scripts stay strict: `'unsafe-inline'` and `'unsafe-eval'` remain forbidden everywhere, and inline STYLES stay forbidden on every other path. The gate allows it only for the rule listed in `INLINE_STYLE_PATHS` (`tools/gate/rules.mjs`). The hosts the Picker really needs are `[verify]` on a real browser; `admin/picker.js` reports what the CSP blocked.
- **A11 (2026-12-22, v1.3.0)** to R3 and the routing in ARCHITECTURE section 2: `firebase.json` sets `"trailingSlash": false`. With it unset, Firebase adds `/` only to directory pages (`public/admin/index.html`), so only `/admin` was redirected and the redirect gave the secret away. The admin page is now served at `/admin` with no redirect (`/admin/` goes to `/admin`), and the header rule uses `/admin{,/**}` because `/admin/**` alone does not match `/admin`. `/send/` and `/privacy/` also lose the slash. Every `/admin/` address in code and docs became `/admin`.
- **A12 (2026-12-22, v1.3.0)** to R3 (browser storage): IndexedDB is allowed, only inside `public/js/core/store.js` (`createIdb`). It holds one thing: a sender's unfinished send (the send token, the name and message typed, each unfinished file's name, size, time, Worker key and Drive upload address, and on Chromium the file handles), removed when the send ends or after 3 days (`send/resume-store.js`). It never leaves the device. `localStorage` also holds `pw`: the passcode proof a sender was given for a link, valid one day.
- **A13 (2026-12-23, v1.3.1)** to R3 (strict CSP): the `/send{,/**}` rule in `firebase.json` adds `https://www.googleapis.com` to `connect-src` only, because a sender's browser puts file chunks straight into Google Drive. Without it every upload of v1.3.0 was blocked. The gate allows it through `CONNECT_ONLY_HOSTS` (`tools/gate/rules.mjs`); no other directive and no other path gets it.
- **A14 (2026-12-23, v1.3.1)** to R1 (no runtime dependencies): two libraries are vendored under `public/vendor/`, loaded only when used, from our own host: pdf.js (`pdfjs-dist@4.10.38`, the owner asked for a PDF preview) and flatpickr (`4.6.13`, the owner asked for a date picker library). `public/vendor/manifest.json` pins each file by SHA-256 and the gate fails on any difference; the other code checks skip that folder. A new version is a deliberate change of the manifest.
- **A15 (2026-12-23, v1.3.1)** replaces the F12 part of D-12: no keyboard shortcut is blocked. Only the context menu (right-click, long press) is stopped, outside text fields, and not on a signed-in admin's browser.
- **A16 (2026-12-23, v1.3.1)** to R4 / D-09: the muted "what is recorded" line is not shown on the sender page (owner's decision; he will bring it back in another form). What is recorded has not changed, so the privacy page keeps describing it.
- **A17 (2026-12-23, v1.3.1)** replaces A12's description of IndexedDB: it holds what a sender chose, so a reload loses nothing: name, message, the file list, file handles (desktop Chromium) or a copy of the files (at most 5 GB in total and half of the free space), the send token and upload addresses. Gone after a successful send, or after 3 days or when the link closes (removed at the next visit), `send/draft-store.js`.

- **A18 (2026-12-26, v1.3.2)** to D-18, A3, A6 and R9 (the owner's wish): the gate, every test, the smoke tool and `pack.sh` live in `@ Creator/` (`tools/`, `tests/`, site tests in `tests/site/`); the root `tools/` and `tests/` folders are gone and `ci-auth.sh` is in `.github/`. The deploy workflow runs the gate, tests and smoke test only when `@ Creator/` exists: without it the site still deploys, unchecked. Commands: `node "@ Creator/tools/check.mjs" --tests`.
- **A19 (2026-12-26, v1.3.2)** to R4 (the owner asked for analytics): SendTurzo counts visits, sends, files and bytes itself (`an/`), with keyed fingerprints instead of ids or addresses, kept 400 days, described on the privacy page. Still no third-party analytics, advertising or sender cookies.
- **A20 (2026-12-26, v1.3.2)** to R3 (browser storage): `prefs.did` holds a random browser id (per-device limit, counting); the saved send record in IndexedDB also holds finished file names and the last result until the link closes. PasswordCredential may be used to offer saving a link passcode.
- **A21 (2026-12-26, v1.3.2)** replaces A16: the "what is saved" line is back as a quiet button under the creator card that opens a short sheet.
- **A22 (2026-12-26, v1.3.2)** to R4: the admin allow-list stores a keyed fingerprint and a masked address, never a full address (the optional `ADMIN_EMAILS` variable is the owner's own).
- **A23 (2026-12-28, v1.3.3)** to R4 and R1 (the owner asked for names and photos): the admin path may load Google account photos, images only, from `https://lh3.googleusercontent.com`, with no referrer. The admin record keeps the Google name and photo address (`adm/.p`), a Drive account keeps its name and photo address (`drv/.nm`, `.ph`). The sender's page is unchanged.
- **A24 (2026-12-28, v1.3.3)** to A14 (vendored libraries): the date popup uses `vanilla-calendar-pro` 3.4.3 (MIT, `public/vendor/vanilla-calendar/`, pinned by hash). `flatpickr` is removed.
- **A25 (2026-12-28, v1.3.3)** to R3 (the owner wants to see link passcodes): besides the hash that checks it, a link passcode is kept sealed with `TOKEN_KEY` (`lnk/.pe`). Only an admin session can ask for it (`/admin/links/passcode`). PINs, invite codes and tokens are still never readable.

  - **A26 (2026-12-31, v1.4.0)** to R4 (the owner asked for a photo or video on a link): the sender's path (`/send{,/**}`) may load pictures and video from any `https:` host the link's owner pasted, and frames only from `www.youtube-nocookie.com`, `drive.google.com` and `player.vimeo.com` (gate: `MEDIA_PATH`). Scripts, styles, fonts and connections are unchanged, and the admin path loads none of it. The privacy page says that the host sees the sender's IP.
