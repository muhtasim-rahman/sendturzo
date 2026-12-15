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
| `FIREBASE_SERVICE_ACCOUNT` | Secret | v1.0.0 | `sendturzo-worker` service account-এর JSON key (পুরো JSON)। Firebase-এর ডিফল্ট Admin SDK key-ও চলে, কিন্তু ওটার ক্ষমতা অনেক বেশি; Worker-এর জন্য শুধু Realtime Database Admin role-এর আলাদা account নিরাপদ |
| `SPIKE_KEY` | Secret | v1.0.0 (অস্থায়ী, v1.1-এ মুছবে) | নিজে বানানো random, আলাদা মান |
| `GOOGLE_CLIENT_ID` | Text | v1.0.0 (spike), v1.1 | Google Cloud → OAuth client (শুধু public id) |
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

**Public config (repo-তে যাবে না, D-17)**: Google client id, Turnstile site key, Picker API key (referrer দিয়ে সীমাবদ্ধ), Firebase web config, FCM VAPID public key। এগুলো private `.env`-এ আর Cloudflare variable-এ থাকে; v1.1 থেকে Worker এগুলো পাতাকে দেয়।

## v1.0.0 শুরুর আগে
1. **Firebase → Build → Hosting**: Get started চাপো (site `sendturzo`)।
2. **Firebase → Build → Realtime Database**: Create database, region Singapore (`asia-southeast1`), **locked mode**। উপরের URL টুকে রাখো (`DB_URL`)।
3. **Google Cloud Console** (`sendturzo` project) → IAM & Admin → Service Accounts: দুটো বানাও।
   - `sendturzo-worker`: role **Firebase Realtime Database Admin** (পরে v1.4-এ push-এর জন্য **Firebase Cloud Messaging API Admin**)। তুমি যদি Firebase-এর ডিফল্ট Admin SDK key ব্যবহার করে থাকো, v1.0.0-র spike তাতে চলবে, তবে সেটা Auth, Storage ইত্যাদিরও admin। Worker public-মুখী, তাই v1.1-এর আগে এই আলাদা, ছোট-ক্ষমতার account-এ বদলে নেওয়াই ভালো।
   - `sendturzo-ci`: roles **Firebase Hosting Admin** আর **Firebase Realtime Database Admin**। বাড়তি role লাগতে পারে (যেমন Service Usage Consumer, API Keys Viewer); AI test deploy করে সঠিক তালিকা বলে দেবে।
   - প্রতিটার Keys → Add key → JSON নামাও। ফাইল project-এর বাইরে রাখো।
4. JSON মান বসাও: `sendturzo-worker`-এর পুরো JSON → Cloudflare secret `FIREBASE_SERVICE_ACCOUNT`; `sendturzo-ci`-এর পুরো JSON → GitHub secret `FIREBASE_SERVICE_ACCOUNT`।
5. Cloudflare variable বসাও: `PUBLIC_SITE`, `DB_URL`।
6. **Cloudflare Workers Builds**: Worker `sendturzo` → Settings → Builds → Connect → GitHub repo `muhtasim-rahman/sendturzo`, branch `main`, root directory `worker`। (Cloudflare-এর GitHub app-কে private repo-র access দিতে হবে।) Dashboard-এ Worker-এর নাম আর `wrangler.toml`-এর `name` এক হতে হবে।
7. **Google Cloud → APIs & Services → Library**: **Google Drive API** Enable।
8. (Spike S-1/S-2-র জন্য) OAuth consent screen: User type External, app name `SendTurzo`, scope `.../auth/drive.file`, তারপর **Publish app → In production**। এটা না করলে refresh token ৭ দিনে মরে যায় (v1.2-তে লাগবে)। Spike-এর জন্য Testing অবস্থায়ও চলবে, শুধু তোমার নিজের Google account **Test users**-এ যোগ করে নিও।
9. Credentials → Create → **OAuth client ID** → Web application। Authorized JavaScript origin: `https://sendturzo.web.app`। Redirect URI এখন লাগবে না (v1.2-তে লাগবে)। Client id Cloudflare variable `GOOGLE_CLIENT_ID`-এ বসাও আর `.env`-এ রাখো। Client secret এখন লাগবে না; v1.2-তে শুধু Cloudflare secret-এ যাবে।
10. GitHub → Settings → Actions → General: Workflow permissions **Read**; fork থেকে আসা PR-এ workflow বন্ধ।
11. তোমার ফোনে Android Chrome আর একটা desktop browser প্রস্তুত রাখো (spike S-4-এর জন্য)।

