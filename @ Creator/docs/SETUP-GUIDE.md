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
| `SPIKE_KEY` | Secret | v1.0.0 (অস্থায়ী) | **v1.1.0-এ আর লাগে না, মুছে দাও** (spike পাতা আর Worker route সরানো হয়েছে) |
| `GOOGLE_CLIENT_ID` | Text | v1.1 (আগে spike-এও লেগেছিল) | Google Cloud → OAuth client (শুধু public id)। v1.1.0 থেকে Worker এটা শুধু দরজা পেরোনো ব্যক্তিকে দেয় |
| `SESSION_KEY` | Secret | v1.1 | `node "@ Creator/tools/make-pin-hash.mjs" --new-key` (কমপক্ষে ৩২ অক্ষর; এই মান বদলালে সব session আর proof একসঙ্গে বাতিল হয়) |
| `PIN_PEPPER` | Secret | v1.1 | একই কমান্ডে আলাদা একটা মান (কমপক্ষে ১৬ অক্ষর)। **একবার ঠিক করে আর বদলাবে না**; বদলালে PIN আর path hash আবার বানাতে হবে |
| `ADMIN_PIN_HASH` | Secret | v1.1 | `node "@ Creator/tools/make-pin-hash.mjs"` (নিচের ধাপ ৩) |
| `ADMIN_PATH_HASH` | Secret | v1.1 | একই কমান্ড, তোমার লম্বা গোপন path থেকে |
| `GOOGLE_CLIENT_SECRET` | Secret | v1.2 | Google Cloud → OAuth client |
| `TOKEN_KEY` | Secret | v1.2 | নিজে বানানো random |
| `DEFAULT_FOLDER_ID` | Text | v1.2 | private `.env`-এর `DRIVE_DEFAULT_FOLDER_ID` |
| `PICKER_API_KEY` | Text | v1.2 | Google Cloud → Credentials → API key (নিচের v1.2.0 ধাপ ৩)। Worker এটা শুধু admin-কে দেয় |
| `TIMEZONE` | Text | v1.3 (এখন লাগবে) | `Asia/Dhaka`; প্রতিটি send-এর ফোল্ডারের নামে তারিখ-সময় বসাতে লাগে। না দিলে UTC সময় বসবে |
| `TURNSTILE_SITE_KEY` | Text | v1.3 (বসানো যাবে), v1.4-এ ব্যবহার | Cloudflare → Turnstile → তোমার widget-এর Site key (public, secret না)। Worker এটা sender-এর পাতাকে দেয়; মানটা repo বা zip-এ লেখা নেই (D-17) |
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
6. (v1.1.2 থেকে বাদ, নিচের "v1.1.2" অংশ দেখো) **Cloudflare Workers Builds**: Worker `sendturzo` → Settings → Builds → Connect → GitHub repo `muhtasim-rahman/sendturzo`, branch `main`, root directory `worker`। (Cloudflare-এর GitHub app-কে private repo-র access দিতে হবে।) Dashboard-এ Worker-এর নাম আর `wrangler.toml`-এর `name` এক হতে হবে।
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
5. Cloudflare: Workers Builds যুক্ত (ধাপ ৬)। Worker-এ variable আর secret: `PUBLIC_SITE`, `DB_URL`, `FIREBASE_SERVICE_ACCOUNT`, আর নতুন `GOOGLE_CLIENT_ID`।
6. `PUBLIC_SITE` ঠিক `https://<project-id>.web.app` হতে হবে, শেষে `/` ছাড়া। CI-র Worker smoke test এটা দিয়েই CORS মেলায়।
7. `.firebaserc` লাগে না। Termux-এ `firebase deploy` চালাতে চাইলে `firebase use <project-id>` দিলে যে `.firebaserc` তৈরি হয়, সেটা commit করো না (`.gitignore`-এ যোগ করে নিতে পারো)।
8. তারপর commit আর push। GitHub → Actions-এ চারটা job দেখবে: Gate and tests, Deploy hosting, Deploy database rules, Worker health।

প্রথম run-এ কী দেখলে কী বুঝবে:
- **Deploy hosting সবুজ:** সাইট live, security header ঠিক।
- **Deploy database rules লাল, error-এ 401 বা "Permission denied":** কিছু setup-এ service account দিয়ে Realtime Database rules deploy হয় না। তখন `database/rules.json`-এর লেখা Firebase Console → Realtime Database → Rules-এ বসাও, আর workflow-এর `rules` job-এ `if: false` দাও। Database locked mode-এ আছে, তাই এর মধ্যে কিছু খোলা থাকে না।
- **Worker health লাল:** (v1.1.2 থেকে এই job নেই। Worker নিয়ে এখন কোনো job অপেক্ষা করে না।)
- **Gate লাল:** error-এ ফাইল আর লাইন লেখা থাকবে। আমাকে দিও।

