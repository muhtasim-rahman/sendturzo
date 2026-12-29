# CONTEXT-v1.3 (APPEND-ONLY: add new entries at the end, never edit or delete an earlier one)

## Entry 2026-12-22 — v1.3.0 build delivered (sender upload, fixes from the live test, link options)
Built from the owner's `v1_2_1.zip`, four screenshots, `SendTurzo.pdf` and the "Start v1.3.0" list. Approval: "Ok" after the kickoff brief with its default answers (all five slices in v1.3.0; CSP `'unsafe-inline'` for styles on the admin path only; Archived as status `r`; link options a, b, c, d: limits, most sends, page note, opening time; `trailingSlash:false`).

**Found in the owner's list and fixed**
- `/admin` got a `/` added and nothing else did: Firebase adds `/` only to directory pages (`public/admin/index.html`) when `trailingSlash` is unset, which gave the secret path away. `trailingSlash:false`; header rule `/admin{,/**}` (the old `/admin/**` does not match `/admin`); every `/admin/` in code, tests, smoke and the Drive callback became `/admin` (RULES A11, D-60). Known limit: a stranger can still tell `/admin` (200) from a missing page (404) by status; static hosting cannot vary it.
- Picker drawn at the bottom of the page and behind the New folder sheet: one cause, the admin CSP `style-src 'self'` refused the Picker's own style sheet and inline styles, so its window had no position or layer. RULES A10 / D-61: `'unsafe-inline'` and `https://www.gstatic.com` in `style-src` on the admin rule only; the gate allows it only for that rule (`INLINE_STYLE_PATHS`).
- No fallback, error or back for the Picker: `picker.js` now rejects with `PickerError` (`picker_failed`, `picker_timeout`, `picker_blocked`), checks Google's `LOADED` action within 10 seconds, notices a window that is drawn unstyled, lists what the CSP blocked, removes leftovers, and keeps the panel awake (`st-active`). `admin/folder-chooser.js` shows a way-out sheet (Try again, Choose from SendTurzo folders, close) and the list comes from the new `POST /admin/drive/folders`. Drive, the New folder sheet and the link form all use `chooseFolder`.
- Links list: the hover and the touch tint covered only the left button, with uneven padding. The whole row is now one surface (`.adm-link`), padding equal, actions inside it.
- Live links: Pause, Resume (quick button on wide screens and in the menu), Archive and Restore (status `r`, D-62).
- `TURNSTILE_SITE_KEY` plumbing (D-71): `.env.example`, SETUP-GUIDE, and the Worker adds `turnstileKey` to the public link view only when the variable is a well formed value. The value itself is written nowhere.
- Google Cloud "You need additional access": not code; the signed-in account has no role on `sendturzo`. Steps are in SETUP-GUIDE v1.3.0 section 6.

