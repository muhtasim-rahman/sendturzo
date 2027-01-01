#!/usr/bin/env node
/*
 * Purpose: the SendTurzo gate. Walks the repo and applies the rules in tools/gate/rules.mjs:
 *   syntax, JSON validity, emojis, forbidden APIs, secret patterns, private .env values, header comments,
 *   file size, inline HTML, i18n parity, version consistency, firebase.json headers and CSP, deny-all rules.
 * Added: v1.0.0
 * Notes: v1.1.0 added the third-party path rule and the API base check; v1.2.1 moved the Worker tests and tools to `@ Creator/tests/` and
 *   `@ Creator/tools/`, put the latest Worker at `worker/worker.js` with a copy in `worker/history/`, and added the null-insert and
 *   admin-string checks; v1.1.2 moved the Worker into `@ Creator/worker/` and made the
 *   gate check that the stored single-file Worker equals a fresh bundle. Node built-ins only (R1). Run `node "@ Creator/tools/check.mjs"` (add --tests to also run `node --test`, which finds the tests under @ Creator/tests/ by itself).
 *   v1.3.2: the gate and every test moved into `@ Creator/` (the owner's wish: nothing but the product at the root). The deploy workflow runs
 *   them only when that folder is there, so the site still deploys without it (D-18).
 *   Exit code 1 when any FAIL is printed; WARN never fails the gate.
 */
import fs from 'node:fs';
import os from 'node:os';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as R from './gate/rules.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'); // v1.3.2: this file lives in @ Creator/tools/
const SKIP_DIRS = new Set(['.git', 'node_modules', '@ Versions', '@ TEST', '.temp_files', '.wrangler', '.firebase']);
const TEXT_EXT = new Set(['.js', '.mjs', '.css', '.html', '.json', '.webmanifest', '.md', '.txt', '.yml', '.yaml', '.toml', '.sh', '.svg']);
const TEXT_NAMES = new Set(['.gitignore', '.env.example']);
const CODE_EXT = new Set(['.js', '.mjs', '.css', '.html', '.sh', '.yml', '.yaml', '.toml']);
const CREATOR = '@ Creator';
const WORKER_SRC = `${CREATOR}/worker/src`;

/** Files allowed to touch browser storage or the console. theme-boot.js reads the saved theme before first paint (no flash). */
const ALLOW = {
  storage: new Set(['public/js/core/store.js', 'public/js/core/theme-boot.js']),
  logging: new Set(['public/js/core/log.js', `${WORKER_SRC}/log.js`]),
};

const findings = [];
const add = (level, file, line, msg) => findings.push({ level, file, line, msg });
const fail = (file, line, msg) => add('FAIL', file, line, msg);
const warn = (file, line, msg) => add('WARN', file, line, msg);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name), out);
    } else if (entry.isFile()) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

const rel = (abs) => path.relative(ROOT, abs).split(path.sep).join('/');
const isText = (abs) => TEXT_EXT.has(path.extname(abs).toLowerCase()) || TEXT_NAMES.has(path.basename(abs));
const readJson = (relPath) => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, relPath), 'utf8')); } catch { return null; }
};

/* ---------- private .env values (D-17) ---------- */

function loadPrivateValues() {
  const values = [];
  for (const name of fs.readdirSync(ROOT)) {
    if (name === '.env.example' || !(name === '.env' || name.endsWith('.env') || name.startsWith('.env.'))) continue;
    values.push(...R.privateValuesFrom(R.parseEnv(fs.readFileSync(path.join(ROOT, name), 'utf8'))));
  }
  return values;
}

/* ---------- per-file checks ---------- */

function syntaxCheck(abs, relPath) {
  const tmp = path.join(os.tmpdir(), `st-check-${process.pid}-${Math.random().toString(36).slice(2)}.mjs`);
  fs.copyFileSync(abs, tmp);
  const res = spawnSync(process.execPath, ['--check', tmp], { encoding: 'utf8' });
  fs.rmSync(tmp, { force: true });
  if (res.status !== 0) {
    const first = (res.stderr || '').split('\n').find((l) => /Error/.test(l)) || 'syntax error';
    fail(relPath, 0, `syntax: ${first.trim()}`);
  }
}