## v1.0.0: spike (শেষ, আর চালাতে হবে না)
Spike-এর ফল `context/CONTEXT-v1.0.md`-এ লেখা আছে। `/spike/` পাতা আর Worker-এর `/spike/*` route v1.1.0-এ সরানো হয়েছে। Drive-এ spike যদি test ফাইল বা ফোল্ডার বানিয়ে থাকে, সেগুলো নিজে মুছে দিতে পারো।

## v1.1.0 শুরুর আগে (push করার **আগে**)
Worker প্রতিটা push-এ নিজে deploy হয়ে যায়। তাই নিচের secret আগে বসাও; নইলে admin দরজা বন্ধ (404) থেকে যাবে। (কিছু বাদ থাকলে Worker log-এ `admin_dark` লাইনে বাদ পড়া variable-এর **নাম** লেখা থাকে, মান না।)
1. Project folder-এ (Termux বা কম্পিউটারে) চালাও:
   - `node "@ Creator/tools/make-pin-hash.mjs" --new-key` **দুবার**। দুটো আলাদা মান পাবে: একটা `SESSION_KEY`, একটা `PIN_PEPPER`। দুটোই তোমার secrets folder-এ (project-এর বাইরে) লিখে রাখো।
   - `node "@ Creator/tools/make-pin-hash.mjs" --new-path` একবার। এটা তোমার গোপন admin path (৪৩ অক্ষর)। secrets folder-এ রাখো। chat-এ দেবে না, কোথাও link করবে না, শুধু তোমার browser-এর bookmark-এ থাকতে পারে।
2. ৬ সংখ্যার একটা PIN ঠিক করো (123456, 111111, 654321-এর মতো সহজ PIN tool মানবে না)। মনে রাখো, কোথাও লিখে chat-এ দেবে না।
3. `node "@ Creator/tools/make-pin-hash.mjs"` চালাও। পর্দায় কিছু দেখা যাবে না; পরপর দাও: `PIN_PEPPER`, PIN (দুবার), গোপন path। শেষে দুটো লাইন ছাপবে: `ADMIN_PIN_HASH=...` আর `ADMIN_PATH_HASH=...`।
4. Cloudflare → Workers & Pages → `sendturzo` → Settings → Variables and Secrets: **Secret** হিসেবে যোগ করো `SESSION_KEY`, `PIN_PEPPER`, `ADMIN_PIN_HASH`, `ADMIN_PATH_HASH`। `GOOGLE_CLIENT_ID` (Text) আছে কি না দেখো।
5. Cloudflare-এর `SPIKE_KEY` secret মুছে দাও।
6. Google Cloud → APIs & Services → Credentials → তোমার OAuth client: Authorized JavaScript origins-এ `https://sendturzo.web.app` আছে কি না দেখো। OAuth consent screen যদি **Testing** অবস্থায় থাকে, তোমার Google account **Test users**-এ থাকতে হবে। পরে আরেকজনকে admin ইনভাইট করলে তার Google account-ও Test users-এ যোগ করতে হবে (অথবা app-কে **In production** করো; শুধু basic sign-in scope থাকলে সাধারণত আলাদা যাচাই লাগে না [যাচাই বাকি])।
7. (ভালো অভ্যাস, দরকার হলে) `FIREBASE_SERVICE_ACCOUNT` এখনো Firebase-এর ডিফল্ট Admin SDK key হলে `sendturzo-worker` (শুধু Realtime Database Admin role) key দিয়ে বদলে নাও।
8. তারপর AI-এর দেওয়া commit message দিয়ে commit আর push করো। GitHub → Actions-এ সব job সবুজ দেখো।

## v1.1.0 deploy-এর পরে: **সবার আগে তুমি নিজে** admin হও
1. ব্রাউজারে খোলো: `https://sendturzo.web.app/<তোমার গোপন path>`। এক মুহূর্ত পরে `/hub/` খুলবে আর Google বোতাম আসবে।
2. Google দিয়ে সাইন-ইন করো, তারপর PIN দাও। "আপনি প্রথম অ্যাডমিন" লেখা দেখলে হয়ে গেছে।
3. দেরি করো না: whitelist খালি থাকলে দরজা আর PIN জানা প্রথম ব্যক্তিই admin হয়ে যায়। দরজা আর PIN তুমি ছাড়া কেউ জানে না, তবু আগে নিজে ঢুকে নাও।
4. না ঢুকলে: Cloudflare Worker-এর log দেখো। `admin_dark` লাইন মানে কোনো secret বাদ আছে। ঢুকে Google বোতাম না এলে বলো, আমি দেখব।
5. এরপর `docs/TESTING.md`-এর ৬ নম্বর অংশের checklist ফোনে চালাও।

