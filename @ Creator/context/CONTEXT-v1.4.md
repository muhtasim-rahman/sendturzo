# CONTEXT-v1.4 (APPEND-ONLY: add new entries at the end, never edit or delete an earlier one)

## Entry 2026-12-31 — v1.4.0 build delivered (owner: "Start v1.4.0"; 65% of v1.4 here, 35% handed to v1.4.1)
Built from the owner's `v1_3_4.zip`, five screenshots and the start list. Approval: after the kickoff brief, "v1.4.0 te 65% kaj, baki 35% handoff, baki plan jeta valo hoy" (brief defaults taken). Added during the build: whole-sheet drag on phones; then (two Linkivo admin screenshots) compact confirmation cards, a redrawn install button and banner, the attachment button lower.

**Owner's decisions**: the default folder may be absent (0 or 1); no popup over popup; confirmations are never centred, they sit beside the action button.

**Decisions**: D-102 v1.4 in two parts (v1.4.0 the owner's list, v1.4.1 control and hardening). D-103 default folder optional; `default-send` no longer made or used; a link on the default sends straight into it; removing the default pins its followers to that folder. D-104 media link `lnk/<code>/mm`, kind decided by the Worker; "Hide for now" until reload, the close button 3 hours per address; on a passcode link only after the passcode (`/link/media`). D-105 any https image/video host on `/send` only (RULES A26). D-106 `drive.metadata.readonly` still not asked: a folder path shows as far as `drive.file` can read ("…" for the rest). D-107 confirmations, row menus and quick choices are compact cards beside the tapped button (`core/anchor.js`); a full popup over another hides the lower one. D-108 the install button shows wherever the app is not installed (without a browser prompt it opens written steps); no header button on a success page that has the banner.

**Root causes found**: dropdown: `overflow:hidden` on `html` and `body` made `body` a scroll box, so sticky bars jumped (reproduced in headless Chromium). Install button never seen: `beforeinstallprompt` was listened for only after all modules had loaded (most likely cause; needs a real device). Reopen kept the old folder: the editor showed a folder that was no longer on the list. Also found: "Restore" on a link archived by hand whose time had ended said "Reopened" and left it archived (reproduced on the fake backend). Invite box: the accent focus ring around the green border.

**Checked**: 337 tests, gate, headless Chromium with the site's headers and a fake Worker, Google and Drive: media popup, snooze and passcode; install button, prompt, steps and installed state; success page; admin list, editor, number stepping, dropdown position; Drive page and new folder; invite and QR popups; compact cards at phone and desktop sizes; touch swipes on sheets (emulated).

**[verify] on the owner's devices**: the browser's install prompt and whether an installed app is recognised from a tab (`getInstalledRelatedApps`); real ImgBB, Drive (shared and not shared), YouTube and Vimeo links; sheet drag on the real phone; full folder path for folders under other folders; iOS (no iPhone).

**Not in it (v1.4.1, PLAN "v1.4.1 handoff")**: send log, kill switch, live refresh, push notifications, audit log, Turnstile on suspicion, guess guards, abuse tests, full security review.