**Bugs found by reading the code (not on the owner's list)**
- After the Drive consent returned, `takeDriveResult()` ran after `nav.init()` and its `replaceState(null)` wiped the home history entry's state, so the first back press was not recognised. It now runs first.
- A Picker that never reported left the Drive screen busy forever with no way out (fixed with the chooser above).
- The Picker is a cross-origin frame, so browsing in it did not count as activity and the panel could lock after 10 minutes. `st-active` is sent every 30 seconds while it is open (to be confirmed on a real device).
- While building: the send that fills a `maxSends` link would have been turned away by its own `file/start` and `send/status`, because `full` counted as closed. `full` now stops only new sends (test added). Also, a folder chooser failure of one script left a dead `<script>` tag; it is removed.

**What was built**
- Link model (`worker/src/links.js`): status `r`; `oa` opening time (the open time counts from it); `fs`, `fc`, `ts` limits (0 = default none / 100 / 20 GB); `ms` most sends and `sc` advisory counter; `nt` note; states `archived`, `scheduled`, `full`; the public view adds `opensAt`, `note`, `limits` and hides archived as stopped.
- Worker send flow (`worker/src/routes-send.js`, `sends.js`): `link/pass`, `send/start` (name, message, device, subfolder `<Name>_<date>_<time>` in `TIMEZONE`), `file/start` (Drive resumable session, the sender's Origin forwarded, tag `<send>.<file>`), `file/done` (size, tag and parent checked with Drive), `send/end`, `send/status`. Limits are enforced from what the send holds. Records in `snd/<code>/<send>`. See ARCHITECTURE v1.3.0 and SECURITY section 11.
- Browser engine (`public/js/send/`): see ARCHITECTURE. Chunk size follows speed (`adaptiveChunk` in `core/chunks.js`).
- Sender page: welcome, step guide, note, name and message, whole-page drop (folders opened), queue with thumbnails, full-screen preview, progress with speed and time left, Pause, Resume, Stop, per-file Retry, done, closed, stopped and "some failed" screens with the contact line, Send more, unfinished-send resume (IndexedDB, file handles on Chromium), Wake Lock, close warning, creator card (replicating the Linkivo card in Rose), muted notice, PWA install button, photo note on touch screens, language and theme as before. `renderLinkState` (admin preview) draws the same screens.
- Admin: link options group (limits, most sends, note, opening time), Pause / Resume / Archive / Restore, new row design, folder chooser, English strings in `admin-en.json`; Bangla and English sender strings (149 keys each, parity kept).
- New icons (file kinds, upload, globe, envelope, github from Octicons, MIT).
- Tests: 268 pass, the gate is green (`node tools/check.mjs --tests`). Browser screens were exercised with a throwaway jsdom script (not in the repo): the sender flow (compose, refusal of an empty file, name required, preview, send, done, Send more, closed link, passcode) and the admin chooser, menus, rows and options all passed.

**Deviations from FEATURES.md and why**
- R-07 PDF: the CSP has no frame or object source for a blob, so a PDF shows the icon card (D-70).
- R-10: after a reload the files must be chosen or permitted again (the browser cannot read a file without that); then the upload continues from Drive's offset.
- R-16: a hint on touch screens only; the file is sent as chosen. EXIF stripping is not done here.
- File types limit (option e) was not chosen and is not built.

**[verify] (needs the owner's phone and Drive; the sandbox cannot reach Google, Firebase or Cloudflare)**
1. `curl -I /admin` → 200 with no redirect; `/admin/` → 301 to `/admin`.
2. The Picker opens as a popup; if not, the "Blocked:" line names the host to add (A10 amendment).
3. `files.list` under `drive.file` returns the app's folders (`/admin/drive/folders`).
4. A 1 GB upload with Pause, Resume, offline, reload and resume; Drive's `Range` header readable from the browser.
5. Worker CPU of `send/start` and `file/start` on the free plan.
6. Drive refresh token: until the app is "In production" it expires every 7 days (D-40); fix the Cloud IAM first.

**Owner steps**: SETUP-GUIDE "v1.3.0: deploy". Paste the new `worker/worker.js`; set `TIMEZONE`; optionally `TURNSTILE_SITE_KEY`; push; run TESTING "v1.3.0 manual checks".

**Next (v1.4)**: send log and detail, per-IP limits, Turnstile on suspicion, push notifications, kill switch, audit log; the owner's results of the checks above decide any fix first.

## Entry 2026-12-23 — v1.3.1 build delivered (upload fix, sender page Layout A, admin polish)
Built from the owner's `v1_3_0.zip`, his live test (screenshots and console log), the v1.3.1 lists and his answers: Layout A; two versions instead of three; keep as much as possible across a reload (up to 5-10 GB if smooth, 1 to 3 days); docx/xlsx only if light; "the link add/edit error must be fixed in this version".

**Root causes of what failed in v1.3.0 (our mistakes)**
- Every upload blocked: `firebase.json` never allowed `www.googleapis.com` on `/send` (the v1.0.0 spike page had its own rule). RULES A13.
- New / edit link unusable: the admin preview box and the sender's full-screen preview shared the class `snd-preview`, so the box covered the whole form. Now `adm-preview-frame`. This also hid the v1.3.0 limits and note fields.
- `?lang=bn` could not be switched: the address won over the choice on every reload.
- Queue lost on reload before Send, although D-08 asked for it.

**Built**: language change in place; same trailing-slash behaviour for unknown paths; no keyboard blocking; record line removed; readable reason in the Worker's `unhandled` log; `draft-store.js`, `resume.js`, `env.js`; Layout A for passcode, compose, sending, end screens; grouped errors; keep-open note; owner's note with close (`nc`, `noteClose`); previews with zoom and closing by pressing outside; new round WebP photo; time tiles, own amount, calendar; menu beside its button on a PC without the actions that have buttons; one row updates instead of the list (status returns the link); copy tick; new share sheet with "Save image".

**Checked**: 281 tests and the gate. In a headless Chromium with the site's real headers and a fake Worker and Drive: create and edit a link, send 11 files, reload restores them, each preview type, language switch during an upload, over-limit grouping and "Send more", admin menu, copy, share, extend by calendar. The fake cannot prove Google's, Firebase's or Cloudflare's side.

**[verify] on the owner's devices**: a real upload to Drive; large files and the copy on an Android phone and an iPhone; PDF preview on Android; Cloudflare log lines for the earlier `/admin/session` and `/admin/pin` 500s (cause not known from the code); the body of the `/file/start` 409 if it happens again (`closed` or `send_ended`).

**Deviations from the plan**: phones keep a copy rather than a file handle (the handle picker on a phone leaves out camera and gallery choices); Markdown, CSV and code use small own renderers, not libraries.

**Next (v1.3.2)**: see PLAN "v1.3.2 handoff".

## Entry 2026-12-26 — v1.3.2 build delivered (owner: "Start v1.3.2", everything in this version)
**Owner's changes to the plan**: Bin without multi-select (one or all, each confirmed); link editor rebuilt, no preview; tests and tools only in `@ Creator`; phones offer gallery, camera and files; new dev photo.
**Decisions**: D-75 gate/tests/tools in `@ Creator` (A18). D-76 codes 1-128, over 31 chars shared as `/s/<code>` (changes D-45). D-77 link language stored on the link, default en, not in the address. D-78 `md` = per-device limit by random browser id (advisory). D-79 own analytics (A19). D-80 several Drive accounts, folder lists `fol/`, link `da`. D-81 email allow-list `allow/`, `ADMIN_EMAILS` always allowed. D-82 Bin 28 days. D-83 30 s quiet refresh while active; countdown on the server clock.
**Fixed**: reload during a send (full link closed it, desktop handles showed no list, sent files were dropped), menu toggle, "Signed in as" alignment, phone photo note, "23 h 60 min", zoom lines (cause inferred).
**Checked**: 294 tests, gate, headless Chromium with fake Google/Drive (send flow and panel).
**[verify]** on real devices: upload to Drive, second Google account, password-manager prompt, Picker size on a phone, zoom lines on the owner's PC, phone source choices.
**Not in it**: v1.4 items (send log, per-IP limits, Turnstile, push, kill switch, audit log), Firebase Auth mirroring (never approved).

## Entry 2026-12-28 — v1.3.3 build delivered (owner: "v1.4 start na kore sobkichu dia v1.3.3 banaw")
Built from the owner's `v1_3_2.zip`, three lists and four screenshots. v1.4 items are left for a new chat.
**Owner's choices**: Vanilla Calendar Pro (option B); no address-based user limit, count by device; hourly per-device limit default 10, set per link; Drive accounts only for admins (variable to lift); nothing in Drive is ever deleted.
**Decisions**: D-84 admin pages have addresses (`routes.js`, rewrite `/admin/**`); a stranger is sent to `/send/admin`. D-85 one scroll lock for every popup (`scroll-lock.js`). D-86 allow-list switch `cfg/allow.on`; adding never switches it on; Gmail dots and `+tag` ignored. D-87 names and photos (A23). D-88 `DRIVE_ANY_ACCOUNT`. D-89 `mh` hourly limit, `dvh/`, state `device_wait`. D-90 sealed passcode copy and lookup route (A25). D-91 link language `auto`. D-92 Drive page = Folders then Drive accounts; the editor's folder dropdown no longer adds folders. D-93 own SVG chart with a following info box; statistics also return the period before.
**Root causes found**: (1) "listed email cannot make an account": the list is only a filter (an invite is still needed), and a dotted Gmail spelling did not match (fixed). The shared PIN is a third way to fail. (2) "default folder cannot be changed, no reason shown": NOT reproduced with one or two fake accounts; every Drive action now shows progress and the reason or server code. The default folder had no "remove" and no explanation; the menu now says why.
**Checked**: 311 tests, gate (0 fail), headless Chromium at 360 px and 1200 px, light and dark, with fake Google, Drive and Picker: sign-in, addresses and reload, editor, date popup, folder dropdown, Drive page, allow-list, analytics with sample data, sender send, hourly limit after reload, auto language, stranger redirect.
**[verify]** on real devices: Google's folder window stays centred; Google photos and names appear; iOS scroll lock (no iPhone); Drive actions that failed before (send the code shown); Cloudflare CPU time with sealed passcodes and the extra hourly read.
**Owner steps**: SETUP-GUIDE "v1.3.3". Next: v1.4 in a new chat (PLAN "v1.3.3 delivered").

## Entry 2026-12-29 — v1.3.4 build delivered (owner: "start v1.3.4", everything in this version)
**Asked**: the lists in that chat (share and QR, invites, Drive rules, gentler locks, phone fixes, page-switch bug, one-height share sheet). v1.4 moves to a new chat.
**Decisions**: D-94 lock steps 30 s/1/5/15/30 min, one per 3 wrong tries, PIN from 5, others from 10, attempts live 6 h. D-95 invite lifetimes, list by last 4 characters (codes still unreadable), link `#invite=`. D-96 first PIN within 10 min. D-97 any Google account as Drive (replaces D-88). D-98 only active links hold a folder or account; `folx/` marks removed folders, `drvmem/` keeps a disconnected default. D-99 QR level H up to version 15. D-100 sender popups use `page-back.js`. D-101 installed app opens `lastLink`.
**Root causes**: page switch (all sections drew into one box); logo corner (centring class removed before the next screen); tap-through (backdrop removed on pointerdown); scroll (`overscroll-behavior: contain`); hold count (notice reset per add).
**Checked**: 321 tests, gate, headless Chromium with fake Google/Drive (sign-up link, share, 72 QR decodes, sheet drag/back, hold, send, swipe).
**[verify]** real phone: QR scan, Messenger/WhatsApp/mail links, install prompt, sheet drag, iOS. For v1.4: restoring many Bin links at once against Cloudflare's per-request limit.
**Asked, not changed**: whether `default-send` is needed (it is not; awaiting the owner's word). "Note for senders" plan to come.
