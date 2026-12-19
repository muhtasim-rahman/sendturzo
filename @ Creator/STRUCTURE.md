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
│   ├── worker/                The Cloudflare Worker (v1.2.0). Deployed BY HAND: the owner pastes one file per version into the dashboard.
│   │   ├── src/               Modular source (the working copy). Tests and tools import from here.
│   │   ├── v1.1.1/worker.js   Stored single-file Worker, one folder per version, never edited or deleted. Paste-ready, comments kept.
│   │   ├── v1.1.2/worker.js   Stored, never edited.
│   │   ├── v1.2.0/worker.js   The current version (the gate checks it equals a fresh bundle of src/).
│   │   ├── tests/             The Worker's tests and test doubles (fake Google, fake database). Also run against the bundle.
│   │   ├── tools/             bundle.mjs (src to one file), make-pin-hash.mjs, check-door.mjs
│   │   └── wrangler.toml      Only for a command-line deploy, if the dashboard editor is ever unavailable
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
│   ├── hub/                   Admin hub page (/hub/): looks like the 404 page until a door ticket, proof or session exists. Reached from the secret door path, never linked
│   ├── css/  js/  assets/  icons/  i18n/   (no fonts/ yet: system font stack)
│   │     js/core/ shared modules (store, log, api, lang, theme, ui, icons, idle, shell, ...), js/pages/ entry pages, js/hub/ sign-in and PIN screens, js/admin/ the panel (loaded only after the PIN)
│   ├── sw.js  manifest.webmanifest  app.json
├── database/rules.json        RTDB rules (deny-all). Deployed by CI.
├── tools/                     check.mjs (gate) + gate/rules.mjs, smoke.mjs, ci-auth.sh, pack.sh (dependency-free)
├── tests/                     node:test files for the site, the gate and the smoke tool; run by CI and by tools/check.mjs
├── firebase.json  package.json  .env.example  .gitignore  README.md      (.env: git-ignored, never committed; no .firebaserc, CI reads the project id from its key)
```

## Placement rules
- Anything CI must see lives OUTSIDE `@ Creator/` (public/, database/, tools/, tests/). The Worker is not deployed by CI, so it lives INSIDE `@ Creator/worker/` together with everything that needs its source.
- Environment values live in the owner's private `.env` (git-ignored) and in Cloudflare variables, never in the tree. `.env.example` lists the keys with dummy values.
- Nothing outside `@ Creator/` may depend on `@ Creator/`; it can be removed before the repo goes public. The gate and the remaining tests pass without it (checked on every delivery).
- Secrets live nowhere in this tree. They live in Cloudflare secrets, GitHub secrets, and the owner's private folder outside the project.
- Every code file starts with a header comment (purpose, version added, notes). Size limits are in RULES.md. Generated single-file Workers (`worker/v*/worker.js`) are exempt from the size limits and are checked for syntax and for being fresh.
- `@ Creator/history/` and `@ Creator/commits/` are never deployed.

## Version consistency (checked by tools/check.mjs)
`public/app.json` version = `sw.js` VERSION = `@ Creator/worker/src/version.js` = the file `@ Creator/worker/v<version>/worker.js` (equal to a fresh bundle) = commit file name = latest CONTEXT entry. Without `@ Creator/` the gate checks only `app.json` against `sw.js`.
