# SETUP-GUIDE (owner-facing, Bangla)

এই file-এ আছে: কোন version-এর আগে তোমাকে হাতে কী কী setup করতে হবে, আর কোন variable কোথায় বসবে। এক সঙ্গে সব করতে হবে না। প্রতি version শেষে AI তোমাকে সেই ধাপগুলো আবার step by step বলে দেবে।
Console-এর বোতাম বা menu-র নাম মাঝেমধ্যে বদলায়। নাম না মিললে AI-কে বলো, সে নতুন নাম যাচাই করে দেবে।

## নিয়ম (সবসময়)
- কোনো secret (key, token, PIN, JSON) chat-এ বা zip-এ বা repo-তে দেবে না। শুধু dashboard-এ বসাবে।
- Secret রাখার ফাইল project folder-এর **বাইরে** রাখো (যেমন `~/secrets/sendturzo/`)। Chat-এ শুধু variable-এর **নাম** বলবে, মান না।
- AI কখনো তোমার কাছে secret-এর মান চাইবে না।
- Environment-এর মান (Firebase config, Drive folder id, client id ইত্যাদি) repo-তে যাবে না, secret না হলেও। সেগুলো project folder-এর `.env`-এ থাকবে (git-ignored; নমুনা `.env.example`), আর প্রতি chat-এ project zip-এর সঙ্গে `.env`-ও AI-কে দেবে। যেগুলো runtime-এ লাগে সেগুলো Cloudflare variable-এ থাকবে।

## আগে থেকেই আছে
GitHub repo (private), Firebase project `sendturzo`, Cloudflare Worker `sendturzo`, Drive folder `projects/SendTurzo` (id: private `.env`-এর `DRIVE_DEFAULT_FOLDER_ID`)।

## Variable তালিকা
**Cloudflare Worker** (Workers & Pages → `sendturzo` → Settings → Variables and Secrets). "Text" মানে সাধারণ variable, "Secret" মানে encrypt করা।

| নাম | ধরন | কখন লাগবে | কোথা থেকে পাবে |
|---|---|---|---|
| `PUBLIC_SITE` | Text | v1.0.0 | `https://sendturzo.web.app` |
| `DB_URL` | Text | v1.0.0 | Firebase → Realtime Database পাতার উপরের URL |
| `FIREBASE_SERVICE_ACCOUNT` | Secret | v1.0.0 | `sendturzo-worker` service account-এর JSON key (পুরো JSON) |
| `GOOGLE_CLIENT_ID` | Text | v1.1 | Google Cloud → OAuth client |
| `SESSION_KEY` | Secret | v1.1 | নিজে বানানো random (নিচে) |
| `PIN_PEPPER` | Secret | v1.1 | নিজে বানানো random |
| `ADMIN_PIN_HASH` | Secret | v1.1 | `node tools/make-pin-hash.mjs` (v1.1-এ AI দেবে) |
| `ADMIN_PATH_HASH` | Secret | v1.1 | একই tool, তোমার লম্বা গোপন path থেকে |
| `GOOGLE_CLIENT_SECRET` | Secret | v1.2 | Google Cloud → OAuth client |
| `TOKEN_KEY` | Secret | v1.2 | নিজে বানানো random |
| `DEFAULT_FOLDER_ID` | Text | v1.2 | private `.env`-এর `DRIVE_DEFAULT_FOLDER_ID` |
| `TIMEZONE` | Text | v1.2 | `Asia/Dhaka` |
| `TURNSTILE_SECRET` | Secret | v1.4 | Cloudflare Turnstile widget |

Random মান বানানোর উপায় (Termux বা কম্পিউটারে, Node থাকলে): `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`। প্রতিটার জন্য আলাদা আলাদা মান।

**GitHub** (repo → Settings → Secrets and variables → Actions): `FIREBASE_SERVICE_ACCOUNT` (CI-র আলাদা service account-এর JSON), v1.0.0-তে।

**Code-এ বসানো যায় (public config)**: Google client id, Turnstile site key, Picker API key (referrer দিয়ে সীমাবদ্ধ), Firebase web config, FCM VAPID public key।

## v1.0.0 শুরুর আগে
1. **Firebase → Build → Hosting**: Get started চাপো (site `sendturzo`)।
2. **Firebase → Build → Realtime Database**: Create database, region Singapore (`asia-southeast1`), **locked mode**। উপরের URL টুকে রাখো (`DB_URL`)।
3. **Google Cloud Console** (`sendturzo` project) → IAM & Admin → Service Accounts: দুটো বানাও।
   - `sendturzo-worker`: role **Firebase Realtime Database Admin** (পরে v1.4-এ push-এর জন্য **Firebase Cloud Messaging API Admin**)।
   - `sendturzo-ci`: roles **Firebase Hosting Admin** আর **Firebase Realtime Database Admin**। বাড়তি role লাগতে পারে (যেমন Service Usage Consumer, API Keys Viewer); AI test deploy করে সঠিক তালিকা বলে দেবে।
   - প্রতিটার Keys → Add key → JSON নামাও। ফাইল project-এর বাইরে রাখো।