const VENDOR = 'public/vendor/';

function checkFile(abs, privateValues) {
  const relPath = rel(abs);
  const ext = path.extname(abs).toLowerCase();
  if (relPath.startsWith(VENDOR)) return; // other people's code: checked byte for byte against the manifest instead (checkVendor)
  if (!isText(abs)) return;
  const text = fs.readFileSync(abs, 'utf8');
  const inSite = relPath.startsWith('public/');
  const inWorker = relPath.startsWith(`${WORKER_SRC}/`);
  const inBundle = relPath === `${CREATOR}/worker/worker.js` || /^@ Creator\/worker\/history\/worker-v\d+\.\d+\.\d+\.js$/.test(relPath); // generated; only the syntax is checked
  const inTools = relPath.startsWith(`${CREATOR}/tests/`) || relPath.startsWith(`${CREATOR}/tools/`);
  // v1.2.1: Google's site-verification file must stay byte for byte what Google gave, so it cannot carry a header comment or the page meta tags.
  if (R.isVerificationFile(relPath)) {
    const problem = R.checkVerificationFile(text, relPath);
    if (problem) fail(relPath, 1, problem);
    return;
  }

  for (const h of R.findEmoji(text)) fail(relPath, h.line, `emoji ${h.found} (R5)`);
  for (const h of R.findSecrets(text)) fail(relPath, h.line, `secret pattern: ${h.rule} (R3, R4)`);
  for (const h of R.findPrivateValues(text, privateValues)) fail(relPath, h.line, `${h.rule} (D-17)`);

  if (ext === '.json' || ext === '.webmanifest') {
    try { JSON.parse(text); } catch (e) { fail(relPath, 0, `invalid JSON: ${e.message}`); }
  }

  const governed = inSite || inWorker || inTools || relPath.startsWith('.github/');
  if (governed && CODE_EXT.has(ext)) {
    const header = R.checkHeader(text, relPath);
    if (header) fail(relPath, 1, header);
    const lines = text.split('\n').length;
    const verdict = R.sizeVerdict(lines);
    if (verdict === 'fail') fail(relPath, 0, `${lines} lines, hard limit ${R.HARD_LINES} (R2)`);
    else if (verdict === 'warn') warn(relPath, 0, `${lines} lines, soft limit ${R.SOFT_LINES} (R2)`);
  }

  const isJs = ext === '.js' || ext === '.mjs';
  if (isJs && (inSite || inWorker || inTools || inBundle)) syntaxCheck(abs, relPath);
  if (isJs && (inSite || inWorker)) {
    for (const h of R.findForbiddenApis(text, relPath, ALLOW)) fail(relPath, h.line, h.rule);
  }
  if (isJs && inSite && relPath !== 'public/js/core/ui.js') {
    for (const h of R.findNullInserts(text)) fail(relPath, h.line, h.rule);
  }
  if (inSite && ext === '.html') {
    for (const h of R.checkHtml(text)) fail(relPath, h.line, h.rule);
  }
}

/* ---------- repo-level checks ---------- */

/** v1.3.1: third-party files are pinned: every file under public/vendor/ must be listed in its manifest with the same SHA-256. */
function checkVendor(files) {
  const manifest = readJson(`${VENDOR}manifest.json`);
  const found = files.map(rel).filter((f) => f.startsWith(VENDOR) && f !== `${VENDOR}manifest.json`);
  if (!manifest) return found.length ? fail(VENDOR, 0, 'manifest.json is missing') : undefined;
  for (const file of found) {
    const expected = manifest.files[file.slice(VENDOR.length)];
    if (!expected) fail(file, 0, 'not listed in public/vendor/manifest.json');
    else if (createHash('sha256').update(fs.readFileSync(path.join(ROOT, file))).digest('hex') !== expected) fail(file, 0, 'differs from the pinned copy in manifest.json');
  }
  for (const name of Object.keys(manifest.files)) if (!found.includes(VENDOR + name)) fail(`${VENDOR}${name}`, 0, 'listed in the manifest but missing');
}

