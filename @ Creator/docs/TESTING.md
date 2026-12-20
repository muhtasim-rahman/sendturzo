# TESTING

## 1. Automated (no dependencies)
`node tools/check.mjs` (gate) and `node --test` (no directory argument: Node 22 reads a directory as a file; it finds `tests/*.test.mjs` itself). Cover pure logic: chunk math (multiples of 256 KB, last chunk), code generation and validation, language resolver, i18n key parity, HMAC token sign and verify, PIN lockout state machine, rate limiter, subfolder name sanitiser, Content-Range builder, queue state machine, link status rules. The Worker is written as pure functions plus thin handlers so it can be tested with plain fakes.

## 2. Manual device matrix
Owner devices: his Android phones, plus a desktop browser. No iPhone available: iOS behaviour stays untested and is marked `[verify]` in the context file. Check each version on: Android Chrome (installed PWA and tab), desktop Chrome, and one more browser if available. Light and dark. Bangla and English. Slow network (throttle) and offline mid-upload.

## 3. Spikes (v1.0.0), see PLAN section 5. Results are in ARCHITECTURE section 10 and `context/CONTEXT-v1.0.md`.

## 3b. What the automated tests cover now (v1.1.0)
Worker (tests live in `@ Creator/tests/`; the same end-to-end suites are also run against the single-file `worker.js`, the file the owner pastes, by `bundle.test.mjs`): signed tokens, both keyed hashes, the lockout state machine, Google ID-token verification (every way a token can be wrong, key rotation, caching), the database client (token cache, retry, path safety, patch with null, errors that name the failed call), durable limits and the first-wins race (including parallel bursts), the whole admin door end to end with a fake Google and a fake database (dark mode, door guesses, refusals, first claim and the claim race, PIN lockout and escalation, invites, session refresh and expiry, revoke, removal, origin and body rules, no secret in any response). Site: storage wrapper, language resolver, idle clock, PIN reducer, deterrent, API wrapper, relative time, string and icon consistency, the 404 and hub pages looking the same, tool and Worker hashes agreeing. Gate: third-party path rule, API base. Several security checks were also verified by breaking them on purpose and confirming a test fails.
The screens themselves (DOM) have no automated test in the repo (no dependencies allowed). In v1.1.0 they were exercised once with a throwaway jsdom script against the real Worker code; the manual checklist below covers the real browser.

The fake database REFUSES conditional headers and unknown query parameters on purpose, so a change that starts using calls the live database might reject fails in the tests (this is the lesson of v1.1.0, see CONTEXT-v1.1).

Every delivery also checks that the project still works with `@ Creator/` deleted: copy the project, delete `@ Creator/`, run `node tools/check.mjs --tests` (it skips the checks that need `@ Creator/` and passes).

## 3c. What the automated tests cover now (v1.2.0)
Worker: remembered devices (every way a token can die: forged, tampered, expired, sliding and absolute expiry, removed device, signed out everywhere, admin removed, the sign-out stamp alone, the limit of 10, rate limit, origin), the invite pre-check (consumes nothing, needs the ticket, expired equals wrong, shares the guess counter), token crypto (round trip, fresh IV, context binding, tampering), the Drive routes against a fake Google (not configured, consent address, callback with a forged or expired state, sealed token never in the database, status and quota, reconnect, folder verification, Picker token, new folder, disconnect, another account), and the link rules and routes (limits, custom and reserved codes, regenerate, passcode hash, folder per link, states, the public view). Site: `/admin` classification, invite input formatting and caret, device store, resume outcomes, API bodies, the QR encoder (bit for bit equal to an independent implementation, which a real decoder also read back). Several of the new checks were verified by breaking them on purpose.
Outside the repo (the repo may have no dependencies): the screens were run once in jsdom against the real Worker code: invite sheet, first login with "remember", `/admin` with a remembered device, with no device and with a dead one (no request for a stranger), the panel (Drive view, create and edit a link with passcode and prefill, share sheet with QR, copy, devices), and the sender page for ready, paused and invalid links.