4. JSON মান বসাও: `sendturzo-worker`-এর পুরো JSON → Cloudflare secret `FIREBASE_SERVICE_ACCOUNT`; `sendturzo-ci`-এর পুরো JSON → GitHub secret `FIREBASE_SERVICE_ACCOUNT`।
5. Cloudflare variable বসাও: `PUBLIC_SITE`, `DB_URL`।
6. **Cloudflare Workers Builds**: Worker `sendturzo` → Settings → Builds → Connect → GitHub repo `muhtasim-rahman/sendturzo`, branch `main`, root directory `worker`। (Cloudflare-এর GitHub app-কে private repo-র access দিতে হবে।) Dashboard-এ Worker-এর নাম আর `wrangler.toml`-এর `name` এক হতে হবে।
7. **Google Cloud → APIs & Services → Library**: **Google Drive API** Enable।
8. (Spike S-1/S-2-র জন্য) OAuth consent screen: User type External, app name `SendTurzo`, scope `.../auth/drive.file`, তারপর **Publish app → In production**। এটা না করলে token ৭ দিনে মরে যায়।
9. Credentials → Create → **OAuth client ID** → Web application। Authorized JavaScript origin: `https://sendturzo.web.app`। Redirect URI AI v1.0.0-তে বলে দেবে। Client id আর secret সরিয়ে রাখো (secret শুধু Cloudflare-এ)।
10. GitHub → Settings → Actions → General: Workflow permissions **Read**; fork থেকে আসা PR-এ workflow বন্ধ।
11. তোমার ফোনে Android Chrome আর একটা desktop browser প্রস্তুত রাখো (spike S-4-এর জন্য)।

## v1.1 শুরুর আগে
- `SESSION_KEY`, `PIN_PEPPER` বানাও; ৬ সংখ্যার PIN ঠিক করো (মনে রাখো, কোথাও লিখে chat-এ দেবে না)।
- একটা লম্বা (৩২+ অক্ষর) random admin path ঠিক করো (শুধু তুমি জানবে)।
- Google Cloud → OAuth client-এর Authorized origins-এ `https://sendturzo.web.app` আছে কি না দেখো; `GOOGLE_CLIENT_ID` Cloudflare-এ বসাও।
- Tool চালিয়ে `ADMIN_PIN_HASH` আর `ADMIN_PATH_HASH` বানিয়ে Cloudflare secret-এ বসাও (AI ঠিক কমান্ড দেবে)।
- Deploy-এর পর **সবার আগে তুমি নিজে** admin-এ ঢুকে প্রথম admin হয়ে নাও। (Whitelist খালি থাকলে প্রথম Google account PIN-সহ admin হয়ে যায়।)

## v1.2 শুরুর আগে
- Google Cloud → Credentials → OAuth client: Redirect URI যোগ করো (`https://sendturzo.programs-turzo.workers.dev/...`, AI সঠিক path বলবে)।
- `GOOGLE_CLIENT_SECRET`, `TOKEN_KEY`, `DEFAULT_FOLDER_ID`, `TIMEZONE` বসাও।
- Credentials → Create → **API key** (Picker-এর জন্য): Application restriction = HTTP referrers (`https://sendturzo.web.app/*`), API restriction = Google Picker API।
- Google Cloud → Library: **Google Picker API** Enable।
- Drive যুক্ত করার সময় Picker দিয়ে `projects/SendTurzo` folder-টা একবার বেছে দিতে হবে।

## v1.3 শুরুর আগে
- সম্ভব হলে Turnstile এখনই বানাও (v1.4-এ লাগবে): Cloudflare → Turnstile → Add widget → hostname `sendturzo.web.app`, mode Managed। Site key public, secret key পরে `TURNSTILE_SECRET`।
- তোমার ফোনে বড় (প্রায় ১ GB) একটা ভিডিও আর EXIF-ওয়ালা একটা ছবি test-এর জন্য রাখো।

## v1.4 শুরুর আগে
- `TURNSTILE_SECRET` বসাও। Firebase → Project settings → Cloud Messaging → **Web Push certificates** → Generate key pair (public VAPID key code-এ যাবে)।
- `sendturzo-worker`-এ FCM-এর role যোগ করো (ওপরে দেখো)।
- ফোনে admin PWA install করো (iPhone-এ home screen-এ যোগ না করলে push আসে না)।

## v1.5 শুরুর আগে
- কিছু নয়। শুধু বিভিন্ন ফোনে আর browser-এ চূড়ান্ত test করার জন্য সময় রাখো।
