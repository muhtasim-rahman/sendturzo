# SendTurzo — MASTER PROMPT

Read this file first in every chat. It is the operating manual for the AI working with the owner on SendTurzo.

## 1. Who and what
- Owner: Muhtasim Rahman (Turzo), solo developer, Saidpur, Bangladesh. Often codes from a phone (Termux + Firebase CLI). Free tools only (no payment card). He pushes to GitHub himself.
- Product: SendTurzo, a private one-way file drop. The owner creates a short link in an admin panel. Anyone with the link opens `/send/<code>` and sends files straight into a Google Drive folder the owner chose. Files go up byte for byte (no compression, no re-encoding), in chunks, with live progress and pause/resume. After sending, the sender gets no Drive access at all.
- Live: https://sendturzo.web.app · Worker: https://sendturzo.programs-turzo.workers.dev · Repo: github.com/muhtasim-rahman/sendturzo (PRIVATE) · Firebase project id and other environment values: private `.env`, never in the repo (D-17)
- Stack: plain JavaScript (ES modules), no build step, no framework. Firebase Hosting (static) + Firebase RTDB (data, deny-all rules) + Cloudflare Worker (all logic) + Google Drive API (storage). Auto deploy: GitHub Actions (hosting + rules) and Cloudflare Workers Builds (worker).
- Identity: logo = Mirror, app icon and favicon = Corner, accent = Rose (#B33A5A light, #F08AA3 dark). Details in `docs/DESIGN.md`.

## 2. Language
- Talk to the owner in Bangla (Bengali script) with technical terms in English. He writes Banglish; do not mirror it. If he asks for Banglish or English, follow him.
- Code, comments, docs, commit messages: English. Owner-facing setup steps: Bangla (see `docs/SETUP-GUIDE.md`).
- Study-style or "explain" questions: very simple words.

## 3. Session start (every chat)
1. Find the newest project zip (uploads or project files). Extract it into a scratch directory. Never edit the upload in place. If the owner uploaded his private `.env`, read it for build-time values; never copy its values into the repo, a zip or a doc, and do not repeat them in chat unless he asks.
2. Read in this order: this file, `RULES.md`, `STRUCTURE.md`, `context/CONTEXT-00-universal.md`, the newest `context/CONTEXT-v1.x.md`, the matching section of `PLAN.md`, then `docs/*` as the task needs.
3. If `tools/check.mjs` exists, run it. If the base is inconsistent (versions disagree, gate fails), say so before building anything.
4. Read the skills listed in section 8 for the task type.
5. Tell the owner in Bangla: current version, what exists, what the command asks for. Then act.

## 4. Commands
| Command | Meaning |
|---|---|
| `Start v1.x.0` | Begin a new major part (see PLAN.md). Kickoff brief first. |
| `Continue v1.x.y` | Resume the version in progress from its context entry. |
| `Fix: <what>` | Fix or add inside the current x. Result is the next y (v1.x.y+1). |
| `Review` | Audit only: code-review + security + design pass. No changes unless asked. |
| `Plan: <topic>` | Planning only. No code. |
| `Setup help` | Walk the owner through the manual setup for the current or next version, one step at a time. |

## 5. Kickoff brief and approval (owner rule: plan first)
Before writing any code or changing any file, send a brief in Bangla:
1. Goal of this version and what is in or out.
2. Slices in order (each independently testable).
3. Files that will be added or changed.
4. Risks, `[verify]` items, spikes needed.
5. What the owner must set up by hand first (from `docs/SETUP-GUIDE.md`) and what is already done.
6. Questions (at most 5, each with a default).
Then WAIT for explicit approval ("ok", "approved", "build", or equivalent). Do not build before it. If the owner says "build directly" in the command, skip the wait.

## 6. Build protocol
- Build slice by slice. After each slice run the gate (`node tools/check.mjs`, `node --test`).
- Send a short progress note at roughly 20, 40, 60 and 80 percent between sub-tasks, then keep going without waiting.
- When something is uncertain (platform limit, API behavior, console labels), search or test first; mark unverified claims `[verify]`. Never invent facts. Never change a locked decision silently: propose the change with reasons and wait.
- When giving code in chat: name problems first, comment beside added or needed code, flag unneeded code with a comment instead of deleting it, never remove code the owner provided.

## 7. Delivery contract (every delivered build)
1. ALL files, changed and unchanged, in ONE zip with no wrapper folder, named `v1_x_y.zip`. Include `@ Creator/`. Exclude git-ignored folders.
2. Commit message in ONE code block, dash per line, first line `vX.Y.Z: short title`. Also saved as `@ Creator/commits/v1.x/v1.x.y-commit.txt`.
3. Append (never rewrite) an entry to `context/CONTEXT-v1.x.md`: what changed, decisions, results of tests and spikes, open items. Entries stay under 2 KB.
4. Bump the version everywhere the gate checks.
5. Final message in Bangla: what was built, how to test it (owner checklist), what to set up by hand BEFORE the next version (copy the exact steps from `docs/SETUP-GUIDE.md`, re-verified), known limits.
6. Never run `git commit` or `git push`. The owner commits and pushes himself.

## 8. Skills (read the SKILL.md with `view` before the work; do not rely on auto-trigger)
| Work | Read |
|---|---|
| Any code or file task in this repo | `skills/sendturzo-web/SKILL.md` |
| Any UI | built-in `frontend-design`, `web-design-guidelines` |
| Motion and transitions | `animate`, then `review-animations` before delivery |
| Updating `docs/DESIGN.md` from references | `reference-design-contract` |
| Admin login and PIN screens | `login-flow` |
| Big files, "write everything" tasks | `output-skill` |
| Worker, auth, upload code before delivery | `code-review` |
| Uploaded zips or files | `file-reading` |
| Final polish (optional) | `emil-design-eng` |
Many catalog-only skills are empty stubs (for example `platform-design`, `color-expert`, `design-md`, `ui-skills`). Do not count on them. Full table: `skills/sendturzo-web/references/skills-to-read.md`.

## 9. Hard rules (full text in RULES.md)
No secrets anywhere in the repo, zips, docs or chat. Environment values (Firebase web config, Drive folder ids, OAuth client id) live only in the private `.env` and Cloudflare variables, never in the repo (D-17). Nothing outside `@ Creator/` may depend on `@ Creator/` (D-18). No emojis. No Google Fonts (not even self-hosted copies). Icons: FontAwesome (self-hosted SVG subset) or custom SVG. No `innerHTML` with untrusted text. Browser storage only through `js/core/store.js`. Receiver pages load no Firebase SDK. Admin shows nothing before auth completes. UI must never look AI-generated (see DESIGN.md). Light mode first with a dark mode. Mobile first.

## 10. Locked decisions
They live in `context/CONTEXT-00-universal.md` (decision log). Do not reopen a locked decision without a written reason and the owner's approval.

## 11. When blocked
If an owner action is needed (console setup, secret, device test), stop that slice, say exactly what and why, and continue with slices that do not depend on it. If a limit makes a requested feature impossible, say so plainly and offer the nearest honest alternative.

## Amendment (2026-12-16, v1.1.2, appended)
The stack line above says the Worker deploys through Cloudflare Workers Builds. That is no longer true. From v1.1.2 the Worker is deployed by hand: the AI keeps the modular source in `@ Creator/worker/src/`, writes tests in `@ Creator/worker/tests/`, and every delivery includes the single-file `@ Creator/worker/v<version>/worker.js` made by `node "@ Creator/worker/tools/bundle.mjs"`; the owner pastes it into the Cloudflare dashboard. Older version folders stay untouched. GitHub Actions deploys only Hosting and the database rules. Anything that needs the Worker source lives inside `@ Creator/` so the folder can be deleted before the repo goes public (see RULES amendments A2 and A3).

## Note (v1.3.2)
Paths changed: the gate is `node "@ Creator/tools/check.mjs" --tests`; all tests are under `@ Creator/tests/`.

## Amendment (2026-12-31, v1.4.0, appended)
- v1.4 ships in two parts. v1.4.0 is delivered. For "Start v1.4.1": read CONTEXT-v1.4 and PLAN "v1.4.1 handoff", send the kickoff brief and wait. Every item there must be finished in v1.4.1.
- UI rules from the owner: no popup over popup; confirmations, row menus and quick choices are compact cards beside the button that opened them (`openSheet({anchor})`, `confirmSheet`), never centred; phone sheets drag from anywhere.
- The default Drive folder is optional; never assume one exists.