function checkI18n() {
  const en = readJson('public/i18n/en.json');
  const bn = readJson('public/i18n/bn.json');
  if (!en || !bn) return fail('public/i18n', 0, 'en.json and bn.json must both exist and be valid JSON (R2)');
  const diff = R.compareI18n(en, bn);
  for (const k of diff.onlyEn) fail('public/i18n/bn.json', 0, `missing key ${k}`);
  for (const k of diff.onlyBn) fail('public/i18n/en.json', 0, `missing key ${k}`);
  for (const k of diff.placeholderMismatch) fail('public/i18n', 0, `placeholders differ for ${k}`);
}

/** v1.2.1: the admin panel is English only. Its strings live in admin-en.json; every literal key the admin code asks for must exist there. */
function checkAdminStrings(files) {
  const admin = readJson('public/i18n/admin-en.json');
  if (!admin) return fail('public/i18n/admin-en.json', 0, 'missing or invalid JSON (admin strings, English only)');
  const en = readJson('public/i18n/en.json') || {};
  for (const top of ['admin', 'hub']) {
    if (en[top] !== undefined) fail('public/i18n/en.json', 0, `"${top}" belongs in admin-en.json, not in the sender strings`);
  }
  const known = R.flattenStrings(admin);
  for (const abs of files) {
    const relPath = rel(abs);
    if (!relPath.startsWith('public/js/') || !relPath.endsWith('.js')) continue;
    for (const h of R.findStringKeys(fs.readFileSync(abs, 'utf8'))) {
      if (!known.has(h.key)) fail(relPath, h.line, `string key ${h.key} is not in admin-en.json`);
    }
  }
}

/** Files the v1.1.2 layout moved into `@ Creator/worker/`. If a zip was unpacked over an old checkout they stay behind and break CI. */
const LEFTOVERS_V121 = [
  ['public/hub', 'the admin page is /admin/ since v1.2.1'],
  [`${CREATOR}/worker/tests`, 'the Worker tests moved to "@ Creator/tests/" in v1.2.1'],
  [`${CREATOR}/worker/tools`, 'the Worker tools moved to "@ Creator/tools/" in v1.2.1'],
  [`${CREATOR}/worker/wrangler.toml`, 'the Worker is pasted into the Cloudflare dashboard; wrangler.toml was removed in v1.2.1'],
  [`${CREATOR}/worker/v1.1.1`, 'old Worker files live in "@ Creator/worker/history/" since v1.2.1'],
  [`${CREATOR}/worker/v1.1.2`, 'old Worker files live in "@ Creator/worker/history/" since v1.2.1'],
  [`${CREATOR}/worker/v1.2.0`, 'old Worker files live in "@ Creator/worker/history/" since v1.2.1'],
  ['tools', 'the gate and the other tools moved to "@ Creator/tools/" in v1.3.2'],
  ['tests', 'the site tests moved to "@ Creator/tests/site/" in v1.3.2'],
  ['public/vendor/flatpickr', 'the date popup uses public/vendor/vanilla-calendar since v1.3.3'],
];
const LEFTOVERS = [
  'worker', 'tests/helpers', 'tools/make-pin-hash.mjs', 'tests/tokens.test.mjs', 'tests/lockout.test.mjs', 'tests/limits.test.mjs',
  'tests/rtdb.test.mjs', 'tests/google-id-token.test.mjs', 'tests/admin-flow.test.mjs', 'tests/worker.test.mjs',
];
function checkLeftovers() {
  for (const [item, why] of LEFTOVERS_V121) {
    if (fs.existsSync(path.join(ROOT, item))) fail(item, 0, `left over from an older version: ${why}. Delete it (a zip never deletes old files)`);
  }
  for (const item of LEFTOVERS) {
    if (fs.existsSync(path.join(ROOT, item))) fail(item, 0, 'left over from v1.1.1: it moved into "@ Creator/worker/" in v1.1.2. Delete it (a zip never deletes old files)');
  }
}