## GitHub আর সোর্স কোড নিয়ে (নিরাপত্তা)
- Repo **private** রাখো (D-03)। Private থাকলে Worker, database rules আর `@ Creator/` শুধু তুমি আর যাদের ডেকে নিয়েছ তারাই দেখে।
- GitHub account-এ **2-step verification** চালু রাখো। এটাই সবচেয়ে বড় সুরক্ষা। কাউকে collaborator করবে না।
- Repo → Settings → Code security: **Secret scanning** আর **Push protection** চালু করো (free)।
- Zip বা screenshot যার-তার সঙ্গে শেয়ার করবে না।
- Public করতে চাইলে আগে `docs/SECURITY.md`-এর ৯ নম্বর অংশ পড়ো, আর আমাকে বলো; তখন শুধু `@ Creator` মুছে দিলেই Worker-এর কোড আর docs বেরিয়ে যায় (v1.1.2 থেকে)। Git history থেকেও মুছতে চাইলে আমাকে বলো।

## v1.1.2: Worker এখন নিজে paste করবে (Cloudflare-এর auto-deploy বন্ধ)
### ১. পুরনো ফাইল মুছো (zip কখনো পুরনো ফাইল মোছে না)
Zip খোলার **আগে** project folder-এ (`.git`, `.env` ছোঁবে না) এগুলো মুছে দাও, নইলে CI লাল হবে (gate নিজেই বলবে কোন ফাইল পড়ে আছে):
```
rm -rf worker tests/helpers tools/make-pin-hash.mjs
rm -f tests/tokens.test.mjs tests/lockout.test.mjs tests/limits.test.mjs tests/rtdb.test.mjs tests/google-id-token.test.mjs tests/admin-flow.test.mjs tests/worker.test.mjs
```
তারপর zip-এর সব ফাইল project-এ বসাও।
### ২. Cloudflare থেকে GitHub খুলে ফেলো
1. Cloudflare → Workers & Pages → `sendturzo` → **Settings → Builds** → Git repository → **Disconnect**। Cloudflare-এর নিয়ম অনুযায়ী আগের deployment চলতেই থাকে।
2. (পরিষ্কার রাখতে, ঐচ্ছিক) GitHub → Settings → Applications → Installed GitHub Apps → Cloudflare-এর app → Configure → এই repo-র access সরাও [মেনুর ঠিক নাম যাচাই বাকি]।
3. Worker-এর Settings → Variables and Secrets আগের মতোই থাকে (সেগুলো Worker-এর, Builds-এর নয়)। একবার দেখে নাও।
4. আর কিছু লাগে না। `wrangler.toml` আর `worker` folder repo থেকে সরে গেছে, GitHub Actions-এ Worker-এর কোনো job নেই।
### ৩. প্রতিটি version-এ Worker বদলানো (প্রতিবার)
1. Zip-এ `@ Creator/worker/v<version>/worker.js` ফাইলটা খোলো, পুরোটা কপি করো (Select all, Copy)।
2. Cloudflare → Workers & Pages → `sendturzo` → **Edit code** → আগের কোড সব মুছে paste → **Deploy**।
3. `https://sendturzo.programs-turzo.workers.dev/health` খুলে `version` মিলিয়ে নাও।
4. পুরনো version-এ ফিরতে চাইলে সেই version-এর `worker.js` একইভাবে paste করো। পুরনো সব version ওই folder-এ থাকে, কখনো মোছা হয় না।
5. Edit code বোতাম না এলে বা paste নিলে না: [যাচাই বাকি, প্রথমবার দেখা হবে] আমাকে বলো। বিকল্প হিসেবে `@ Creator/worker/wrangler.toml` আছে (Termux থেকে `wrangler deploy`)।
### ৪. "দরজার path দিলে page not found" হলে কীভাবে দেখবে
1. `https://sendturzo.programs-turzo.workers.dev/health` ব্রাউজারে খোলো। `{"ok":true,...,"version":"..."}` আসলে Worker চলছে, আর version বলে দেয় কোনটা চলছে।
2. `node "@ Creator/tools/check-door.mjs"` চালাও, পর্দায় কিছু না দেখিয়ে গোপন path চাইবে। শেষে সাদা কথায় বলবে দরজা খোলা, বন্ধ, না Worker ভাঙা।
3. ব্রাউজারে সেই পাতায় F12 → Network → `door` নামের request-এ ক্লিক করে Status আর Response দেখো।
4. Cloudflare → Worker → Logs: `door` লাইনে `reason` থাকে: `opened`, `wrong_path`, `bad_shape`, `blocked`। `db_error` বা `unhandled` লাইন মানে Worker ভেতরে ভেঙেছে।
### ৫. Google Cloud: publish আটকে গেলে
- **এখনকার admin sign-in-এর জন্য Publish লাগে না।** Google-এর নিয়মে শুধু name, email আর profile (openid) চাইলে ব্যবহারকারীকে test user তালিকায় থাকতে হয় না, সতর্কবার্তা আসে না, আর authorization ৭ দিনে মরে না।
- **v1.2 (Drive)-এ সমস্যা:** Testing অবস্থায় Drive-এর মতো অন্য scope চাইলে refresh token ৭ দিনে মরে যায়। তখন হয় Publish করতে হবে, নয়তো প্রতি সপ্তাহে Drive আবার সংযুক্ত করতে হবে। Publish আটকালে v1.2-তে আমি "Drive আবার সংযুক্ত করুন" বোতাম রাখব।
- Publish চেষ্টা করতে চাইলে Branding পাতায় logo সরিয়ে শুধু app name আর support email রাখো। Google লিখেছে name আর logo দেখাতে হলেই brand verification লাগে। তবু কিছু মানুষের ক্ষেত্রে Publish বোতাম আটকে থাকে বলে Google-এর community-তে রিপোর্ট আছে, নিশ্চিত সমাধান নেই।

