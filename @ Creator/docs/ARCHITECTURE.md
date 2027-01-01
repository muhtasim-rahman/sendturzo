# ARCHITECTURE

## 1. Components
| Part | Role |
|---|---|
| Firebase Hosting (`public/`) | Static site only |
| Cloudflare Worker `sendturzo` | All logic, all secrets, all database access |
| RTDB (rules: deny-all) | Compact data, reached only by the Worker's service account |
| Google Drive | Storage. Browser uploads chunks directly to Google |
| GitHub Actions | Deploy hosting and rules |
| The owner (by hand) | Pastes the single-file Worker of each version into the Cloudflare dashboard (`@ Creator/worker/v<version>/worker.js`) |
| Cloudflare Turnstile | Bot check, only on suspicion |
| FCM | Push notifications to admin devices |

```
Sender browser --(1) open /send/<code>--> Firebase Hosting (static)
      |--(2) validate, start file ---------> Worker --> RTDB (service account)
      |                                        '--> Drive API (admin's token): create resumable session
      '--(3) chunks, direct -------------------------> Google session URL  (bytes never touch our servers)
      (4) finish ---------------------------> Worker: check size/checksum, write log, send push
Admin browser --> hidden door --> Google sign-in --> Worker whitelist --> PIN --> session --> Worker API
```

## 2. Routing (Firebase Hosting)
- `/` landing: logo and one line, no actions.
- `/send/**` receiver page. `/s/**` client-side redirect to `/send/<code>`.
- Any other path serves `404.html` (status 404). Its small script does two things:
  - A path matching a code pattern (v1.3.2: 1 to 31 chars of `a-z0-9_-` bare, or up to 128 as `/s/<code>`) is redirected to `/send/<code>`. The `/send` page validates through the Worker.
  - A path of one segment, 32 to 128 characters of letters, digits, `-` or `_`, is offered to the Worker `POST /door`. If it is the door, the Worker returns a short-lived signed ticket; the page keeps it in sessionStorage and moves to `/admin/`. If not, nothing visible happens and the page stays a normal 404 (its text appears only after the check, so there is no flash).
- `/admin/` is the one real static page that holds the admin screens (v1.2.1; before that there were two doors, `/hub/` and a 404-page trick for `/admin`). Without a door ticket, a sign-in proof, a device token or a live session it draws exactly the 404 page, so it reveals nothing about an admin area (its status is 200, not 404). It has its own header rule (`/admin/**`: Google sign-in and the Picker hosts). The admin screens are English only (`i18n/admin-en.json`).
- The hidden admin path is never in code, manifest or docs. Only its keyed hash (`ADMIN_PATH_HASH`) is in a Worker secret. Whoever sets it up knows it.