async function checkVersions() {
  const app = readJson('public/app.json');
  if (!app || !/^\d+\.\d+\.\d+$/.test(app.version || '')) return fail('public/app.json', 0, 'missing or invalid "version"');
  const sw = fs.existsSync(path.join(ROOT, 'public/sw.js')) ? R.swVersion(fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8')) : null;
  const workerVersionFile = path.join(ROOT, WORKER_SRC, 'version.js');
  if (sw !== app.version) fail('public/sw.js', 0, `VERSION ${sw} does not match app.json ${app.version} (R10)`);
  // v1.4.1: the version the pages show.
  const shownFile = path.join(ROOT, 'public/js/core/version.js');
  const shown = fs.existsSync(shownFile) ? /VERSION\s*=\s*'([^']+)'/.exec(fs.readFileSync(shownFile, 'utf8'))?.[1] : null;
  if (shown !== app.version) fail('public/js/core/version.js', 0, `VERSION ${shown} does not match app.json ${app.version} (R10)`);
  if (fs.existsSync(workerVersionFile)) {
    const wk = R.workerVersion(fs.readFileSync(workerVersionFile, 'utf8'));
    if (wk !== app.version) fail(`${WORKER_SRC}/version.js`, 0, `VERSION ${wk} does not match app.json ${app.version} (R10)`);
    await checkWorkerBundle(app.version);
  }

  const creator = path.join(ROOT, CREATOR);
  if (!fs.existsSync(creator)) return;
  const commitsDir = path.join(creator, 'commits');
  const commitFiles = fs.existsSync(commitsDir) ? walk(commitsDir).map((f) => path.basename(f)) : [];
  const commit = R.latestCommitVersion(commitFiles);
  if (commit !== app.version) fail(`${CREATOR}/commits`, 0, `latest commit file is ${commit}, app.json is ${app.version} (R10)`);
  const ctxDir = path.join(creator, 'context');
  const ctxFiles = fs.existsSync(ctxDir) ? fs.readdirSync(ctxDir).filter((f) => /^CONTEXT-v\d+\.\d+\.md$/.test(f)).sort() : [];
  const latest = ctxFiles.at(-1);
  const ctx = latest ? R.latestContextVersion(fs.readFileSync(path.join(ctxDir, latest), 'utf8')) : null;
  if (ctx !== app.version) fail(`${CREATOR}/context/${latest || ''}`, 0, `latest context entry is ${ctx}, app.json is ${app.version} (R10)`);
}

/** The single-file Worker (`worker/worker.js`) and its history copy for the current version must exist and equal a fresh bundle of the source. */
async function checkWorkerBundle(version) {
  const latest = path.join(ROOT, CREATOR, 'worker', 'worker.js');
  const copy = path.join(ROOT, CREATOR, 'worker', 'history', `worker-v${version}.js`);
  const tool = path.join(ROOT, CREATOR, 'tools', 'bundle.mjs');
  if (!fs.existsSync(tool)) return fail(`${CREATOR}/tools/bundle.mjs`, 0, 'missing');
  try {
    const { buildBundle } = await import(pathToFileURL(tool).href);
    const fresh = buildBundle(path.join(ROOT, WORKER_SRC)).code;
    for (const stored of [latest, copy]) {
      if (!fs.existsSync(stored)) fail(rel(stored), 0, 'missing: run node "@ Creator/tools/bundle.mjs"');
      else if (fs.readFileSync(stored, 'utf8') !== fresh) fail(rel(stored), 0, 'out of date: it differs from a fresh bundle of the source. Run node "@ Creator/tools/bundle.mjs"');
    }
    const history = path.join(ROOT, CREATOR, 'worker', 'history');
    for (const name of fs.existsSync(history) ? fs.readdirSync(history) : []) {
      const file = path.join(history, name);
      const head = fs.readFileSync(file, 'utf8').slice(0, 200);
      const named = /^worker-v(\d+\.\d+\.\d+)\.js$/.exec(name)?.[1];
      if (!named) fail(rel(file), 0, 'history files are named worker-vX.Y.Z.js');
      else if (!head.includes(`version ${named}`)) fail(rel(file), 0, `its first lines do not say version ${named}`);
    }
  } catch (error) {
    fail(rel(latest), 0, `bundle check could not run: ${error.message}`);
  }
}