## v1.2 শুরুর আগে
- Google Cloud → Credentials → OAuth client: Redirect URI যোগ করো (`https://sendturzo.programs-turzo.workers.dev/...`, AI সঠিক path বলবে)।
- `GOOGLE_CLIENT_SECRET`, `TOKEN_KEY`, `DEFAULT_FOLDER_ID`, `TIMEZONE` বসাও।
- Credentials → Create → **API key** (Picker-এর জন্য): Application restriction = HTTP referrers (`https://sendturzo.web.app/*`), API restriction = Google Picker API।
- Google Cloud → Library: **Google Picker API** Enable।
- Drive যুক্ত করার সময় Picker দিয়ে `projects/SendTurzo` folder-টা একবার বেছে দিতে হবে।

## v1.2.0: deploy করার ধাপ (এই build-এর জন্য)
### ১. Worker বদলাও (আগের v1.1.2 ধাপ ৩-এর মতোই)
`@ Creator/worker/v1.2.0/worker.js` পুরোটা কপি করে Cloudflare → `sendturzo` → **Edit code** → paste → **Deploy**। তারপর `/health` খুলে `version` যে `1.2.0` দেখাচ্ছে তা মিলিয়ে নাও। **এখনই সব variable না থাকলেও চলবে:** Drive ছাড়া বাকি সব (remembered device, invite sheet) আগের variable দিয়েই চলে; Drive পাতা শুধু বলবে কোন variable নেই।
### ২. Cloudflare variable (Drive চালু করতে)
Workers & Pages → `sendturzo` → Settings → Variables and Secrets:
- `GOOGLE_CLIENT_SECRET` (Secret): Google Cloud → Google Auth Platform → Clients → তোমার web client → Client secret।
- `TOKEN_KEY` (Secret): নিজে বানাও, কমপক্ষে ৩২ অক্ষর: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`। **একবার ঠিক করে বদলাবে না**; বদলালে Drive আবার যুক্ত করতে হবে।
- `PICKER_API_KEY` (Text): ধাপ ৩-এর key।
- `DEFAULT_FOLDER_ID` (Text, ঐচ্ছিক): `projects/SendTurzo` folder-এর id (Drive-এ folder খুলে ঠিকানার শেষ অংশ)।
### ৩. Google Cloud (প্রজেক্ট sendturzo)
1. **APIs & Services → Library**: **Google Drive API** আর **Google Picker API** দুটোই Enable।
2. **Google Auth Platform → Clients → web client → Authorized redirect URIs** → Add: `https://sendturzo.programs-turzo.workers.dev/admin/drive/callback` (হুবহু, শেষে slash ছাড়া)। Save।
3. **Google Auth Platform → Data Access → Add or remove scopes**: `.../auth/drive.file` যোগ করো (non-sensitive scope)। App যদি **Testing** অবস্থায় থাকে, **Audience → Test users**-এ তোমার Drive-এর Gmail যোগ করো। মনে রেখো: Testing-এ Drive-এর token ৭ দিনে মরে; তখন Drive পাতায় **আবার যুক্ত করুন** চাপলেই হবে।
4. **Credentials → Create credentials → API key**: Application restrictions = Websites → `https://sendturzo.web.app/*`; API restrictions = **Google Picker API**। এই key-ই `PICKER_API_KEY`।
### ৪. Site push করো (আগের মতোই git push; Action Hosting deploy করবে)
Zip-এর সব ফাইল project-এ বসাও (কোনো ফাইল মুছতে হবে না, `public/terms` এই build-এ বানানোই হয়নি)।
### ৫. প্রথম চালানো
1. গোপন path খুলে Google আর PIN দিয়ে ঢোকো। PIN পাতায় **"এই ডিভাইস 30 দিন মনে রাখুন"** টিক থাকবে (বন্ধ করতে পারো)।
2. পরের বার শুধু `https://sendturzo.web.app/admin` খুললেই PIN চাইবে। গোপন path আর Google লাগবে না।
3. **Drive** ট্যাব → **Google Drive যুক্ত করুন** → Google-এর পাতায় অনুমতি দিলে panel-এ ফিরে আসবে → **ফোল্ডার বাছুন** (Picker) দিয়ে `projects/SendTurzo` বাছো। Picker না খুললে **নতুন ফোল্ডার বানান** চাপো আর browser console-এর লাল লেখাটা আমাকে দাও।
4. **Links** ট্যাব → **নতুন লিংক**।
### ৬. Google branding verification (Image-এ দেখা তিন সমস্যা)
1. আজই Search Console (search.google.com/search-console) → Add property → **URL prefix** `https://sendturzo.web.app/` → যাচাইয়ের পদ্ধতি **HTML tag** বা **HTML file**। তোমার Cloud project-এর owner Google account দিয়েই করো। Tag বা ফাইলের নাম আমাকে দিও [`web.app` subdomain যাচাই হয় কিনা যাচাই বাকি]। Google লিখেছে যাচাইয়ের পর ২৪ ঘণ্টা অপেক্ষা করতে হয়।
2. Site deploy হলে Google Auth Platform → **Branding**: Application home page = `https://sendturzo.web.app/`, Privacy policy link = `https://sendturzo.web.app/privacy/`। Terms link ফাঁকা রাখো। তারপর **I have fixed the issues**।
3. Home page এখন login ছাড়াই খোলে আর app কী করে লেখা আছে; privacy page একই domain-এ।

