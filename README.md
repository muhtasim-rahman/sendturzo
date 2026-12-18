# SendTurzo

A private, one-way file drop. The owner makes a short link in an admin panel; anyone with the link
opens `/send/<code>` and sends files straight into a Google Drive folder the owner chose.
Files go up byte for byte (no compression, no re-encoding), in chunks, with live progress and pause/resume.

- Site: https://sendturzo.web.app
- Worker: https://sendturzo.programs-turzo.workers.dev
- Stack: plain JavaScript, Firebase Hosting + RTDB, Cloudflare Worker, Google Drive API

## Start a new chat
1. Upload the latest project zip and your private `.env` (git-ignored) to a new chat in the Claude Project.
2. Send one message, for example: `Start v1.0.0`
3. The AI reads `@ Creator/MASTER-PROMPT.md` first and follows it.

Commands: `Start v1.x.0` · `Continue v1.x.y` · `Fix: <what>` · `Review` · `Plan: <topic>` · `Setup help`

## Folders
See `@ Creator/STRUCTURE.md`. Short version: `public/` is the website, `database/` holds the RTDB rules, `tools/` and `tests/` hold the gate scripts and
the site tests, and `@ Creator/` is the AI workspace. The Cloudflare Worker lives inside it (`@ Creator/worker/`), one pasteable file per version.