## 3. Admin auth flow (built in v1.1.0)
Tokens are HMAC-SHA256 signed with `SESSION_KEY`, format `<base64url JSON>.<base64url MAC>`, payload always has `k` (kind) and `exp` (epoch seconds). Times in tokens and in the database are epoch seconds. Numbers live in `worker/src/admin-policy.js`.
1. **Door.** A long random single-segment path. `POST /door {p}`: the Worker computes `HMAC(PIN_PEPPER, "sendturzo:door:v1:" + p)` and compares it in constant time with `ADMIN_PATH_HASH`. A wrong guess answers like any unknown route (404 `not_found`) and counts one failure per IP (30 per hour, then 429). A right guess returns `{ticket (kind door, 15 min), nonce, clientId}`. The Google client id is therefore only handed to someone who passed the door.
2. **Google sign-in.** `/admin/` loads Google Identity Services (only now) with the ticket's nonce and draws the Google button. `POST /admin/login {ticket, credential, invite?}`: the Worker verifies the ticket, then the ID token itself (RS256 against Google's public keys, issuer, audience = our client id, `iat` not older than 10 minutes, `exp`, nonce = ticket nonce, numeric `sub`, verified email).
3. **Decision (no side effects).** `adm/<sub>` exists: mode `admin`. Else `adm` is empty: mode `claim`. Else a valid unused invite code was sent: mode `invite`. Anything else: `403 denied` (the same body for a bad ticket, a bad token and a stranger) plus one per-IP counter (10 per hour, then 429). Nothing is created for a refused account.
4. **PIN.** The Worker answers with a `pre` token (kind pre, mode, display name, masked email; 12 h for `admin`, 15 min for `claim` and `invite`). `POST /admin/pin {pre, pin}`: lock state is checked first (per account and per IP), then `HMAC(PIN_PEPPER, "sendturzo:pin:v1:" + pin)` is compared in constant time with `ADMIN_PIN_HASH`. Every attempt is counted on both keys BEFORE the PIN is looked at (write my attempt, read the list again, verify only if nobody slipped in meanwhile), so a burst of parallel guesses cannot outrun the lock. 5 attempts in a row lock for 1 minute, then 5 min, 15 min, 1 h, 6 h, 24 h, counted from the newest attempt; a right PIN clears the lists; attempts older than 24 h are forgotten. A locked key refuses even the right PIN, and a refused attempt writes nothing.
5. **Success.** `admin`: the record must still exist and not be revoked. `claim`: the whitelist must still be empty and exactly one parallel claimant wins a `first-wins` race on the `claim` node (each contender writes a child with the database's own timestamp; the earliest wins); the winner writes the admin record, and if that write fails the claim node is cleared so the next try can win. `invite`: the invite must exist and be unexpired, then a `first-wins` race on `inv/<hash>/use` decides, the admin record is written and the invite is deleted (single use). These writes happen only after a correct PIN. The answer carries the session token (kind ses; idle life 10 min, absolute life 12 h) and, after a claim or an invite, a fresh `admin`-mode `pre` (the old one is single-purpose and cannot be replayed).
6. **Session.** `POST /admin/session` refreshes it (new idle window, same `iat` and absolute end). The page pings at most once a minute while the person is active; the Worker rejects a session idle for 10 minutes by itself, so a tampered page cannot keep one alive. Every admin route reads `adm/<sub>` on each call: removing an admin or `POST /admin/revoke` (`adm/<sub>/r = now`) kills every session and proof issued at or before that second.
7. **Idle lock (page).** After 10 minutes without input the page removes all admin content, drops the session token from memory and sessionStorage and shows the PIN screen. The Google proof is kept, so only the PIN is asked (while it is valid, up to 12 h). Admin JS (`js/admin/`) is imported only after step 5 and dropped on every lock.
8. **New admin.** An admin calls `POST /admin/invite`: a 12-character code (32-letter alphabet without look-alikes), shown once, stored as a keyed hash in `inv/<hash>` with `{by, e}` (24 h, at most 5 unused per admin). The new person enters it on the sign-in screen before Google, then signs in with Google and the PIN.
9. **First admin.** While `adm` is empty, the first Google sign-in plus the correct PIN claims it. The door and the PIN still protect this step. Claim it right after the first deploy.
10. **Removal.** `POST /admin/admins/remove {hid}` (handles are opaque; an admin cannot remove themselves or the last admin).
11. **Dark mode of the door.** If any of `SESSION_KEY` (32+ chars), `PIN_PEPPER` (16+ chars), `ADMIN_PIN_HASH`, `ADMIN_PATH_HASH`, `GOOGLE_CLIENT_ID`, `DB_URL`, `FIREBASE_SERVICE_ACCOUNT` is missing, every admin route is a plain 404 and the Worker log carries `admin_dark` with the names of the missing variables.
12. Later (v1.4): Turnstile after repeated failures, push alert to admins on failed sign-ins, audit log.

### 3b. v1.2.0 additions to the admin flow
- **Remembered device.** At the PIN the page may ask to remember the browser (`remember: true`). The Worker answers with a device token (`{k:'dev', sub, did, iat, exp}`, signed with `SESSION_KEY`, exp 90 days) and writes `adm/<sub>/d/<did> = {l label, c created, u last used, e sliding expiry}` (30 days, written at most once a day). The page keeps the token in localStorage (`prefs` key `dev`, through `store.js`).
- **Coming back.** `/admin/` checks for a device token in this browser: with none it makes NO request and stays the 404 look. With one it calls `POST /admin/resume`; the Worker accepts only a token whose child still exists, is not expired, whose admin is still whitelisted and who has not signed out everywhere (`adm/<sub>/r`). It answers a Google-stage proof (`pre`, 12 hours) and nothing else, so the PIN screen follows and the panel runs on that very page. (v1.2.1: `/admin` typed in capitals or without the slash is sent on to `/admin/` by the 404 page.)
- **Ending a device.** Forgetting it in the panel deletes the child; "Sign out of all devices" and removing the admin delete them all; a token that fails is dropped from the browser.
- **Invite pre-check.** `POST /admin/invite/check {ticket, invite}` needs the door ticket, shares the refused-attempt counter of `/admin/login`, consumes nothing and answers `{ok:true}` or the generic `denied`. The sheet (`hub/invite-sheet.js`) enables its own Google step only after a yes. The single use still happens after the PIN.

## 4. Send flow
1. `/send/<code>`: Worker `link/open` returns only what the page needs (title, message, prefill, limits, flags, language). No folder ids.
2. Passcode (if set): Worker `pass` returns a signed token for the link, 24 h, kept in the browser.
3. `send/start`: Worker checks status, expiry, limits, rate limit, and creates the send record and (if enabled) the Drive subfolder `<Name>_<YYYY-MM-DD>_<HHmm>` (Asia/Dhaka, name sanitised, collisions get `_2`). Records IP, network (`request.cf`), device details sent by the page, name, message.
4. Per file `file/start`: Worker creates the Drive resumable session with `parents`, `name`, `modifiedTime`, `appProperties`, forwards the sender's `Origin`, returns the session URL.
5. The browser PUTs 8 MB chunks (multiples of 256 KB) to the session URL. 2 to 3 files at once, one chunk at a time per file.
6. Pause: stop sending after the current chunk. Resume: continue from the last acknowledged offset. After a reload, `file/status` (Worker, server to server) returns the offset if the browser cannot read it.
7. `file/done` then `send/end`: Worker checks size (and checksum if available), writes the compact log, sends a push.
8. Stop or pause by the admin is cooperative: new sessions are refused at once and running uploads check status about once a minute and stop themselves. A client that ignores this can finish only the file it already has a session for (bounded by the declared size).
9. A Drive session URL is a capability for one file, valid about one week. It is never logged or shown to anyone else.

## 5. Reload and persistence layers
1. Always: upload state (send id, session URLs, offsets, file name/size/modified time) in IndexedDB. After a reload the page asks to pick the same files again and continues automatically once they match.
2. Chromium (desktop, recent Android Chrome `[verify]`): persist File System Access handles. Fully automatic.
3. Optional (OPEN O-01): copy the picked files into OPFS with a size cap.
The queue before sending also survives reload by the same layers.

## 6. RTDB schema (compact; change here first)
```
cfg                      {tz, def:{d:<driveId>, f:<folderId>}, lim:{fs,tc,ts}, v}
adm/<sub>                {l:<masked email>, n:<name>, c:<ts>, t:<lastSeen>}
inv/<hash>               {by:<sub>, e:<expTs>}
drv/<driveId>            {l:<label>, m:<masked email>, k:<encrypted refresh token>, q:{u,t,at}}
lnk/<code>               {t, d:<driveId>, f:<folderId>, fn:<folder name>, s:0|1|2, e:<expTs|0>, pw:<hash|"">,
                          sub:0|1, ag:0|1, nm:{v,l,r}, ms:{v,l,r}, lim:{fs,tc,ts,ex}, lg:<auto|bn|en>, st:{n,b}, c:<ts>}
snd/<code>/<sendId>      {t, st:0|1|2|3, n, b, nm, ms, fid:<sub folder id>, ip, g:{c,r,ct,a,o,z}, dv:{ua,pl,sc,ln,tz,cn},
                          f:[[name,size,fileId,ok],...]}
psh/<id>                 {t:<fcm token>, c:<ts>}
sec/<hash>               rate and lock counters with an expiry stamp (pruned lazily)
```
v1.1.x fills `adm`, `inv`, `sec` and `claim` only. `adm/<sub>` also carries `r` (sessions revoked at, epoch seconds, optional). `sec/<key>/<attempt id>` = epoch seconds of one attempt (one child per attempt, so parallel writers never overwrite each other); `<key>` is the first 22 characters of `base64url(HMAC(SESSION_KEY, "sec:<scope>:<value>"))`, so no IP or account id appears in the database. Scopes: `door`, `login`, `pin-account`, `pin-ip`. `inv/<key>`: the key is a keyed hash of the code; `inv/<key>/use/<id>` holds redeemers racing for it. `claim/<id>` = database timestamp of a first-admin contender. Attempts older than their window are deleted when seen. v1.1.0 wrote counter objects `{n, w, e}` under `sec/<key>`; v1.1.1 ignores them (harmless leftovers, can be deleted). All timestamps are epoch seconds except the `claim` and `use` ones (database milliseconds). Rules stay deny-all; only the Worker reads and writes. The Worker uses only plain GET, PUT, PATCH and DELETE (no ETag, no conditional writes).
Never store: PIN, plain refresh tokens, session URLs after completion, full user agents beyond what is listed.

### 6b. v1.2.0 additions to the schema
| Path | Value |
|---|---|
| `adm/<sub>/d/<did>` | remembered device: `l` coarse label ("Chrome, Windows"), `c` created, `u` last used, `e` expiry (sliding). No IP, no user agent. |
| `drv/<id>` | Drive account (`id` = first 12 characters of a hash of the Google account id): `rt` refresh token sealed with AES-GCM (`v1.<iv>.<ciphertext>`, bound to `drv:<id>`), `em` masked email, `c` connected |
| `cfg/drive` | `a` account id, `f`/`fn` main folder id and name, `d` id of the `default-send` folder inside it |
| `lnk/<code>` | link: `s` a/p/x, `e` expiry, `c` created, `u` updated, `t` label, `f`/`fn` own folder id and name (`''` = default-send), `sf` subfolder per send, `ag` send again, `pn`/`pm` prefill name and message, `lk` lock, `rn`/`rm` required, `pw`/`ps` passcode hash and salt, `lg` language |

## 7. Worker API (proposal; the build finalises names)
Built in v1.1.0 (JSON in and out; every POST needs a browser `Origin` on the allow-list and `Content-Type: application/json`): `GET /health`, `GET /hello` (country hint, no data), `POST /door`, `POST /admin/login`, `POST /admin/pin`, `POST /admin/session`, `POST /admin/revoke`, `POST /admin/invite`, `POST /admin/admins`, `POST /admin/admins/remove`. Errors are `{ok:false, error:<code>}` with these codes: `not_found`, `bad_request`, `denied`, `unauthorized`, `rate_limited` (with `retryAfter`), `locked` (with `retryAfter`), `wrong_pin` (with `left`), `too_many_invites`, `cannot_remove_self`, `last_admin`, `forbidden`, `method_not_allowed`, `server_error`.
Still proposals: public `POST link/open`, `link/pass`, `send/start`, `file/start`, `file/status`, `file/done`, `send/end`, `GET send/status`; admin `links/*`, `sends/*`, `drive/*`, `push/*`, `live`.
Every response is JSON with generic error codes. CORS allows only `https://sendturzo.web.app` (and localhost in dev).

### 7b. v1.2.0 routes (all POST with the site origin and an admin session unless noted)
`/admin/resume` (device token, no session), `/admin/invite/check` (door ticket), `/admin/devices`, `/admin/devices/remove`, `/admin/drive` (status and quota), `/admin/drive/connect` (consent address), `GET /admin/drive/callback` (Google's redirect; trusts only the signed `state`), `/admin/drive/disconnect`, `/admin/drive/picker` (short access token, API key and project number for the Picker), `/admin/drive/folder` (`{id}` or `{useDefault:true}`), `/admin/drive/newfolder`, `/admin/links`, `/admin/links/save`, `/admin/links/status`, `/admin/links/delete`; public `GET /link?c=<code>` (the sender's small view: no folder, label, hash or admin).

## 8. Worker request budget (free plan: 100k per day, 10 ms CPU, 50 subrequests)
| Event | Calls |
|---|---|
| Open a link | 1 (result cached about 60 s) |
| Each file start and done | 2 |
| Upload status check | about 1 per minute per active send |
| Admin live screen | 1 per 10 to 15 s only while open and active |
A 100-file send is about 200 to 250 calls. Cache the Google and Drive access tokens (about 55 min) so JWT signing is rare.

## 9. Drive notes
- Scope `drive.file` only. The app sees only what it created or what the owner picked in the Picker. The default parent (id in CONTEXT-00) must be granted once through the Picker.
- Consent screen must be "In production" or refresh tokens die after 7 days.
- Folder ids and tokens stay in the Worker and RTDB; never in public JS.
- One-way: no listing or download endpoint exists for senders.

### 9b. v1.2.0 Drive notes
- Scope `drive.file` plus `openid email`. The consent address is built by the Worker; the redirect address is the Worker's own `/admin/drive/callback`, which must be listed in the OAuth client. The callback ends with a 302 to `/hub/#drive=ok|denied|fail`.
- The access token is cached in the isolate (about 59 minutes); a dead refresh token (`invalid_grant`) becomes `drive_reconnect` and the panel offers "Connect again". In Testing mode Google ends Drive refresh tokens after 7 days (D-40).
- With `drive.file` the app sees only what it created or what the admin picked. The Picker (Google's window, script `https://apis.google.com/js/api.js`, hub path only) grants the chosen folder; the Worker then checks it with Drive (`files.get`: a folder, not trashed, can add children) and creates `default-send` inside it. If the Picker cannot be used, "Create a new folder" makes `SendTurzo` in My Drive instead.
- Calls per panel action are few; the quota comes from `about.get`. CPU: the extra work is one AES-GCM decrypt plus a token request at most once an hour (still to be measured on the real plan).

## 10. Spike results and what is still unverified
**v1.0.0 spike results** (run by the owner on an Android 10 phone, Chrome 159, on 2026-12-15; full text and decisions in `context/CONTEXT-v1.0.md`):
- S-1 PASS: a resumable session created by the Worker with the sender's Origin forwarded accepts direct browser chunks; Drive answers `308` for intermediate chunks and `200` for the last; `Range` is readable in the browser; MD5 and SHA-256 fields come back; the Drive CORS header equals our origin.
- S-2 PASS: `modifiedTime` from `File.lastModified` is preserved exactly; `createdTime` is the upload time. The gallery picker returned a fresh `lastModified`, the Files app the original: the page note about picking from the file manager stays.
- S-3 PASS: after a reload the offset is readable directly in the browser (`Range` through CORS); the Worker status proxy remains only a fallback. Resume from the saved offset finished the file.
- S-4: File System Access handles survive a reload and stay readable on this phone; OPFS copy of 4.1 MB took 192 ms (about 20 MB/s) with a 10 GB quota; IndexedDB blob store works; Wake Lock, service worker, install prompt and notification permission work; both pickers kept the EXIF Make, Model and DateTimeOriginal and the same size. **Open: GPS stripping was not tested** (the test photo has no GPS) and the original size was not entered.
- S-5 PASS (function): service-account token exchange, authorised read 200, anonymous read 401 (rules are deny-all); the token is cached for later calls (about 590 to 1050 ms for the first call, 230 to 240 ms after). **Open: CPU time was not read from the dashboard.**
**Still `[verify]`:** `about.get` storage quota with `drive.file`; minimal IAM roles for the CI service account; iOS push needs an installed PWA (no iPhone to test); server timestamps (`{".sv": "timestamp"}`) and PATCH with null on the live Realtime Database (documented REST features, tested against a fake; the first claim is their first live use). Conditional writes were tried in v1.1.0 and failed live, so they are gone; the Google sign-in button under the `/hub/**` CSP on the live site (Google's documented hosts are allowed); GPS stripping by the gallery picker.


## v1.2.1 additions (2026-12-20)
- **Back navigation (`js/core/nav.js`).** While the panel runs, every screen above Links and every popup is a layer with its own history entry (`{nav: depth, ep: epoch}`); depth 0 is the base entry, depth 1 the Links home. Back closes the top popup, then the screen, then returns from Drive or Account to Links; back on Links shows "press back again" and a second press within 2.5 seconds leaves. A layer with unsaved work (the link form, the new-folder sheet with a typed name) asks first; `beforeunload` covers reload, closing and leaving the site. Physical history changes run one at a time in a queue. Limits: Chrome Android may skip entries pushed without a tap; no page can stop a switch to another browser tab.
- **Links.** `ttl` (seconds, 300 to 31 536 000, counted from now) replaces `days` (still accepted); `extend` (seconds) adds time to the end of an open link or to now for one that ended. A link whose `e` has passed is shown under Archived (client side, no stored flag). Reopen is `extend`; Duplicate opens the form prefilled (no passcode copy).
- **Drive.** `POST /admin/drive/newfolder {name, parentId?, makeMain?}`: any-script names (letters, digits, spaces, `_ - . , ( ) &`, 1 to 60), parent picked in the Picker or the top of My Drive, an existing folder of the same name in the same place is reused.
- **Deterrent.** Off on `/admin/` while this browser holds a device token or a signed-in session (`st-device` event); never off on public pages.
- **Scrollbar.** `js/core/scrollbar.js`: native bar hidden on a fine pointer, floating thumb with drag and press-and-hold paging.

## v1.3.0 additions (2026-12-22)
### Routes (all POST, site Origin; the sender's routes need no admin session)
| Route | Body | Answer |
|---|---|---|
| `/link/pass` | `code, passcode` | `{token, exp}`; `{token: ''}` when the link has no passcode |
| `/send/start` | `code, name, message, pass?, files?, bytes?, device` | `{token, limits, chunk, again}` and makes the send's Drive folder |
| `/file/start` | `token, name, size, type, modified, retryOf?` | `{key, session, chunk}`: a Drive resumable session for this file |
| `/file/done` | `token, key, id` | `{ok}` after Drive confirms size, tag and folder; 409 `integrity` otherwise |
| `/send/end` | `token` | `{files, bytes}`; sets the send's status (1 done, 2 nothing sent); asking twice is fine |
| `/send/status` | `token` | `{state}`: what the link is now (running sends ignore `full`) |
| `/admin/drive/folders` | (admin) | `{folders: [{id, name}]}` the folders the app can see, at most 100 |
Refusals that a page acts on: 409 `closed` with `state`; 400 `too_large`, `too_many_files`, `too_big_total`, `bad_size`, `name_required`, `message_required`; 403 `passcode_required`, `wrong_passcode`; 409 `integrity`, `send_ended`; 429 with `Retry-After`; 503 `drive_not_ready`, `drive_busy`.

### Schema additions
- `lnk/<code>`: `s` adds `r`; `oa` opening time; `fs`, `fc`, `ts` limits (0 = default); `ms` most sends, `sc` sends started (advisory); `nt` note.
- `snd/<code>/<send>`: `t` start, `st` 0 open / 1 done / 2 nothing sent, `e` end, `ok` files done, `ob` bytes done, `n` name, `ms` message, `fi` Drive folder id, `fn` its name, `ip`, `g` {c, r, y, o, z} from Cloudflare, `d` {pl, sw, sh, ln, tz, cn, ua}, `f/<file>` {n, s, m, t, st 0 started / 1 done / 2 failed / 3 given up, id, h}.
- Browser (IndexedDB `sendturzo/sends`, `localStorage pw`): see RULES A12.

### Browser engine (`public/js/send/`)
`uploader.js` (queue, chunks, retry, pause, owner's stop), `drive-put.js` (XHR chunk to the session address; answers `more`, `done`, `retry`, `dead`), `speed.js`, `files.js`, `collect.js` (folder drop), `thumbs.js`, `preview.js`, `compose.js` and `sending.js` (the screens), `view-state.js`, `creator.js`, `keepawake.js`, `resume-store.js`. `pages/send.js` joins them. The engine takes every outside thing as an argument, so `tests/uploader.test.mjs` runs it against a fake Worker and a fake Drive.

### Routing
`"trailingSlash": false` and the admin header rule `/admin{,/**}` (RULES A11). `[verify]` after deploy: `curl -I https://sendturzo.web.app/admin` answers 200 with no redirect and the admin headers; `/admin/` answers 301 to `/admin`.

### Still unverified (needs a real device and a real Drive)
- The hosts the Picker needs (A10) and the "Sign in to your Google Account" inside it.
- `files.list` of the folders the app can see under `drive.file` (the panel's own list).
- A 1 GB video: pause, resume, reload and resume; the Drive status answer's `Range` header from the browser (spike S-3 said yes).
- Worker CPU of `send/start` (it makes a Drive folder: two Drive calls) and `file/start` on the free plan.
- GPS metadata handling is not changed by this version: files are sent as chosen (R-16 is a hint to choose from Files on a phone).

## v1.3.1 additions (2026-12-23)
- CSP: `/send{,/**}` may connect to `https://www.googleapis.com` (RULES A13).
- Sender persistence: `draft-store.js` (tables `sendturzo/sends` and `sendturzo-files/blobs`); `pages/send.js` saves the queue as it changes and nothing before the saved one has been read back.
- Preview: `preview.js` chooses by `preview-kind.js`; `render-text.js`, `render-doc.js` (docx/xlsx through `zip-read.js`, PDF through `/vendor/pdfjs`), `zoom.js`.
- Link field `nc` (0: the sender cannot close the note); public and admin views carry `noteClose`. `POST /admin/links/status` answers with the changed link.

## v1.3.2 additions (2026-12-26)
### Schema
- `lnk/<code>`: `md` most sends per device (0 = none), `da` Drive account of the link's own folder, `lg` `en`|`bn`.
- `snd/<code>/<send>`: `da` account used, `dh` person key.
- `dvc/<code>/<person>` = sends so far (only for links with `md`).
- `an/<code>/<random>` = `v|day|person`, `s|day|person` or `f|day|person|bytes`. Pruned after 400 days when read.
- `bin/<id>` = `{c, l, x}` (address, link record, deleted at). 28 days.
- `fol/<account>/<folder>` = `{n, l, p, c}` (name, label, path as far as readable, added).
- `allow/<keyed hash of address>` = `{m, c}`; `adm/<sub>.eh` = that hash of the admin's own address.
- person = keyed hash of the browser id (or IP); never the id or address.

### Routes (POST, site Origin, admin session)
`/admin/bin`, `/admin/bin/restore`, `/admin/bin/delete` (`{id}` or `{all:true}`); `/admin/stats` (`{days, codes?}`); `/admin/allow`, `/admin/allow/add`, `/admin/allow/remove`; `/admin/drive/folder/label`, `/admin/drive/folder/remove`. `account` is accepted by `/admin/drive/{picker,folder,newfolder,folders,disconnect}` and `/admin/links/save`. `/link` takes `d` (browser id) and `v=1` (first load: a visit) and answers `now`, `language`, `device`, `contact`; `/send/start` takes `did`. State `device_full` joins `full`.

### Browser
`core/live.js` (30 s refresh while active), `send/` `run.js`, `keeper.js`, `done.js`, `countdown.js`, `report.js`, `source-sheet.js`, `drop-veil.js`; `admin/` `form-parts.js`, `folder-field.js`, `bin.js`, `stats.js`, `allow.js`. The admin refresh uses `api.peek`, which does not count as activity, so auto lock is unchanged. An active page costs at most 2 Worker requests a minute.

## v1.3.3 additions (2026-12-28)
- **Admin addresses**: `/admin`, `/admin/new`, `/admin/edit/<code>`, `/admin/bin`, `/admin/drive`, `/admin/analytics`, `/admin/account` (`js/admin/routes.js`). `firebase.json` rewrites `/admin/**` to the admin page. `core/nav.js` layers may carry a `url`. A visitor without a door ticket, proof, session or device is sent to `/send/admin` (`admin` is a reserved word), the same screen as any missing link.
- **New modules**: `core/scroll-lock.js`, `admin/{routes,popover,avatar,drive-folders,chart,link-filter}.js`, `css/admin-{editor,picker,drive,stats}.css`.
- **Worker routes**: `/admin/allow/toggle {on}`, `/admin/links/passcode {code}`. `/admin/stats` also answers `previous` (the same number of days before, or null).
- **Data**: `cfg/allow {on}` (missing = on when the list is not empty); `allow/<key>` new keys use the Gmail-neutral spelling; `adm/<sub>` adds `ex` (exact-spelling key when it differs) and `p` (photo); `drv/<id>` adds `nm`, `ph`; `lnk/<code>` adds `mh` (per device per hour, missing = 10, 0 = none), `pe` (sealed passcode), `lg` may be `auto`; `dvh/<code>/<device>/<send>` = start time, entries older than an hour are dropped at the next send, the node goes with the link.
- **Public link view**: `hour {max, used}`, state `device_wait` with `again`. `send/start` refuses with `closed`, `state: device_wait`, `retryAfter`. Limits count browsers only; a request without an id shares one bucket. Flood and guessing guards by address are unchanged.
- **Variable**: `DRIVE_ANY_ACCOUNT` (optional). Unset: only an admin's own Google account can be added as a Drive account (matched by Google `sub`); an account already connected can always reconnect.

## v1.3.4 additions (2026-12-29)
- **Routes**: `/admin/invites` (waiting codes: id, last four, maker, times), `/admin/invites/remove`. `/admin/invite` takes `ttl`. `/admin/links/status` and `/admin/bin/restore` may carry `folder` and `account`; they answer `folder_gone` without them when the folder is missing. `/admin/drive/folder/remove` answers `folder_in_use`. `/send/start` also returns `why` and `wait`.
- **Data**: `inv/<key>` = `{by, e, c, h}`; `folx/<account>/<folder>` = removed from the list; `drvmem/<account>` = default folder of a disconnected account. `fol/<account>` is now kept on disconnect.
- **Locks** (`lockout.js`): `LOCK_SECONDS`, `FREE_ATTEMPTS` 5, `SOFT_FREE` 10, `ATTEMPT_LIFE_SEC` 6 h.
- **Variable**: `DRIVE_ANY_ACCOUNT` is no longer read.
- **Site modules**: `core/page-back.js`, `core/sheet-drag.js`, `core/corner.js`, `pages/doc.js`, `admin/{copy,select-box,qr-card,invites,folder-again}.js`, `send/{swipe,install-card}.js`, `css/admin-share.css`.

## v1.4.0 additions (2026-12-31)
- **Routes**: `POST /admin/links/media` `{url}` → `{media, shared}`; `POST /link/media` `{code, pass}` → `{media}`; `POST /admin/drive/folder/undefault` → `{moved}`; `POST /admin/drive/path` `{id, account?}` → `{path}`.
- **Data**: `lnk/<code>/mm` = `{u, k, s, p?}` (`k`: img, vid, yt, drive, vimeo, link). `cfg/drive` = `{a, f?, fn?}`; `d` is gone. Links with `f` empty follow the default; with no default such a link cannot be created or reopened.
- **Public view**: `media` only when the link is ready; `{locked: true}` on a passcode link.
- **Popups** (`core/ui.js`): `openSheet({anchor})` and every `confirmSheet` are cards placed by `core/anchor.js` beside the last tapped control.
- **Install**: `core/install-boot.js` (plain script in `<head>`) keeps `beforeinstallprompt`; `send/install-card.js` decides button, banner and steps. Manifest has `id` and `related_applications`.

## v1.4.1 additions (2027-01-01)
### Routes (POST, site Origin; admin session unless said)
`/admin/stepup` {pin} → session with `su`. `/admin/sends`, `/admin/sends/one`, `/admin/sends/delete`, `/admin/audit`, `/admin/kill`, `/admin/live`, `/admin/push` (+ `/on`, `/off`, `/test`). `/human` {token} (no session) → Turnstile proof. `scheduled` → `sweep.js` (Cron `*/10 * * * *`).
### Schema additions
`sys/off/{t}`; `sl/<seconds>_<sid>` = `<code>|<o|d|p|f>` (index of every send); `cfg/sl` = 1 once older records are indexed; `run/<sid>/{c,t,h}` (not ended); `au/<seconds>_<rnd>/{w,a,x}`; `adm/<sub>/push/<id>/{e,p,a,c,d}`; `cfg/vapid/{pub,priv(sealed)}`; `cfg/pushsign`; `rate/<code>/<sid>` = seconds; `sec/<keyed>/<hash of wrong code>`.
### Modules
Worker: `guard.js`, `kill.js`, `send-log.js`, `audit.js`, `push.js`, `sweep.js`, `routes-admin-log.js`, `routes-admin-system.js`. Site: `js/core/{human,version}.js`, `js/admin/{sends,live-panel,stepup,audit,notify}.js`, `js/pages/{home-code,home-admin}.js`, `css/{home,creator,admin-control}.css`.
