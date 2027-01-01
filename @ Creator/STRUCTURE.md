# STRUCTURE

```
SendTurzo/
├── @ Creator/                 AI workspace. TRACKED in the private repo. Ships in every zip. Can be deleted before the repo goes public.
│   ├── MASTER-PROMPT.md       Operating manual for the AI (read first, every chat)
│   ├── PLAN.md                Roadmap v1.0 to v1.5, acceptance criteria, spikes, open decisions
│   ├── RULES.md               Hard rules (code, security, privacy, UI, delivery) + dated amendments at the end
│   ├── STRUCTURE.md           This file
│   ├── context/               APPEND-ONLY memory of the project
│   │   ├── CONTEXT-00-universal.md   Identity, IDs, decision log, owner preferences
│   │   └── CONTEXT-v1.0.md ...       One file per major version (created when that version starts)
│   ├── docs/                  FEATURES, ARCHITECTURE, SECURITY, PRIVACY-RULES, DESIGN, TESTING, SETUP-GUIDE
│   ├── commits/v1.x/          One commit-message file per delivered build
│   ├── worker/                The Cloudflare Worker (v1.2.1 layout). Deployed BY HAND: the owner pastes ONE file into the dashboard.
│   │   ├── worker.js          The LATEST single-file Worker (generated from src/; the file to paste; the gate checks it equals a fresh bundle).
│   │   ├── history/           worker-v1.1.1.js, worker-v1.1.2.js, worker-v1.2.0.js, worker-v1.2.1.js ... one stored copy per version; the current one equals worker.js; older ones are never edited.
│   │   └── src/               Modular source (the working copy). Tests and tools import from here.
│   ├── tests/                 The Worker's tests and test doubles (fake Google, fake database). Also run against worker/worker.js and every history file.
│   ├── tools/                 bundle.mjs (src to worker.js and its history copy), make-pin-hash.mjs, check-door.mjs
│   ├── resources/             Identity sheet (HTML), brand SVGs, creator photo, badge references
│   ├── skills/sendturzo-web/  Project skill (SKILL.md + references/)
│   └── history/               Snapshots of rules per version (optional, owner keeps)
├── @ Versions/  @ TEST/  .temp_files/    GIT-IGNORED owner scratch. The AI never reads or edits them.
├── .github/workflows/         deploy.yml (gate, Hosting, RTDB rules, smoke test of the site). It does not touch the Worker.
├── public/                    Firebase Hosting root. ONLY this folder is deployed to the site.
│   ├── index.html             Landing (logo, name, a short description, one privacy link, no actions)
│   ├── 404.html               Router for short links and the hidden admin door (see ARCHITECTURE)
│   ├── send/                  Receiver page (the ready screen in v1.2.0, sending files in v1.3)
│   ├── privacy/               Privacy policy (static, English; linked from the landing page)
│   ├── admin/                 The one admin page (/admin/, v1.2.1): looks like the 404 page until a door ticket, proof, device token or session exists. Never linked. google<id>.html next to it is the Search Console verification file
│   ├── css/  js/  assets/  icons/  i18n/   (no fonts/ yet: system font stack)
│   │     js/core/ shared modules (store, log, api, lang, theme, ui, icons, idle, shell, ...), js/pages/ entry pages, js/hub/ sign-in and PIN screens, js/admin/ the panel (loaded only after the PIN; core/nav.js and core/scrollbar.js are shared)
│   ├── sw.js  manifest.webmanifest  app.json
├── database/rules.json        RTDB rules (deny-all). Deployed by CI.
├── .github/                   deploy workflow and ci-auth.sh
├── firebase.json  package.json  .env.example  .gitignore  README.md      (.env: git-ignored, never committed; no .firebaserc, CI reads the project id from its key)
```

## Placement rules
- What is deployed by CI lives OUTSIDE `@ Creator/` (public/, database/). The gate, the tests and the tools live INSIDE it (v1.3.2, RULES A18), as does the Worker with everything that needs its source.
- Environment values live in the owner's private `.env` (git-ignored) and in Cloudflare variables, never in the tree. `.env.example` lists the keys with dummy values.
- Nothing outside `@ Creator/` may depend on `@ Creator/`; it can be removed before the repo goes public. The site still deploys without it; the gate and tests then do not run (A18).
- Secrets live nowhere in this tree. They live in Cloudflare secrets, GitHub secrets, and the owner's private folder outside the project.
- Every code file starts with a header comment (purpose, version added, notes). Size limits are in RULES.md. Generated single-file Workers (`worker/v*/worker.js`) are exempt from the size limits and are checked for syntax and for being fresh.
- `@ Creator/history/` and `@ Creator/commits/` are never deployed.

