# ARCHITECTURE

## 1. Components
| Part | Role |
|---|---|
| Firebase Hosting (`public/`) | Static site only |
| Cloudflare Worker `sendturzo` | All logic, all secrets, all database access |
| RTDB (rules: deny-all) | Compact data, reached only by the Worker's service account |
| Google Drive | Storage. Browser uploads chunks directly to Google |
| GitHub Actions | Deploy hosting and rules |
| Cloudflare Workers Builds | Deploy the Worker on push |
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
  - A path matching a code pattern (6 to 24 chars of `a-z0-9_-`) is redirected to `/send/<code>`. The `/send` page validates through the Worker.
  - A path that is 32 or more characters long asks the Worker `gate` endpoint whether it is the admin door. If yes it loads the admin login. If no it stays a normal 404.
- The hidden admin path is never in code, manifest or docs. Only its hash is in a Worker secret. Whoever sets it up knows it.

## 3. Admin auth flow
1. Door: long random path. Others see a normal 404.
2. Google sign-in (Google Identity Services) returns an ID token. The Worker verifies it and checks the Google account id (`sub`) against `adm/<sub>`.
3. Not on the whitelist: generic refusal, a rate-limit counter only. Nothing is created.
4. On the whitelist: PIN screen. The Worker checks the peppered hash, constant time, escalating lockout.
5. Success: signed session token (short life). Idle for 10 minutes: lock, PIN again. Admin JS and data load only after step 5.
6. New admin: an existing admin makes an invite code (single use, 24 h). The new person signs in with Google at the door and enters the code; the Worker stores their `sub`.
7. First admin: while `adm/` is empty, the first Google sign-in plus the correct PIN claims it. Then this path closes.
8. Failures: rate limits per IP, Turnstile after repeated failures, push alert to admins on failed sign-ins (v1.4).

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
Never store: PIN, plain refresh tokens, session URLs after completion, full user agents beyond what is listed.

## 7. Worker API (proposal; the build finalises names)
Public: `GET hello` (country, language hint), `POST link/open`, `POST link/pass`, `POST send/start`, `POST file/start`, `POST file/status`, `POST file/done`, `POST send/end`, `GET send/status`.
Admin (all need a valid session): `gate`, `login`, `pin`, `session`, `links/*`, `sends/*`, `drive/*`, `admins/*`, `invite/*`, `push/*`, `live`.
Every response is JSON with generic error codes. CORS allows only `https://sendturzo.web.app` (and localhost in dev).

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

## 10. Unverified (`[verify]`, to be settled by spikes)
Drive resumable CORS with forwarded Origin; `modifiedTime` and `createdTime` on create; readability of `Range` on 308; `about.get` storage quota with `drive.file`; minimal IAM roles for the CI service account; Android Chrome File System Access; iOS push needs an installed PWA.

**v1.0.0 spike harness (temporary, removed in v1.1).** `public/spike/` (page `/spike/`) and the Worker routes `/spike/*` (`worker/src/spike.js`, `spike-rtdb.js`) run S-1 to S-5. The browser gets a short-lived `drive.file` token from Google Identity Services, the Worker creates the resumable session with the sender's Origin forwarded, the browser uploads chunks straight to Drive, and the Worker answers offset queries as a status proxy. The routes answer only when the `SPIKE_KEY` secret exists and is sent as a Bearer token; otherwise they are a plain 404. **Results: pending.** The owner runs them; each gets PASS or FAIL and a decision in `CONTEXT-v1.0.md`, and the answers are copied into this section.