function checkFirebase() {
  const fb = readJson('firebase.json');
  if (!fb) return fail('firebase.json', 0, 'missing or invalid JSON');
  const hosting = fb.hosting;
  if (!hosting || hosting.public !== 'public') fail('firebase.json', 0, 'hosting.public must be "public"');
  const app = readJson('public/app.json');
  const apiOrigin = app && app.api ? new URL(app.api).origin : null;
  const rules = hosting && Array.isArray(hosting.headers) ? hosting.headers : [];
  for (const issue of R.checkHostingHeaders(rules)) fail('firebase.json', 0, issue);
  for (const issue of R.checkThirdPartyPaths(rules, apiOrigin)) fail('firebase.json', 0, issue);
  for (const rule of rules) {
    for (const h of rule.headers || []) {
      if (h.key.toLowerCase() === 'content-security-policy') {
        for (const issue of R.checkCsp(h.value, apiOrigin, { styleInline: R.INLINE_STYLE_PATHS.includes(rule.source) })) fail('firebase.json', 0, `${rule.source}: ${issue}`);
      }
    }
  }
  const dbRules = fb.database && fb.database.rules;
  if (!dbRules) return fail('firebase.json', 0, 'database.rules is not set');
  const rulesJson = readJson(dbRules);
  if (!rulesJson) return fail(dbRules, 0, 'missing or invalid JSON');
  const verdict = R.checkRulesJson(rulesJson);
  if (verdict) fail(dbRules, 0, verdict);
}

function checkApiBase() {
  const app = readJson('public/app.json');
  const file = path.join(ROOT, 'public/js/core/api.js');
  if (!app || !fs.existsSync(file)) return;
  const base = R.apiBaseOf(fs.readFileSync(file, 'utf8'));
  if (base !== app.api) fail('public/js/core/api.js', 0, `API_BASE ${base} does not match app.json api ${app.api} (D-17)`);
}

function checkGitignore() {
  const file = path.join(ROOT, '.gitignore');
  if (!fs.existsSync(file)) return fail('.gitignore', 0, 'missing');
  const lines = new Set(fs.readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.trim()));
  for (const needed of ['.env', '*.env', '!.env.example', '*.zip', 'node_modules/', '@ Versions/']) {
    if (!lines.has(needed)) fail('.gitignore', 0, `must contain "${needed}"`);
  }
}

/* ---------- run ---------- */

const privateValues = loadPrivateValues();
for (const abs of walk(ROOT)) checkFile(abs, privateValues);
checkVendor(walk(ROOT));
checkI18n();
checkAdminStrings(walk(ROOT));
checkLeftovers();
await checkVersions();
checkFirebase();
checkApiBase();
checkGitignore();

const fails = findings.filter((f) => f.level === 'FAIL');
const warns = findings.filter((f) => f.level === 'WARN');
for (const f of findings) console.log(`${f.level} ${f.file}${f.line ? ':' + f.line : ''}  ${f.msg}`);
if (!fs.existsSync(path.join(ROOT, CREATOR))) console.log(`NOTE ${CREATOR} is absent: the commit-file, context, Worker and bundle checks were skipped (D-18).`);
console.log(`\nGate: ${fails.length} fail, ${warns.length} warn, ${privateValues.length} private .env value(s) matched against the tree.`);

let code = fails.length ? 1 : 0;
if (process.argv.includes('--tests') && code === 0) {
  const res = spawnSync(process.execPath, ['--test'], { cwd: ROOT, stdio: 'inherit' });
  code = res.status ?? 1;
}
process.exit(code);
