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