## v1.2.1: deploy করার ধাপ (এই build-এর জন্য)
### ১. পুরনো জিনিস হাতে মোছো (zip কিছু মোছে না; gate মনে করিয়ে দেবে)
- `public/hub/` (এখন admin page হলো `public/admin/`)
- `@ Creator/worker/v1.1.1`, `@ Creator/worker/v1.1.2`, `@ Creator/worker/v1.2.0` (এগুলোর ফাইল এখন `@ Creator/worker/history/`-তে)
- `@ Creator/worker/tests`, `@ Creator/worker/tools`, `@ Creator/worker/wrangler.toml` (tests ও tools এখন `@ Creator/tests`, `@ Creator/tools`)
### ২. Worker বদলাও (আগের মতোই, হাতে paste)
`@ Creator/worker/worker.js` খুলে সব কপি করো → Cloudflare dashboard: Workers & Pages → sendturzo → Edit code → সব মুছে paste → Deploy। নতুন কোনো variable লাগবে না। পরে `…/health` খুললে version `1.2.1` আসবে। (এই ফাইলের একই copy আছে `worker/history/worker-v1.2.1.js`-এ।)
### ৩. Site push করো (আগের মতোই git push; Action Hosting deploy করবে)
Admin এখন শুধু `https://sendturzo.web.app/admin/`-এ। প্রথমবার গোপন path দিয়ে ঢুকলে Google step শেষে `/admin/`-এ নামবে। পুরনো `/hub/` আর থাকবে না।
### ৪. Google Search Console (Branding verification-এর "home page is not registered to you" সমস্যা)
1. https://search.google.com/search-console → Add property → **URL prefix** → `https://sendturzo.web.app/`। Cloud project-এর owner Google account (programs.turzo@gmail.com) দিয়ে ঢোকো।
2. Verification method: **HTML file**। ফাইলের নাম `google5dd27a94fc81c504.html` মিলবে (এই build-এই site-এ আছে)। Deploy শেষ হলে **Verify** চাপো।
3. Google Cloud → Google Auth Platform → Branding → "Branding verification issues" → প্রায় ২৪ ঘণ্টা অপেক্ষা করে **I have fixed the issues** → Proceed।
4. noindex-এর সাথে এর বিরোধ নেই: site search-এ আসবে না, শুধু মালিকানা প্রমাণ হবে।
### ৫. প্রথম চালানো
`docs/TESTING.md`-এর "v1.2.1 manual checks" ধরে দেখো। বিশেষ করে ফোনে back button, unsaved form, Archived/Reopen, নতুন folder।
### ৬. Turnstile (কিছু করার নেই এখন)
`TURNSTILE_SECRET` Cloudflare-এ রাখা ঠিক আছে। Site key (public) আলাদা: v1.4-এ লাগবে, তখন private `.env`-এ `TURNSTILE_SITE_KEY` নামে থাকবে, repo-তে না। Secret key আর কোথাও paste কোরো না।

