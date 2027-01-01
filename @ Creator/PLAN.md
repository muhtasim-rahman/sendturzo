# PLAN

## 1. Purpose
A private one-way drop. The owner makes a short link; a sender opens it and sends files into the owner's Google Drive folder, untouched, with live progress and pause/resume. The sender never gets Drive access.

## 2. Users
- Owner/admins: 2 to 3 Google accounts on a whitelist. Rich admin panel.
- Senders: anyone with a link. No account. Mobile first. The simplest possible flow.

## 3. Scope
In scope: links (short code, expiry, pause/stop/delete, passcode, limits, prefill, subfolder per send, send-again switch), uploads (chunked, resumable, byte-exact), sender log, push alerts, PWA, bn/en, light/dark.
Not now (later): an always-on link for small data with rate limits, per-admin PIN, multiple Drive accounts in use (the design allows it from v1.2), Telegram or email alerts (owner said no).

## 4. Roadmap

### v1.0.0 Setup (no features)
Slices: (1) repo tools: `check.mjs`, `pack.sh`; (2) CI `deploy.yml` (hosting + rules) with smoke test; (3) hello page, `404.html` router stub, headers/CSP skeleton, manifest skeleton; (4) Worker skeleton (`/health`, CORS, version) + `wrangler.toml` + Workers Builds; (5) spikes S-1 to S-5 (below); (6) final brand assets from `resources/` (logo, icon, PWA PNGs, font decision); (7) docs sync + context.
Done when: a push deploys hosting and rules, the Worker deploys itself, gate is green, `/health` smoke passes, spike results are written in CONTEXT-v1.0 with a decision for each.

### v1.1 Foundation (delivered as v1.1.0)
Design tokens and base CSS (light/dark), shell and router for the entry pages, i18n core and language resolver, `store.js`, `log.js`, error boundary, skeletons, icon set, service worker and update flow, right-click/F12 deterrent (soft). Worker: router, CORS, rate limiter, response helpers, HMAC tokens, Google ID-token verification, RTDB REST client with cached service-account token. Admin door: hidden path gate, Google sign-in, whitelist, PIN, session, 10-minute idle lock, invite code, first-admin claim. Rules deny-all.
Done when: first admin can claim; non-whitelisted accounts are refused with no side effects; PIN lockout works; `/admin` is a plain 404; idle lock hides everything.

### v1.2 Drive and links (admin)
Drive connect (OAuth code flow in the Worker, encrypted refresh token in RTDB), Picker folder selection, default parent `projects/SendTurzo`, link create/edit/list (10-char code, custom code, regenerate, expiry, status active/paused/stopped, delete), per-link options (subfolder per send, send-again switch default on, name/message prefill, lock, required, passcode, language), QR, copy/share, live preview of `/send` inside the link form, Drive quota meter.
Done when: a link made in the admin panel opens on `/send/<code>` as a ready screen.
**Delivered as v1.2.0 (2026-12-19)** together with a first slice the owner asked for: remembered devices and `/admin`, and the invite code sheet (slice 0, see CONTEXT-v1.2). Also in it: `/privacy/` and a description on the landing page for Google's branding check (the Terms page was dropped by the owner). Not in it: sending files (v1.3), limits (v1.4), several Drive accounts (stored per account already, one is used).

### v1.3 Sender upload (`/send`) (delivered as v1.3.0, 2026-12-22; see CONTEXT-v1.3)
All states (loading, invalid, expired, paused, stopped, full, passcode), name/message, drag and drop on the whole page, queue with thumbnails, full-screen preview (image, video, audio, text, PDF, others as icon), remove items, step guide, upload engine (chunks, 2 to 3 files at a time, pause/resume/stop/retry, resume after reload, wake lock, speed and ETA, integrity check), subfolder per send, done/error screens with the contact line, muted record notice, creator card above the footer, PWA install, send again. Worker send endpoints and send log.
Done when: a 1 GB video from the owner's phone uploads with pause, resume and a reload in the middle; the file appears in `<default>/<Name>_<date>_<time>/` byte-identical.

