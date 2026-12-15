# STRUCTURE

```
SendTurzo/
├── @ Creator/                 AI workspace. TRACKED in the private repo. Ships in every zip.
│   ├── MASTER-PROMPT.md       Operating manual for the AI (read first, every chat)
│   ├── PLAN.md                Roadmap v1.0 to v1.5, acceptance criteria, spikes, open decisions
│   ├── RULES.md               Hard rules (code, security, privacy, UI, delivery)
│   ├── STRUCTURE.md           This file
│   ├── context/               APPEND-ONLY memory of the project
│   │   ├── CONTEXT-00-universal.md   Identity, IDs, decision log, owner preferences
│   │   └── CONTEXT-v1.0.md ...       One file per major version (created when that version starts)
│   ├── docs/                  FEATURES, ARCHITECTURE, SECURITY, PRIVACY-RULES, DESIGN, TESTING, SETUP-GUIDE
│   ├── commits/v1.x/          One commit-message file per delivered build
│   ├── resources/             Identity sheet (HTML), brand SVGs, creator photo, badge references
│   ├── skills/sendturzo-web/  Project skill (SKILL.md + references/)
│   └── history/               Snapshots of worker and rules per version (optional, owner keeps)
├── @ Versions/  @ TEST/  .temp_files/    GIT-IGNORED owner scratch. The AI never reads or edits them.
├── .github/workflows/         deploy.yml (gate, Hosting, RTDB rules, smoke tests). Worker deploys via Cloudflare Workers Builds.
├── public/                    Firebase Hosting root. ONLY this folder is deployed to the site.
│   ├── index.html             Landing (simple, no actions)
│   ├── 404.html               Router for short links and the hidden admin door (see ARCHITECTURE)
│   ├── send/                  Receiver page
│   ├── <hidden admin page>    Served under a long random path, never linked
│   ├── css/  js/ (core/)  assets/  icons/  i18n/   (no fonts/ yet: system font stack)
│   ├── spike/                 TEMPORARY v1.0.0 spike page, removed in v1.1
│   ├── sw.js  manifest.webmanifest  app.json
├── worker/                    Cloudflare Worker (wrangler.toml, src/ modules). Deployed by Workers Builds.
├── database/rules.json        RTDB rules (deny-all). Deployed by CI.
├── tools/                     check.mjs (gate) + gate/rules.mjs, smoke.mjs, ci-auth.sh, pack.sh, make-pin-hash.mjs (v1.1) ... (dependency-free)
├── tests/                     node:test files, run by CI and by tools/check.mjs
├── firebase.json  package.json  .env.example  .gitignore  README.md      (.env: git-ignored, never committed; no .firebaserc, CI reads the project id from its key)
```

## Placement rules
- Anything CI or Cloudflare must see lives OUTSIDE `@ Creator/` (public/, worker/, database/, tools/, tests/).
- Environment values live in the owner's private `.env` (git-ignored) and in Cloudflare variables, never in the tree. `.env.example` lists the keys with dummy values.
- Nothing outside `@ Creator/` may depend on `@ Creator/`; it can be removed before the repo goes public.
- Secrets live nowhere in this tree. They live in Cloudflare secrets, GitHub secrets, and the owner's private folder outside the project.
- Every code file starts with a header comment (purpose, version added, notes). Size limits are in RULES.md.
- `@ Creator/history/` and `@ Creator/commits/` are never deployed.

## Version consistency (checked by tools/check.mjs)
`public/app.json` version = `sw.js` VERSION = `worker/src/version.js` = commit file name = latest CONTEXT entry.
