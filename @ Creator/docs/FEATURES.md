# FEATURES

Status: `planned` until built. Version = the major part that delivers it.
**Built in v1.1.0:** A-01, A-02, A-03, A-04, W-04 (rate limiter: in-isolate guard plus durable counters), S-04, and the foundation (theme, language, storage, icons, update flow).
**Built in v1.3.0:** R-01 to R-19 (except as noted: R-07 shows PDF as an icon card, R-16 is a hint on touch screens, R-10 resumes from Drive's offset after the files are chosen or permitted again), A-08 extended with Archived and quick Pause / Resume, A-09 with limits, most sends, note and opening time (the Worker already enforces the limits at every file; per-IP limits stay v1.4). Everything else is still planned.
**Built in v1.2.0:** A-05 (one account), A-06, A-07, A-08, A-09 (everything except the limits, which v1.4 enforces), A-10, A-11, A-12, and the new A-19 and A-20. Everything else is still planned.

## Admin (A)
| ID | Feature | Ver | Notes |
|---|---|---|---|
| A-01 | Hidden door path; `/admin` is a plain 404 for everybody except a remembered device | 1.1 / 1.2 | Worker holds a hash of the path |
| A-02 | Google sign-in, whitelist by Google account id | 1.1 | No Firebase Auth users are created |
| A-03 | 6-digit PIN, auto lock after 10 min idle | 1.1 | Hash in Cloudflare secret; lockout escalates |
| A-04 | First-admin claim, invite codes for new admins | 1.1 | Invite single use, 24 h |
| A-05 | Connect Drive account(s), encrypted refresh token | 1.2 | Multi-account ready, one used first |
| A-06 | Folder selection: default parent plus Picker | 1.2 | Default `projects/SendTurzo` |
| A-07 | Link create/edit/list/delete, code custom or regenerate | 1.2 | 10 chars default |
| A-08 | Link status: active, paused, stopped | 1.2 | Stop is cooperative (see ARCHITECTURE) |
| A-09 | Link options: expiry, subfolder per send, send-again, prefill/lock/required name and message, passcode, language, limits | 1.2 / 1.4 | Limits enforced in 1.4 |
| A-10 | QR and copy/share | 1.2 | |
| A-11 | Live preview of `/send` while creating a link | 1.2 | Same code as the real page |
| A-12 | Drive quota meter | 1.2 | |
| A-13 | Send log and detail with Drive folder link | 1.4 | Compact; never auto-deleted |
| A-14 | Live screen, refresh pauses after 30 s idle | 1.4 | |
| A-15 | Push notifications (send completed, failed sign-ins) | 1.4 | FCM |
| A-16 | Kill switch: pause all links | 1.4 | |
| A-17 | Audit log of admin actions | 1.4 | |
| A-18 | Always-on small-data link | later | Needs rate limits |
| A-19 | Remembered device: `/admin` opens the PIN screen without the secret path or Google; list and forget devices | 1.2 | 30 days sliding, 90 days at most, 10 per admin; PIN is still asked |
| A-20 | Invite code sheet: code formatted while typed, checked before the Google step is enabled | 1.2 | `POST /admin/invite/check`, consumes nothing |
| A-21 | Admin accounts mirrored in Firebase Authentication (record plus kill switch) | 1.2.1 (proposed) | Waiting for the owner's OK, see CONTEXT-v1.2 |

## Sender (R)
| ID | Feature | Ver |
|---|---|---|
| R-01 | Link states: ready, invalid, expired, paused, stopped, full | 1.3 |
| R-02 | Passcode, verified for 1 day in the browser | 1.3 |
| R-03 | Step guide: add, review, send | 1.3 |
| R-04 | Name and optional message, prefilled or locked by the link | 1.3 |
| R-05 | Drag and drop on the whole page, folder drop on desktop | 1.3 |
| R-06 | Queue with thumbnails, remove items | 1.3 |
| R-07 | Full-screen preview: image, video, audio, text, PDF; others as icon | 1.3 |
| R-08 | Chunked upload, 2 to 3 files at once | 1.3 |
| R-09 | Pause, resume, stop, retry per file and for all | 1.3 |
| R-10 | Survive reload: queue and upload state | 1.3 |
| R-11 | Wake Lock while uploading | 1.3 |
| R-12 | Speed, ETA, overall and per-file progress | 1.3 |
| R-13 | Integrity check | 1.3 |
| R-14 | Done and error screens with the contact line (mdturzo.web.app/contact) | 1.3 |
| R-15 | Send again (link switch, default on) | 1.3 |
| R-16 | Photo note: pick from Files to keep metadata | 1.3 |
| R-17 | Muted notice that connection and device details are recorded | 1.3 |
| R-18 | Creator card above the footer (send page only) | 1.3 |
| R-19 | PWA install | 1.3 |
| R-20 | Language: URL, saved choice, device language, IP country | 1.1 |
| R-21 | Light and dark | 1.1 |

## Infrastructure and security (W/S)
| ID | Feature | Ver |
|---|---|---|
| W-01 | CI: hosting and rules deploy, smoke test | 1.0 |
| W-02 | Worker deploy: by hand, one pasteable file per version in `@ Creator/worker/` (Workers Builds dropped in v1.1.2) | 1.0 |
| W-03 | Gate: `check.mjs` and tests | 1.0 |
| W-04 | Rate limiter | 1.1 |
| S-01 | CSP and security headers | 1.0 |
| S-02 | Turnstile on suspicion | 1.4 |
| S-03 | Per-IP limits | 1.4 |
| S-04 | Right-click/F12 deterrent (soft, cosmetic) | 1.1 |
| S-05 | Security review | 1.4 |

## v1.3.1 changes (2026-12-23)
R-07 PDF now renders in the preview. R-10: a reload restores the files without choosing them again where the browser has a handle or a copy. F12 and inspecting are no longer blocked. See CONTEXT-v1.3 for the rest.

## v1.3.2 changes (2026-12-26)
Admin: rebuilt link editor (no preview), 1-128 character addresses, date popup, per-device send limit, language saved on the link, several Drive accounts with folder lists, email allow-list, secret address in the invite sheet, Bin (28 days), Analytics, menu toggle, quiet 30 s refresh.
Sender: new screens for every step, scrolling file list, sent list and error summary, gallery/camera/video/audio/files choice on phones, countdown, live refresh, password-manager friendly passcode form, reload-safe sending, creator card and "what is saved" sheet.

## v1.3.3 (2026-12-28)
- Panel: each page has its own address; editor with a top bar (close, delete, save); folder dropdown; own file and total size in MB/GB; hourly limit per device (10); passcode can be shown and copied; sender language "Auto"; Bin icon beside the tabs; no scrolling behind a popup.
- Drive: "Folders" (search, account filter, menu per folder) and "Drive accounts" with names and photos; progress and reasons on every action.
- Account: allow-list switch; admin photos. Analytics: cards with change, a chart with a moving info box, searchable link filter, ranked links.
- Sender: remaining sends in one line, contact address, a "limit reached" screen after a reload.

## v1.3.4 (2026-12-29)
Universal share with six QR looks; invite lifetimes, list, revoke and direct link; any Google account as Drive; folder and restore rules by active links; bottom action bar; own dropdowns; draggable add-files sheet; preview swipe; held-files and limit notes; install card; theme button on every page.

## v1.4.0 (2026-12-31)
- Link editor: photo or video link (YouTube, Drive, Vimeo, ImgBB, direct file, or any page with a preview picture). Senders see it in a popup and can reopen it from a button above the developer card.
- Drive: default folder optional; new folder asks before using the top of My Drive, shows the path, has a set-as-default switch.
- Links: edit, copy and share on each row; pause and resume in the menu; back to Active after saving; reopen asks for a folder when the old one is gone.
- QR: Rose first choice; steady preview height; closing time option. Invite popup: warning, two columns, asks before closing uncopied.
- Everywhere: compact cards for confirmations and menus; phone sheets drag from anywhere; number fields step with wheel and arrows.
- Sender: redrawn install button and success banner; the time left at the bottom on narrow screens while the button is in the header.
