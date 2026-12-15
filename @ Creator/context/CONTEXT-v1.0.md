# CONTEXT-v1.0 (APPEND-ONLY)

## Entry 2026-12-14 — Planning chat summary (no code yet)
- Studied the owner's Linkivo project (structure, master prompt, rules, gate, delivery flow) and his portfolio deploy workflow; adapted them for SendTurzo.
- Verified from docs: Drive resumable sessions last about a week and chunks are multiples of 256 KB; OAuth "Testing" refresh tokens expire in 7 days; `drive.file` is non-sensitive and works with the Picker; Workers Free limits (100k requests per day, 10 ms CPU); Workers Builds exists with a free tier.
- Reference identity sheet produced and the owner chose: logo Mirror, icon Corner, accent Rose.
- Delivered: this start pack (docs only, no code).
- Next: `Start v1.0.0` in a new chat. Owner setup before it: see `docs/SETUP-GUIDE.md` "v1.0.0 শুরুর আগে".
- Unverified items to settle by spikes: see PLAN section 5 and ARCHITECTURE section 10.

## Entry 2026-12-15 — v1.0.0 build delivered (spike results pending)
Built on the sanitized v0.0.0 base (see CONTEXT-00, entry "Start pack re-issued"). Owner's updated `.gitignore` used as given.
- **Slice 1 tools:** `tools/check.mjs` + `tools/gate/rules.mjs` (syntax, JSON, emoji, forbidden APIs, secret patterns, private `.env` values, header comment, size, inline HTML, i18n parity, versions, firebase.json headers and CSP, deny-all rules), `tools/pack.sh`, `tools/smoke.mjs`, `tools/ci-auth.sh`. Root `package.json` (ES module marker only).
- **Slice 2 CI:** `.github/workflows/deploy.yml` (gate and tests, Hosting + smoke, rules job, Worker health job), `firebase.json`, `database/rules.json` (deny-all). Secret needed: GitHub `FIREBASE_SERVICE_ACCOUNT`.
- **Slice 3 site:** landing, 404 router stub (short codes go to `/send/<code>`, door candidates classified but ignored until v1.1), `/send/` placeholder, `app.json`, `sw.js` stub, manifest, base and entry CSS, i18n en and bn, core helpers (`lang`, `route`, `chunks`, `format`).
- **Slice 4 Worker:** `/health`, origin allow-list CORS (fails closed), generic errors, structured log with a fixed field list, constant-time compare, `wrangler.toml` with `keep_vars = true`. Variables stay in the dashboard.
- **Slice 5 spikes (harness only):** page `/spike/` (S-1 upload and CORS, S-2 modifiedTime, S-3 resume after reload, S-4 phone tests and EXIF, S-5 RTDB via service-account JWT) and Worker routes behind `SPIKE_KEY`. The report block redacts tokens and session URLs.
- **Slice 6 brand:** PWA PNGs (192, 512, maskable 512, apple-touch 180), theme-aware favicon and logo, no metadata chunks.
- **Slice 7 docs:** SETUP-GUIDE (first-commit checklist, spike steps), SECURITY headers, ARCHITECTURE section 10, STRUCTURE, TESTING, RULES, DESIGN, brand README.
- **Verified in the sandbox:** gate passes with the owner's real `.env` values matched against the whole tree (no leak); 59 tests pass; `firebase.json` validates against the schema inside firebase-tools 15.37.0 (with a negative control); `wrangler deploy --dry-run` (4.173.1) accepts `wrangler.toml` and bundles 15 KiB; the Worker ran in the real local Workers runtime (workerd): health, CORS allow and deny, preflight, dark spike routes, config, validation, and RSA JWT signing reached the network step. Largest file 311 lines.
- **NOT verified (sandbox cannot reach Google, Firebase or Cloudflare):** any real deploy; the CI service-account roles; that the later header rule wins on live Hosting (smoke test asserts it); Google Identity Services under the `/spike/` CSP; every spike result; iOS.
- **Findings:** (1) `creator-photo.png` and `.webp` carried a C2PA chunk; stripped. (2) Reports disagree on whether `firebase deploy --only database` works with a service account (one source says 401, another succeeded), so rules deploy is its own CI job with a documented manual fallback. (3) Without `keep_vars = true` every `wrangler deploy` would delete the dashboard variables `PUBLIC_SITE` and `DB_URL`. (4) `node --test tests/` fails on Node 22; use `node --test`. (5) Owner generated the Worker key from Firebase's default Admin SDK page; works, but broader than the planned `sendturzo-worker` role (advised to switch before v1.1).
- **Defaults assumed (owner did not answer the four kickoff questions):** spike approach D-20; two-step delivery (this build, then spike results in this chat, then the final zip); O-02 system font; setup status taken from the owner's messages (Worker variables set).
- **Spike results:** pending. Record each as PASS or FAIL with a decision in a new entry.
- **Cleanup for v1.1:** delete `public/spike/`, `public/css/spike.css`, `worker/src/spike.js`, `worker/src/spike-rtdb.js` (promote `signJwt` and the token cache into the real RTDB client), `tests/spike*.test.mjs`, the `/spike/**` header rule in `firebase.json`, the spike entries in the gate storage allow-list and in `tools/smoke.mjs`, the `SPIKE_KEY` secret, and the English-only exception for UI text.