## Version consistency (checked by tools/check.mjs)
`public/app.json` version = `sw.js` VERSION = `@ Creator/worker/src/version.js` = the file `@ Creator/worker/v<version>/worker.js` (equal to a fresh bundle) = commit file name = latest CONTEXT entry. Without `@ Creator/` the gate checks only `app.json` against `sw.js`.

## v1.2.1 note (2026-12-20)
The Worker's tests and tools moved from `@ Creator/worker/` to `@ Creator/tests/` and `@ Creator/tools/` (they sit beside, not inside, the Worker folder); `worker/worker.js` is always the newest file and every version is also stored in `worker/history/`. `wrangler.toml` was removed (the Worker is pasted into the dashboard). Admin strings are `public/i18n/admin-en.json` (English only).

## v1.3.0 note (2026-12-22)
New in `public/js/send/`: `uploader.js`, `drive-put.js`, `speed.js`, `files.js`, `collect.js`, `thumbs.js`, `preview.js`, `compose.js`, `sending.js`, `view-state.js`, `creator.js`, `keepawake.js`, `resume-store.js`. New in `public/js/admin/`: `folder-chooser.js`, `link-options.js`. New asset: `public/assets/creator-photo.png`. New in `@ Creator/worker/src/`: `sends.js`, `routes-send.js`. New tests: `links-v130.test.mjs`, `sends.test.mjs`, `send-flow.test.mjs` (in `@ Creator/tests/`), `uploader.test.mjs`, `send-core.test.mjs` (in `tests/` at the project root). `public/admin/index.html` is served at `/admin` (RULES A11). Nothing needs deleting by hand: the owner clears the project root before extracting, so every zip is the whole project.

## v1.3.1 note (2026-12-23)
New: `public/js/send/` `draft-store.js` (replaces `resume-store.js`), `resume.js`, `env.js`, `notice.js`, `problems.js`, `preview-kind.js`, `render-text.js`, `render-doc.js`, `zip-read.js`, `zoom.js`; `public/js/admin/datepicker.js`; `public/vendor/` (pinned pdf.js and flatpickr, RULES A14); `public/assets/creator-photo.webp` (replaces the PNG); `tests/sender.test.mjs`; `@ Creator/resources/layouts/`.

## v1.3.2 note (2026-12-26)
Moved: `tools/check.mjs`, `tools/gate/`, `tools/smoke.mjs`, `tools/pack.sh` → `@ Creator/tools/`; `tests/` → `@ Creator/tests/site/`; `tools/ci-auth.sh` → `.github/ci-auth.sh`. Removed: `public/js/pages/send-ready.js` (the preview). New modules are listed in ARCHITECTURE "v1.3.2 additions".

## v1.3.3 note (2026-12-28)
Removed: `public/vendor/flatpickr/`. Added: `public/vendor/vanilla-calendar/`. New modules are listed in ARCHITECTURE "v1.3.3 additions".

## v1.4.0 note (2026-12-31)
Added: `public/js/core/{anchor,stepper,install-boot}.js`, `public/js/admin/media-field.js`, `public/js/send/media-popup.js`, `@ Creator/worker/src/media.js`, `@ Creator/tests/v140.test.mjs`, `@ Creator/tests/site/v140.test.mjs`, `@ Creator/context/CONTEXT-v1.4.md`, `@ Creator/commits/v1.4/`.

## v1.4.1 new files
| File | What it is |
|---|---|
| `public/css/home.css`, `creator.css`, `admin-control.css` | home page; developer card (moved out of `send.css`); v1.4.1 panel styles |
| `public/js/pages/home-code.js`, `home-admin.js` | reading a typed link or ID; the admin shortcut |
| `public/js/core/human.js`, `version.js` | Turnstile on demand; the shown version |
| `public/js/admin/sends.js`, `live-panel.js`, `stepup.js`, `audit.js`, `notify.js` | send log; kill switch and live sends; PIN popup; admin log; notifications |
| `@ Creator/worker/src/guard.js`, `kill.js`, `send-log.js`, `audit.js`, `push.js`, `sweep.js`, `routes-admin-log.js`, `routes-admin-system.js` | v1.4.1 Worker parts |
| `@ Creator/tools/make-vapid.mjs` | optional own Web Push keys |
| `@ Creator/tests/v141.test.mjs`, `tests/site/v141.test.mjs` | v1.4.1 tests |
