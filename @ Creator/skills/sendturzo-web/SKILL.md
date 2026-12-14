---
name: sendturzo-web
description: Project rules and workflow for the SendTurzo repo (private one-way file drop on Firebase Hosting, Cloudflare Worker and Google Drive). Use for any task that creates, edits, reviews or delivers files in this project.
---

# sendturzo-web

Use this skill for every task in the SendTurzo project.

## Do first
1. Read `@ Creator/MASTER-PROMPT.md`, `RULES.md`, `STRUCTURE.md`, `context/CONTEXT-00-universal.md` and the newest `context/CONTEXT-v1.x.md`.
2. Follow the kickoff brief and approval rule. Never build before the owner approves.
3. Read the skills for the task from `references/skills-to-read.md`.

## Always
- Bangla replies (Bengali script) with English technical terms. Code, docs and commits in English.
- Secrets never appear anywhere. Receivers never touch the database. Admin shows nothing before auth.
- One zip with all files, commit message in one code block, context appended, version bumped in every checked place.
- No `git commit`. No emojis. No Google Fonts. No AI-looking UI.
- Environment values come only from the owner's private `.env` or Cloudflare variables; never write them into files.

## Where things are
Decisions: `context/CONTEXT-00-universal.md`. Plan: `PLAN.md`. Data and API: `docs/ARCHITECTURE.md`. Security and privacy: `docs/SECURITY.md`, `docs/PRIVACY-RULES.md`. Look and feel: `docs/DESIGN.md`. Owner setup steps: `docs/SETUP-GUIDE.md`.
