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

## v1.3.0: what the automated tests cover now
In `@ Creator/tests/`: `links-v130.test.mjs` (archive, opening time, limits, note, Turnstile key), `sends.test.mjs` (the pure rules), `send-flow.test.mjs` (every sender route against the fake Drive: folders, limits, passcode, closed links, Pause reaching a running send, integrity, what is stored and what is not), in `tests/` at the project root: `uploader.test.mjs` (the engine: chunks, retry and resync, dead session, pause, owner's stop, integrity, three at once, removing, stopping, resuming after a reload), `send-core.test.mjs` (speed, adaptive chunk, Drive answers, XHR transport, file kinds, matching a file again), and the gate and smoke tests for `trailingSlash`, `/admin{,/**}` and the style-only CSP exception. The browser screens are drawn by code the sandbox cannot run in a real browser; they were exercised with a throwaway jsdom script (not part of the repo, it would need a dependency).

## v1.3.0 manual checks (a real phone and a real desktop browser)
1. `/admin` (type it without a slash): the address stays `/admin`, no redirect, same as `/anything` except the page. `/admin/` goes to `/admin`.
2. Drive screen, Choose folder: Google's window opens as a popup over the page, not at the bottom. Close it with its X: nothing is stuck. Block `apis.google.com` (or go offline) and try again: after at most 10 seconds the way-out sheet opens with Try again and Choose from SendTurzo folders. Note the "Blocked:" line if there is one.
3. New folder sheet: Choose a place opens the Picker above the sheet.
4. Link list: hover tints the whole row; the copy, QR and menu buttons sit inside the row. On a wide screen a Pause / Resume button shows. Menu: Pause, Resume, Archive; Archived tab: Restore (or Reopen for a link whose time ended).
5. Link form: limits, note, opening time. A link that opens later shows "Opens ..." to the sender and the open time counts from then.
6. Sender, phone: choose a few photos and one big video (about 1 GB). Preview a photo, a video, a text file. Send. Watch speed and time left. Pause, Resume. Turn the connection off for 20 seconds and on again. Reload in the middle, Continue, choose the same files if asked.
7. Sender, desktop Chromium: drop a folder; reload during a send, Continue asks one permission and carries on.
8. From the admin, Pause the link while a send runs: within a minute the sender sees "The owner paused this link" and what was sent stays in Drive.
9. Check Drive: one folder `<Name>_<date>_<time>` per send, files complete; open one photo and check its details if you need them kept (R-16 is only a hint on phones).
10. Limits: a link with a 1 MB file limit refuses a 2 MB file with the reason; a link with 1 send is full for the second person and still works for the first.
11. Passcode link: wrong passcode, right passcode, reload (no new passcode asked for a day), change the passcode in the admin and Send (asks again).
12. Dark and light, Bangla and English, 360 px wide, keyboard only (Tab, Enter, Escape in the preview).

## v1.3.1 manual checks (আসল phone আর PC)
1. `/admin` → New link: form দেখা যাবে; name, note, time দিয়ে Save; তারপর row-তে চাপ দিয়ে edit করে Save।
2. Phone থেকে 3-4টা ছবি আর একটা বড় video পাঠান। Drive-এ folder আর file মিলিয়ে দেখুন।
3. File যোগ করে "এই ডিভাইসে রাখা আছে" লেখা আসার পর reload দিন: সব ফিরবে। Upload চলাকালে reload দিন: নিজে থেকে চলবে (PC-তে একবার অনুমতি চাইতে পারে)।
4. বাংলা ↔ English বদলান (`?lang=bn` সহ address-এ, আর upload চলাকালে)।
5. Preview: PDF, ছবি zoom (দুই আঙুল), md/html/csv-র Preview/Code, docx, xlsx, zip; বাইরে চাপ দিলে বন্ধ।
6. Link-এ max 3 file দিয়ে 5টা যোগ করুন: একটা note আসবে; পাঠিয়ে "আরও পাঠান" চাপলে বাকি 2টা থাকবে।
7. PC-তে three-dot menu, copy-র সবুজ tick, QR popup-এর Save image, time-এর calendar।
8. কিছু আটকালে Console আর Network-এর response-এর screenshot দিন; admin-এ 500 হলে Cloudflare → Workers → sendturzo → Logs-এর `db_error` / `unhandled` লাইন।

## v1.3.2 manual checks (আসল phone আর PC)
1. Send page-এ file যোগ করে পাঠানো শুরু করে reload দিন; "Most sends = 1" link-এও। পুরো list ফিরে আসা ও নিজে থেকে চলা উচিত।
2. Passcode link: সঠিক passcode দেওয়ার পর browser save করতে বলে কিনা; পরেরবার autofill হয় কিনা।
3. Phone-এ "Choose files": Gallery, Camera, Video, Audio, Files পাঁচটাই কাজ করে কিনা। Gallery থেকে পাঠানো ছবির location থাকে কিনা।
4. PC-তে preview: এক click zoom in, পরের click zoom out; বারবার করে দেখুন কোনো দাগ থাকে কিনা।
5. অল্প সময়ের link বানিয়ে countdown শেষ হওয়া পর্যন্ত রাখুন: page বন্ধ হবে।
6. Admin থেকে link-এর note বদলান; খোলা send page-এ নাড়াচাড়া করলে ৩০-৪০ সেকেন্ডে বদল আসবে।
7. Link editor: random address, ১ অক্ষরের address, date popup, "Opens" বদলানো, folder বাছাই, "Pick in Drive" phone-এ screen-এ ধরে কিনা।
8. দ্বিতীয় Google account যোগ করে সেই account-এর folder-এর link-এ file পাঠান।
9. Bin: delete, Restore, Delete for good, Restore all, Empty the Bin।
10. Allow-list চালু করে অন্য account দিয়ে sign in করার চেষ্টা (আটকাবে)।
11. Analytics-এ visit আর send বাড়ে কিনা।

## v1.3.3 manual checks (আসল phone আর PC)
1. অন্য browser-এ `/admin` আর `/admin/drive`: "This link does not work" দেখাবে।
2. `/admin/drive`, `/admin/analytics` address-এ reload: PIN-এর পর একই page।
3. যেকোনো popup খোলা রেখে পেছনে scroll: নড়বে না। Google folder window মাঝখানে আসবে।
4. Allow-list: email add → switch on → সেই account দিয়ে "New Admin signup"। Gmail-এ dot সহ/ছাড়া দুটোই চলবে।
5. Drive: default বদলান, folder list থেকে সরান; fail করলে card-এ কারণ দেখাবে (না মিললে code-টা পাঠান)।
6. অন্য কোনো (admin না এমন) Google account যোগ করতে গেলে refuse হবে।
7. Link-এ ঘণ্টায় 1 দিয়ে দুইবার send: দ্বিতীয়বার "limit reached", reload-এও।
8. Custom 750 MB limit, passcode "show", date picker, Analytics chart-এ আঙুল টেনে দেখা।

## v1.4.0 manual checks (আসল phone আর PC)
1. Link-এ YouTube, ImgBB আর Drive (শেয়ার করা আর না করা) link দিন: editor-এ ধরন ও warning, sender-এর popup, "Hide for now" বনাম ×।
2. Passcode link: passcode দেওয়ার আগে popup আসবে না।
3. Android ও PC-তে "Install app" চাপুন; install করার পর button আর banner চলে যাবে কিনা দেখুন।
4. Phone-এ যেকোনো bottom sheet-এর মাঝখান ধরে নিচে টানুন; scroll করা থাকলে আগে scroll ওপরে যাবে।
5. Delete, remove folder, sign out: ছোট card button-এর পাশে আসছে কিনা।
6. Drive: default সরান, নতুন link-এ folder চাওয়া হচ্ছে কিনা; archived link-এর folder list থেকে সরিয়ে reopen করুন।
7. Number field-এ mouse wheel আর ↑↓। Dropdown খুললে header নড়ে কিনা।
8. QR: address on/off, closing time, আসল phone দিয়ে scan।

## v1.4.1: what the automated tests cover now
`tests/v141.test.mjs` (PIN before sensitive actions, kill switch, send log, Bin in bulk inside the 50-call limit, admin log, push encryption and signature checked as a browser would, timer, guessing guards, Turnstile, foreign origin and forged session) and `tests/site/v141.test.mjs` (home page input, class-name clashes, panel address, notification targets). The test client gives the PIN like the panel does; every request in every test is limited to 50 outgoing calls.

## v1.4.1 manual checks (আসল phone আর PC)
1. Homepage: ID দিয়ে, পুরো link দিয়ে, paste button দিয়ে খুলুন; ভুল ID বারবার দিলে প্রথমে যাচাই, পরে অপেক্ষা আসে কিনা।
2. Installed PWA থেকে homepage খুলে একটা link খুলুন। Admin phone-এ উপরে shield button আছে কিনা; অন্য browser-এ নেই কিনা।
3. কোনো link delete করুন: PIN popup আসবে; 1 মিনিটের মধ্যে আরেকটা করলে আর আসবে না।
4. একটা বড় file পাঠানোর সময় admin-এ "Sending now" দেখুন, তারপর **Pause all** দিন: sender প্রায় 1 মিনিটে থামে কিনা; Resume দিলে আবার চলে কিনা।
5. Notification: test, send শেষ, send ব্যর্থ; মাঝপথে page বন্ধ করে 25 মিনিট অপেক্ষা ("Send not finished")।
6. Sends tab: filter, Load more, detail, Drive folder link, Delete record।
7. Bin tab: 15টার বেশি link রেখে Restore all।
8. Phone-এ archived (মেয়াদ শেষ) link Reopen: নিচ থেকে sheet আসে কিনা। Link-এর ⋯ menu।
9. Share → QR: ছবি উপরে উঠে আসে কিনা, title বদলে save করুন, কোনো scrollbar দেখা যায় কিনা।
10. v1.4.0-এর বাকি: install button, আসল ImgBB/Drive/YouTube/Vimeo link, sheet drag, ভেতরের folder-এর path।