### v1.4 Control and hardening
Limits enforced (file size, count, total, extensions), per-IP limits, Turnstile on suspicion, kill switch (pause all links), admin send log and detail with the Drive folder link, live screen (auto-refresh pauses after 30 s without activity and resumes on movement), push notifications (send completed, failed admin sign-ins), audit log, abuse tests, full security review.
Done when: the abuse checklist in `docs/TESTING.md` passes and the review finds nothing High.

### v1.5 Polish and final
Accessibility pass, performance budget, PWA offline shell, docs finalised, README, final QA on real devices, the owner's change list.

## 5. Spikes (v1.0.0). Each ends with PASS/FAIL and a decision in the context file
- S-1 Browser to Drive direct chunk upload using a session the Worker created with the sender's Origin forwarded. Check CORS, status 308 handling, Content-Range, 8 MB chunks.
- S-2 Does `modifiedTime` (and `createdTime`) from `File.lastModified` survive in the create metadata?
- S-3 Resume: after a reload can the browser learn the offset? If the `Range` header is unreadable through CORS, use the Worker as a status proxy (server to server).
- S-4 Phone behavior: File System Access handles, OPFS copy, IndexedDB blobs, Wake Lock, PWA install, push, and whether the photo picker strips EXIF (test with a known-EXIF image, Files app vs gallery picker).
- S-5 Worker CPU: sign the service-account JWT and read RTDB over REST within the 10 ms CPU limit, with the access token cached.

