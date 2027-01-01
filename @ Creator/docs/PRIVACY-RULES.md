# PRIVACY RULES

## 1. Never commit, paste or zip
Service account JSON, Cloudflare secret values, OAuth client secret, PIN or its hash and pepper, the hidden admin path, `TOKEN_KEY`, `SESSION_KEY`, Drive refresh tokens, real admin emails, real sender logs or IPs, real uploaded files, `.env`, `.dev.vars`, private keys. The private repo does not change this.

## 2. Public by design, but kept out of the repo (owner rule D-17)
These values are not secret, yet none of them is committed: Firebase web config (`apiKey`, project id, sender id, app id, auth domain), Google OAuth client id, Turnstile site key, Picker API key (restricted by referrer), FCM VAPID public key, Drive folder ids and the Drive size. They live in two places only: the owner's private `.env` (git-ignored, uploaded to the AI chat, template `.env.example`) for the AI to build with, and Cloudflare variables for runtime. From v1.1 the Worker hands a page the public values it needs. Restrict the API keys by HTTP referrer in Google Cloud.
The one exception is the Worker URL: the browser calls it, it shows in every network tab and must appear in the CSP, so it stays in code and docs.

## 3. What is stored about a sender (nothing beyond this)
Name and message they typed; IP address; country, region, city, network name and time zone from Cloudflare; user agent, platform, screen size, language list, time zone and connection type from the page; file names, sizes, Drive file ids, result per file; timestamps. No precise location, no postal code. No cookies. No analytics.
Logs are not auto-deleted, but stay compact. Retention can be revisited by the owner.

## 4. Notice to the sender
A muted line at the very bottom of `/send`, worded differently from "your IP is recorded". Draft: EN "This transfer is logged with your connection and device details for the recipient's records." BN "এই পাঠানোর সঙ্গে আপনার সংযোগ ও ডিভাইসের তথ্য প্রাপকের রেকর্ডে জমা থাকবে।" (O-04, final wording in v1.3.)

## 5. Repo hygiene
- Strip EXIF and metadata from every image added (the creator photo is already clean).
- Folder-tree dumps, logs and screenshots shared with the AI must not include secrets or secret folder contents. Keep owner secrets in a folder outside the project (for example `~/secrets/sendturzo/`), never in `.temp_files/` inside it.
- `tools/check.mjs` scans for secret patterns. The owner may also run it as a git pre-commit hook.

## 6. Receiver rights and honesty
The site never claims more than it does: it cannot guarantee a phone's photo picker keeps metadata; it says so. Senders get no access to Drive after sending.

## 7. Public-repo readiness (D-18)
The owner may make the repo public one day, after removing `@ Creator/` from the tree and from all history. So nothing outside `@ Creator/` may read, import or link to anything inside it; the site, Worker and CI must build and deploy without it; and no fact the code needs may live only in `@ Creator/`. If code needs a value, it comes from the code itself or from a Cloudflare variable. Before going public, run `node tools/check.mjs` and search the whole history for every value in the private `.env`.

## v1.3.2: counting and the allow-list
- Counted per link and day: page loads, sends, files, bytes, and keyed fingerprints for "different people". No cookie, no third party. Kept at most 400 days; removed with the link when it is deleted for good.
- Allow-list: keyed fingerprint plus masked address. Deleted links and their records wait 28 days in the Bin.
- The error report a sender may copy holds the link address, times, file names, sizes, error codes and browser/system names. No token, passcode or Drive address. It is sent only if the sender sends it.

## v1.4.0: media on links
- A link's photo or video is loaded by the sender's browser from its own host; SendTurzo sends that host nothing about the sender or the link. The browser keeps two more local notes: that a popup was closed (3 hours) and that the app was installed.

## v1.4.1: the send log, notifications and the admin log
- `snd/` records stay after their link is deleted (the owner's answer, 2026-12-31). An admin removes one record at a time on the Sends screen (needs the PIN); files in Drive are never touched. A sender's request to be removed is met this way.
- `au/` (admin activity): who, what, when; never a PIN, passcode, invite code or token; 180 days.
- `adm/<sub>/push/`: endpoint and keys of one device; removed with the device, with "sign out everywhere", with the admin, and when the push service says the address is dead.
- A notification holds the sender's typed name, the file count and size. Never the message, a file name, a link address or an IP.
- The public privacy page says all of this; change both together.