## v1.3.0: deploy করার ধাপ (এই build-এর জন্য)
### ১. Project-এ zip বসাও
তুমি যেভাবে করো: project-এর root-এর সব ফোল্ডার, ফাইল আর সাবফোল্ডার মুছে zip "Extract here"। এই zip-এ **পুরো project** আছে, তাই এবার (আর কখনোই) আলাদা "মোছার তালিকা" নেই।
### ২. Worker বদলাও (হাতে paste, আগের মতোই)
`@ Creator/worker/worker.js` খুলে পুরোটা Cloudflare-এর `sendturzo` Worker-এ paste করে Deploy দাও। এই version-এ Worker-এ নতুন route এসেছে (`/link/pass`, `/send/*`, `/file/*`, `/admin/drive/folders`), তাই এটা বাদ দেওয়া যাবে না।
### ৩. Cloudflare variable
- `TIMEZONE` (Text) = `Asia/Dhaka`। এখন লাগবে: না দিলে ফোল্ডারের নামে UTC সময় বসবে।
- `TURNSTILE_SITE_KEY` (Text, secret না) = তোমার Turnstile site key। ব্যবহার হবে v1.4-এ, এখন বসালে ক্ষতি নেই। একই মান তোমার private `.env`-এও রাখো। (`TURNSTILE_SECRET` আলাদা, Secret হিসেবেই থাকবে।)
### ৪. Site push করো
আগের মতোই `git push`; Action Hosting deploy করবে। এই version-এ `firebase.json` বদলেছে (`trailingSlash:false`, admin path-এর header rule `/admin{,/**}`), তাই CI-র deploy শেষ হওয়া পর্যন্ত অপেক্ষা করো।
### ৫. প্রথম চালানো
`docs/TESTING.md`-এর "v1.3.0 manual checks" ক্রমে করো। গুরুত্বপূর্ণ তিনটি:
1. `/admin` লিখলে address-এ `/` যোগ হবে না। `curl -I https://sendturzo.web.app/admin` → 200, redirect নেই।
2. Drive → Choose folder: Google-এর window পাতার উপরে popup হয়ে আসবে। না এলে ১০ সেকেন্ডে আমাদের নিজের sheet আসবে; তাতে "Blocked: ..." লাইন থাকলে **ওই লাইনটা** আমাকে পাঠাও (CSP-র কোন host আটকাচ্ছে সেটা সেখানেই লেখা)।
3. Picker-এর ভেতরে "Sign in to your Google Account" এলে: তোমার browser-এ যে Google account-এ Drive আছে (`p***@gmail.com`) সেটা signed-in আছে কি না দেখো; অন্য account হলে ওটাতে sign in করো।
### ৬. Google Cloud: "You need additional access" (Branding page)
এটা code-এর সমস্যা না। যে account দিয়ে Cloud Console-এ ঢুকেছ, `sendturzo` project-এ তার কোনো role নেই (লাগে Owner, Editor, বা OAuth Config Editor; screen-এ দেখানো "Support User" চেয়ো না)।
1. Console-এর ডান উপরের avatar দেখো, কোন account-এ আছ। project সম্ভবত অন্য account (যেটা দিয়ে Firebase project বানিয়েছিলে) দিয়ে বানানো; ওটাতে ঢোকো।
2. IAM & Admin → IAM → Grant access → তোমার admin Gmail → role Owner (শুধু branding লাগলে OAuth Config Editor)।
3. Branding page reload করো। (App "In production" না হলে Drive-এর refresh token ৭ দিনে মরে, তাই এটা জরুরি।)

## v1.3 শুরুর আগে
- সম্ভব হলে Turnstile এখনই বানাও (v1.4-এ লাগবে): Cloudflare → Turnstile → Add widget → hostname `sendturzo.web.app`, mode Managed। Site key public, secret key পরে `TURNSTILE_SECRET`।
- তোমার ফোনে বড় (প্রায় ১ GB) একটা ভিডিও আর EXIF-ওয়ালা একটা ছবি test-এর জন্য রাখো।

## v1.4 শুরুর আগে
- `TURNSTILE_SECRET` বসাও। Firebase → Project settings → Cloud Messaging → **Web Push certificates** → Generate key pair (public VAPID key code-এ যাবে)।
- `sendturzo-worker`-এ FCM-এর role যোগ করো (ওপরে দেখো)।
- ফোনে admin PWA install করো (iPhone-এ home screen-এ যোগ না করলে push আসে না)।