**Results (owner's Android phone, 2026-12-15):** S-1 PASS, S-2 PASS, S-3 PASS, S-5 PASS in function; S-4 gave facts for every feature (all supported) with GPS stripping and the CPU reading still open. Details and decisions: `context/CONTEXT-v1.0.md`, summary in `docs/ARCHITECTURE.md` section 10. v1.0.0 was not delivered as a separate final zip: the owner chose to go straight on to v1.1.0, which removed the spike harness.

## 6. Risks
| Risk | Mitigation |
|---|---|
| Drive resumable CORS differs from docs | Spike S-1 first; fallback is a Worker-side proxy for small files only |
| Reload cannot keep file handles on iOS/Firefox | Layered plan: session state always, handles on Chromium, optional OPFS copy with a size cap (OPEN O-01) |
| Worker free quota (100k/day) | Budget in ARCHITECTURE, caching, no fast polling |
| Drive back to 15 GB later | Quota meter, per-link total cap, warn at 80 percent |
| Abuse of a public link | Limits, passcode, Turnstile, kill switch, short expiry |
| Photo picker alters photos before we see them | Note on the page, spike S-4, owner tests on his phones (no iPhone) |

## 7. Open decisions (default applies if the owner does not answer)
- O-01 Reload persistence level 3 (copy into OPFS): default off until S-4 results.
- O-02 Font: system stack, optionally one self-hosted non-Google font for the wordmark. Default system.
- O-03 Bangla digits in bn UI: default Latin digits for sizes and percentages.
- O-04 Final wording of the muted record notice (draft in DESIGN.md).
- O-05 Default limits per link: file size, count, total. Default unlimited per file, 100 files, 20 GB total. Drive size: see the private `.env`.
- O-06 Integrity check: size plus Drive checksum if available, otherwise size only.
- O-07 Picker grant for `projects/SendTurzo` during Drive connect (default parent).
- O-08 What to do when Drive is almost full: warn and block new sends above 95 percent.

## v1.3.2 handoff (new features; agreed 2026-12-23, plan and approve before building)
1. Drive folders: a list in the Drive tab with one default, label, folder ID, "Open in Drive", the path as far as `drive.file` can read it, quick choice in the link form.
2. Several Drive accounts: add from the panel, storage and folders per account, each link remembers its account (uploads and checks use it); an account in use cannot be removed.
3. Admin email allow-list: only listed addresses can be or become admin; the current admin is added with the first entry; nobody can remove themself; optional `ADMIN_EMAILS` variable as the way back in.
4. Invite sheet shows the secret address (middle masked) with copy: needs a new Cloudflare secret `ADMIN_PATH`, checked against `ADMIN_PATH_HASH`, returned only to a signed-in admin (changes D-28).
5. Bin: deleted links kept 28 days; restore; delete for good one, several or all.
6. Analytics page: visits, unique visitors, sends, senders, files, size, by day; one link, several or all. Needs a RULES amendment (R4 "no analytics") and a privacy page line; visits count only from that release.
7. Later: the "what is recorded" line in another form (RULES A16).

## v1.3.2 delivered (2026-12-26)
All of the handoff above (items 1-7) plus the owner's UI and fix list. Next: v1.4 (A-13 send log with details, A-14 live screen, A-15 push, A-16 kill switch, A-17 audit log, per-IP limits, Turnstile, abuse tests, security review).

## v1.3.3 delivered (2026-12-28); v1.4 starts in a new chat
The owner skipped the v1.4 items for this version. Done early from v1.4: the hourly per-device limit (no address-based user limit).
Still for v1.4: send log and detail, live screen, push, kill switch, audit log, Turnstile on suspicion, abuse tests, security review.

**Also for v1.4, asked by the owner: something friendlier than Google's folder window.** Checked 2026-12-28:
- Our own folder browser is possible in looks, but listing all of a Drive's folders needs a restricted scope such as `drive.metadata.readonly` (names of every file become readable to SendTurzo). For personal use under 100 users Google does not require verification, with an "unverified app" warning at consent.
- [verify with a spike] whether `drive.file` plus `drive.metadata.readonly` may save into a folder the app never opened. If not, only the full `drive` scope would do, which is not recommended.
- Without a new permission: the Google window is needed only once per folder; everything else is already in our own list and dropdown.

## v1.3.4 delivered (2026-12-29)
Built from the owner's lists (see CONTEXT-v1.3). The v1.4 items are unchanged and start in a new chat. Carry into v1.4: the `default-send` question and the "Note for senders" idea.

## v1.4.0 delivered (2026-12-31); v1.4.1 completes v1.4 in a new chat
v1.4.0: the owner's whole start list plus the two mid-build lists (CONTEXT-v1.4). About 65% of v1.4.

### v1.4.1 handoff (the remaining 35%; nothing here may be dropped)
1. **Send log**: admin list and detail of `snd/<code>/<send>` (time, name, message, files and bytes, done or partial or unfinished, device, place, Drive folder link); per link and all links; filter; paging. Nothing in Drive is ever deleted.
2. **Kill switch**: one switch pauses every link; the panel says so clearly; switching it off returns each link to its own state.
3. **Live panel**: refresh about every 30 s while visible, pause when hidden; show sends in progress.
4. **Push**: send finished, send failed, failed admin sign-ins; on/off per device. Proposed: standard Web Push (VAPID) from the Worker instead of FCM (no Firebase SDK, no new role). Ask in the brief.
5. **Audit log**: admin actions, kept 180 days, shown under Account.
6. **Turnstile on suspicion**: wrong passcodes, code guessing, unusual rate. Gate and CSP rules for `challenges.cloudflare.com` on `/send`.
7. **Guess guards**: by address only against guessing; the owner chose no per-address limit on sending.
8. **Abuse tests and a full security review**, then SECURITY, TESTING and SETUP-GUIDE updates.
9. Carry: v1.4.0 [verify] items and the owner's test feedback; restoring many Bin links at once against Cloudflare's per-request limit.

## v1.4.1 delivered (2027-01-01): v1.4 is complete
All of the handoff list and the owner's v1.4.1 list. Open: his one bug still to be told, and the [verify] items in CONTEXT-v1.4. Next is v1.5 Polish and final: accessibility pass, performance budget, PWA offline shell, docs and README, final QA on real devices, the owner's change list.