## v1.0.0: প্রথম commit-এর আগে (যাতে প্রথম push থেকেই auto deploy চলে)
Repo-তে `.github/workflows/deploy.yml` আছে। `main`-এ প্রতিটা push-এ সে চালায়: gate আর test, তারপর Hosting deploy + smoke test, আলাদা job-এ database rules deploy, আর Worker `/health` যাচাই। প্রথম push-এর আগে এগুলো থাকতে হবে:
1. GitHub secret `FIREBASE_SERVICE_ACCOUNT` (ঠিক এই নাম): `sendturzo-ci` service account-এর পুরো JSON। CI এই JSON থেকেই project id জেনে নেয়, তাই repo-তে project id লাগে না।
2. `sendturzo-ci`-এর role: Firebase Hosting Admin, Firebase Realtime Database Admin, API Keys Viewer, Service Usage Consumer [যাচাই বাকি: আসল deploy ছাড়া নিশ্চিত হয় না। কোনো role কম পড়লে error-এ permission-এর নাম লেখা থাকবে, সেটা আমাকে দিও]।
3. Google Cloud → APIs & Services → Enabled APIs-এ **Firebase Hosting API** আর **Firebase Realtime Database Management API** আছে কি না দেখো; না থাকলে Enable করো [যাচাই বাকি]।
4. Firebase Hosting-এ Get started করা (ধাপ ১) আর Realtime Database locked mode-এ (ধাপ ২)।
5. Cloudflare: Workers Builds যুক্ত (ধাপ ৬)। Worker-এ variable আর secret: `PUBLIC_SITE`, `DB_URL`, `FIREBASE_SERVICE_ACCOUNT`, আর নতুন `GOOGLE_CLIENT_ID`, `SPIKE_KEY`।
6. `PUBLIC_SITE` ঠিক `https://<project-id>.web.app` হতে হবে, শেষে `/` ছাড়া। CI-র Worker smoke test এটা দিয়েই CORS মেলায়।
7. `.firebaserc` লাগে না। Termux-এ `firebase deploy` চালাতে চাইলে `firebase use <project-id>` দিলে যে `.firebaserc` তৈরি হয়, সেটা commit করো না (`.gitignore`-এ যোগ করে নিতে পারো)।
8. তারপর commit আর push। GitHub → Actions-এ চারটা job দেখবে: Gate and tests, Deploy hosting, Deploy database rules, Worker health।

প্রথম run-এ কী দেখলে কী বুঝবে:
- **Deploy hosting সবুজ:** সাইট live, security header ঠিক।
- **Deploy database rules লাল, error-এ 401 বা "Permission denied":** কিছু setup-এ service account দিয়ে Realtime Database rules deploy হয় না। তখন `database/rules.json`-এর লেখা Firebase Console → Realtime Database → Rules-এ বসাও, আর workflow-এর `rules` job-এ `if: false` দাও। Database locked mode-এ আছে, তাই এর মধ্যে কিছু খোলা থাকে না।
- **Worker health লাল:** Cloudflare Workers Builds হয়তো এখনো শেষ হয়নি বা যুক্ত হয়নি। Job নিজে ৪ মিনিট অপেক্ষা করে retry করে। Dashboard-এ Worker-এর deployment আছে কি না দেখো।
- **Gate লাল:** error-এ ফাইল আর লাইন লেখা থাকবে। আমাকে দিও।

## v1.0.0: spike চালানো (deploy সবুজ হওয়ার পরে)
`https://sendturzo.web.app/spike/` খোলো (ফোনের Android Chrome-এ, সম্ভব হলে desktop-এও)। এটা অস্থায়ী পাতা, কোথাও link নেই, v1.1-এ মুছে যাবে। আগে থেকে রাখো: প্রায় ৩০ MB বা বড় একটা ফাইল (ভিডিও হলে ভালো), আর ক্যামেরায় তোলা, location চালু থাকা অবস্থায় তোলা একটা ছবি।
1. Spike key বসাও (`SPIKE_KEY`-এর মান), তারপর Load config। "Google client id set: true" দেখতে হবে।
2. Sign in with Google (Drive), অনুমতি দাও।
3. **S-1 ও S-2:** test file বেছে Run upload (Stop after 0)।
4. **S-3:** ফাইল বেছে Stop after 1 দিয়ে Run upload, তারপর Reload page, key আবার বসাও, একই ফাইল বেছে Resume saved upload।
5. **S-5:** Run database test। তারপর Cloudflare → Workers & Pages → `sendturzo` → Metrics-এ CPU time (p50, p99) দেখে "CPU time" ঘরে লিখে আবার চালাও।
6. **S-4 (ফোনে):** Detect features; Pick file, তারপর Reload page, তারপর Check stored handle; Copy test file into private storage; Store test file as Blob; Hold wake lock; PWA and service worker state; Show install prompt; Ask notification permission। ছবির জন্য আগে gallery picker থেকে, তারপর Files app থেকে একই ছবি দাও (আসল ছবির size বাইটে জানা থাকলে ঘরে লিখো)।
7. Report ঘর থেকে Copy report করে এই chat-এ পেস্ট করো। তাতে token, session link বা ফাইলের ভেতরের কিছু থাকে না।
8. শেষে Delete spike folders in Drive চাপো।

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