## 4. Abuse checklist (v1.4 must pass)
Wrong PIN 10 times; wrong Google account; guessed link codes in a loop; expired, paused and stopped links; oversize and over-count sends; declared size lies; replayed session URL after completion; parallel sends from one IP; very long or odd file names; messages with HTML and script; stop while uploading; kill switch; admin idle lock; invite reuse and expiry; first-admin claim only once.

## 5. Owner checklist format
Every delivery message ends with a short checklist of what the owner should try on his phone, in Bangla, in the order to try it.

## 6. v1.1.0 manual checks (real phone, real Google)
Door and claim (do these first, right after the deploy and before anyone else could): open the secret path; sign in with Google; enter the PIN; see "You are the first admin". Wrong path: a plain 404. `/admin/` opened directly: looks like the 404 page. A second Google account without an invite: "This account cannot sign in here." Five wrong PINs: the keypad locks with a countdown. Leave the panel untouched for 10 minutes: it locks and shows only the PIN. Reload within 10 minutes: the panel returns without the PIN. Make an invite, sign in with a second account and the code, then try the same code again: refused. Sign out of all devices: the other tab is locked out. Light and dark, Bangla and English, install as PWA, update prompt after a new deploy.

## 7. v1.2.0 manual checks (real phone, real Google)
1. Sign in through the secret path, tick "Remember this device", unlock. Close the tab, open `sendturzo.web.app/admin`: only the PIN keypad appears. In a private window (nothing remembered) `/admin` looks like any 404.
2. Panel, Account: your device is listed as "This device"; forget it; `/admin` is a plain 404 again.
3. Invite: make a code, open the sheet in another browser, type it with spaces, lower case and a paste: it formats and, once checked, enables the Google step; a wrong code keeps it locked.
4. Drive tab: Connect, accept Google's consent (drive.file), land back on the panel with "connected", the quota bar shows; Choose folder (Picker) and pick `projects/SendTurzo`; if the Picker does not open, tell the AI what the browser console says (CSP) and use "Create a new folder".
5. Links: create one, scan its QR with another phone, open it: the ready screen; pause it: "This link is paused"; edit its address: the old one stops.
6. Google Auth Platform, Branding: add the privacy link, click "I have fixed the issues" (after the 24-hour wait for ownership).


## v1.2.1 manual checks (a real browser; the sandbox cannot do these)
- `/admin/` as a stranger (private window): looks exactly like the 404 page, no "null" anywhere. Open the secret door path once: it ends on `/admin/` with the Google step.
- After the PIN: right-click and F12 work. Forget this device (Account) or sign out everywhere, reload `/admin/`: right-click is blocked again. A private window with a remembered device token also allows it.
- Back button on a phone (Chrome Android) and a desktop: open a link form, open a menu sheet on top, press back twice (sheet, then form); Drive then back returns to Links; back on Links shows the hint and a second press leaves. Type in the form and press back: the discard sheet appears. Reload with the form dirty: the browser asks.
- Links: pick each open-time chip, a custom 90 minutes and 3 hours; make a 5 minute link, wait, see it move to Archived; Reopen it, Extend an open one, Duplicate one (new address, no passcode).
- New folder (Drive): a name with Bangla letters, at the top of My Drive and inside a folder picked in the Picker; the same name twice reuses the folder. In a link form, "New folder" sets that link's own folder only.
- Scrollbar (desktop mouse only): hover the right edge, drag the thumb, click above and below the thumb, press and hold; the page width never changes between a short and a long section. On a phone the native bar stays.
- Look at the panel in light and dark on a phone width (about 360px) and a wide window: bottom bar versus side column, link rows, chips, sheets.
- Search Console shows the property as verified; after about 24 hours the Google Cloud branding re-check is requested.