## v1.5 শুরুর আগে
- কিছু নয়। শুধু বিভিন্ন ফোনে আর browser-এ চূড়ান্ত test করার জন্য সময় রাখো।

## v1.3.1: deploy করার ধাপ
1. আগের মতোই project root খালি করে এই zip "Extract here" করুন। এতে পুরো project আছে।
2. `@ Creator/worker/worker.js` পুরোটা Cloudflare-এর `sendturzo` Worker-এ paste করে Deploy দিন। না দিলে note বন্ধ করার option আর row update কাজ করবে না।
3. নতুন কোনো Cloudflare variable বা `.env` value লাগবে না।
4. `git push` করুন। `firebase.json` বদলেছে, তাই CI-র deploy শেষ হওয়া পর্যন্ত অপেক্ষা করুন।
5. পুরোনো পাতা cache-এ থাকলে একবার reload দিন।

### Google branding ("home page is not registered to you")
- Search Console-এ `https://sendturzo.web.app/` যে account verify করেছে, সেই account-কে Cloud project `sendturzo`-র Owner বা Editor হতে হবে (IAM page-এ দেখুন)।
- Verify করার 24 ঘণ্টা পর Branding → "I have fixed the issues" → Proceed।
- App "In production" আছে। Upload এই verification-এর উপর নির্ভর করে না। সাবধানতা হিসেবে Drive tab থেকে একবার reconnect করুন।

## v1.3.2: deploy করার ধাপ
1. আগের মতোই project root খালি করে (`.git` রেখে) এই zip extract করুন। খালি না করলে হাতে delete করতে হবে: root-এর `tests/`, root-এর `tools/`, আর `public/js/pages/send-ready.js`। থেকে গেলে gate fail করবে।
2. `@ Creator/worker/worker.js` পুরোটা Cloudflare-এর `sendturzo` Worker-এ paste করে Deploy দিন (push-এর আগে)।
3. ঐচ্ছিক, Cloudflare → Worker → Settings → Variables and Secrets:
   - `CONTACT_EMAIL` (Text): sender যে email-এ error report পাঠাবে। না দিলে Copy আর contact page button থাকবে।
   - `ADMIN_PATH` (**Secret**): গোপন admin address-এর শেষ অংশটুকু (পুরো URL না)। দিলে invite sheet-এ address দেখাবে।
   - `ADMIN_EMAILS` (Text): এই address গুলো সবসময় admin হতে পারবে (allow-list ভুল হলে ফেরার রাস্তা)।
4. `git add -A` দিয়ে সব বদল (delete সহ) নিয়ে commit করে `git push` করুন।
5. Allow-list ব্যবহার করতে চাইলে আগে একবার Account → "Sign out of all devices" দিয়ে Google দিয়ে আবার sign in করুন।
6. দ্বিতীয় Google account: Drive tab → "Add a Google account"।

## v1.3.3: deploy করার ধাপ
1. Project root খালি করে (`.git` রেখে) এই zip extract করুন। খালি না করলে `public/vendor/flatpickr` folder হাতে delete করুন, না হলে gate fail করবে।
2. `@ Creator/worker/worker.js` পুরোটা Cloudflare-এর `sendturzo` Worker-এ paste করে Deploy দিন (push-এর আগে)।
3. নতুন কোনো variable লাগবে না। ঐচ্ছিক `DRIVE_ANY_ACCOUNT` = `true` দিলে admin ছাড়া অন্য Google account-ও Drive হিসেবে যোগ করা যাবে।
4. `git add -A`, commit, `git push`।
5. নিজের profile photo দেখতে: Account → "Sign out of all devices", তারপর Google দিয়ে আবার sign in।

আগের data: list-এ email থাকলে allow-list চালু থাকবে। সব পুরোনো link-এ ঘণ্টায় 10টা send-এর limit বসবে (link edit করে বদলানো যায়)। আগে দেওয়া passcode দেখা যাবে না, নতুন করে দিলে যাবে। আগে যোগ করা Drive account থেকেই যাবে।

## v1.3.4: deploy করার ধাপ
1. Project root-এ (`.git` রেখে) এই zip extract করুন। এই version-এ কোনো file delete করতে হবে না।
2. `@ Creator/worker/worker.js` পুরোটা Cloudflare-এর `sendturzo` Worker-এ paste করে **Deploy** দিন (push-এর আগে; নতুন site নতুন route চায়)।
3. নতুন কোনো variable লাগবে না। `DRIVE_ANY_ACCOUNT` আর পড়া হয় না, থাকলে মুছে দিতে পারেন। Direct invite link দেখাতে `ADMIN_PATH` থাকতে হবে।
4. `git add -A`, commit, `git push`।

যাচাই করুন: invite বানিয়ে direct link অন্য browser-এ খুলুন; একটা link-এর QR আসল phone দিয়ে scan করুন (কয়েকটা theme); WhatsApp, Messenger, Gmail button; sender page-এ files sheet drag আর back; send শেষে Install card।

## v1.4.0: deploy করার ধাপ
1. আগের মতোই project root খালি করে এই zip "Extract here" করুন।
2. `@ Creator/worker/worker.js` পুরোটা Cloudflare-এর `sendturzo` Worker-এ paste করে **Deploy** দিন (push-এর আগে; নতুন site নতুন route চায়)।
3. নতুন কোনো variable বা `.env` value লাগবে না। Drive-এর আগের `default-send` folder যেমন আছে থাকবে।
4. `git add -A`, commit, `git push`। `firebase.json` বদলেছে, তাই CI-র deploy শেষ হওয়া পর্যন্ত অপেক্ষা করুন, তারপর একবার reload দিন।

## v1.4.1 শুরুর আগে
- `TURNSTILE_SECRET` Cloudflare-এ আছে কিনা দেখে নিন।
- Push-এর জন্য kickoff brief-এ সাধারণ Web Push অনুমোদন করলে ওপরের FCM ধাপ লাগবে না; তখন দুটো VAPID key Cloudflare-এ বসাতে হবে (build-এর সময় বানানোর tool ও ধাপ দেওয়া হবে)।

## v1.4.1: deploy করার ধাপ
1. আগের মতোই project root খালি করে এই zip "Extract here" করুন।
2. `@ Creator/worker/worker.js` পুরোটা Cloudflare-এর `sendturzo` Worker-এ paste করে **Deploy** দিন (push-এর আগে; নতুন site নতুন route চায়)।
3. **Cron Trigger বসান** (মাঝপথে বন্ধ হওয়া send-এর notification এটা থেকে আসে):
   Cloudflare → **Workers & Pages** → `sendturzo` → **Settings** → **Triggers** → **Cron Triggers** → **Add** → `*/10 * * * *` → Save.
   চালু হতে 15 মিনিট পর্যন্ত লাগতে পারে। Worker আবার paste করলে এটা মুছে যায় না।
4. **Turnstile দেখে নিন:** Worker-এর Variables-এ `TURNSTILE_SITE_KEY` (Text) আর `TURNSTILE_SECRET` (Secret) দুটোই থাকতে হবে। Cloudflare → Turnstile → আপনার widget → **Hostnames**-এ `sendturzo.web.app` থাকতে হবে। দুটোর একটা না থাকলে Turnstile চাওয়া হবে না (শুধু ভুল চেষ্টার lock থাকবে)।
5. `git add -A`, commit, `git push`। `firebase.json` বদলেছে (`/` আর `/send`-এর CSP), তাই CI শেষ হওয়া পর্যন্ত অপেক্ষা করে একবার reload দিন।
6. Phone-এ: `/admin` খুলে "Remember this device" দিয়ে sign in → **Account** → **Notify this device** চালু → **Send a test**.

## VAPID_PUBLIC_KEY আর VAPID_PRIVATE_KEY (ঐচ্ছিক)
- **কিছু না করলেও notification চলবে।** Worker প্রথমবার নিজেই দুটো key বানায়, private key `TOKEN_KEY` দিয়ে বন্ধ করে database-এ রাখে। শর্ত: `TOKEN_KEY` আগে থেকে বসানো থাকতে হবে (Drive-এর জন্য বসানোই আছে)।
- নিজের key বসাতে চাইলে Termux-এ project folder থেকে:
  ```
  node "@ Creator/tools/make-vapid.mjs"
  ```
  দুটো লাইন আসবে। Cloudflare → Worker `sendturzo` → **Settings** → **Variables and Secrets** → **Add**:
  - `VAPID_PUBLIC_KEY` → Type **Text** → প্রথম লাইনের `=`-এর পরের অংশ
  - `VAPID_PRIVATE_KEY` → Type **Secret** → দ্বিতীয় লাইনের `=`-এর পরের অংশ
  তারপর **Deploy**। Private key কোথাও save, commit বা chat-এ দেবেন না।
- Key বদলালে প্রতিটা device-এ notification একবার off করে আবার on করুন।
- উপরের "v1.4 শুরুর আগে" অংশের FCM/Cloud Messaging ধাপ **আর লাগবে না** (সাধারণ Web Push নেওয়া হয়েছে)।
