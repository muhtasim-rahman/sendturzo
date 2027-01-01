/*
 * Purpose: pure rule functions behind the SendTurzo gate (tools/check.mjs). No file or network access,
 *   so tests/gate-rules.test.mjs can call each rule with plain strings.
 * Added: v1.0.0
 * Notes: Node built-ins only (rule R1). Rules come from RULES.md R2, R3, R4, R8, R9, R10. v1.1.0 added the third-party
 *   path rule (D-22) and the API base check.
 */

export const SOFT_LINES = 500;
export const HARD_LINES = 800;

/** Hosts a page may load scripts from (RULES R1). Compared by origin. */
export const ALLOWED_SCRIPT_ORIGINS = [
  'https://accounts.google.com',
  'https://challenges.cloudflare.com',
  'https://www.gstatic.com',
  'https://apis.google.com',
];

export function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

/** Blank out comments but keep line numbers, so API scans do not trip over prose. */
export function stripJsComments(text) {
  const blank = (m) => m.replace(/[^\n]/g, ' ');
  return text.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/^[ \t]*\/\/.*$/gm, blank);
}

/* ---------- emoji (R5) ---------- */

const EMOJI_RE = /\p{Emoji_Presentation}|\p{Emoji}\uFE0F/gu;

export function findEmoji(text) {
  const hits = [];
  for (const m of text.matchAll(EMOJI_RE)) hits.push({ line: lineOf(text, m.index), found: m[0] });
  return hits;
}

/* ---------- secrets and private values (R3, R4, D-17) ---------- */

const SECRET_PATTERNS = [
  ['Google API key', /AIza[0-9A-Za-z_-]{35}/],
  ['private key block', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['service account JSON', /"type"\s*:\s*"service_account"/],
  ['private_key field', /"private_key"\s*:/],
  ['Google access token', /ya29\.[0-9A-Za-z_-]{20,}/],
  ['Google refresh token', /\b1\/\/[0-9A-Za-z_-]{30,}/],
  ['Google OAuth client secret', /GOCSPX-[0-9A-Za-z_-]{20,}/],
  ['GitHub token', /\bgh[pousr]_[0-9A-Za-z]{30,}|github_pat_[0-9A-Za-z_]{30,}/],
  ['Slack token', /\bxox[baprs]-[0-9A-Za-z-]{10,}/],
  ['Firebase app id', /\b1:\d{8,}:web:[0-9a-f]{12,}\b/],
];

export function findSecrets(text) {
  const hits = [];
  for (const [name, re] of SECRET_PATTERNS) {
    const m = re.exec(text);
    if (m) hits.push({ line: lineOf(text, m.index), rule: name });
  }
  return hits;
}

/** Parse `KEY=VALUE` lines of a private .env file. Comments and blank lines are ignored. */
export function parseEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[line.slice(0, eq).trim()] = value;
  }
  return out;
}

/** Keys whose values may legitimately appear in code or docs (public by nature, or too generic to match). */
export const ENV_KEYS_ALLOWED_IN_REPO = new Set([
  'WORKER_URL', 'PUBLIC_SITE', 'FIREBASE_PROJECT_ID', 'DRIVE_DEFAULT_FOLDER_PATH', 'DRIVE_STORAGE_NOTE',
]);

/** Private values worth matching: long enough to be specific, not on the allowed list, not a placeholder. */
export function privateValuesFrom(env) {
  const out = [];
  for (const [key, value] of Object.entries(env)) {
    if (ENV_KEYS_ALLOWED_IN_REPO.has(key)) continue;
    if (value.length < 12 || /^<.*>$/.test(value)) continue;
    out.push({ key, value });
  }
  return out;
}

export function findPrivateValues(text, privateValues) {
  const hits = [];
  for (const { key, value } of privateValues) {
    const at = text.indexOf(value);
    if (at !== -1) hits.push({ line: lineOf(text, at), rule: `value of ${key} from the private .env` });
  }
  return hits;
}

/* ---------- forbidden APIs (R3) ---------- */

const DOM_RULES = [
  ['innerHTML', /\.innerHTML\b/],
  ['outerHTML', /\.outerHTML\b/],
  ['insertAdjacentHTML', /insertAdjacentHTML\s*\(/],
  ['document.write', /document\.write(?:ln)?\s*\(/],
  ['eval', /(?:^|[^.\w$])eval\s*\(/],
  ['new Function', /new\s+Function\s*\(/],
  ['string timer', /\bset(?:Timeout|Interval)\s*\(\s*['"`]/],
];
const STORAGE_RE = /\b(?:localStorage|sessionStorage|indexedDB)\b/;
const CONSOLE_RE = /\bconsole\s*\./;

/**
 * @param {string} text source code
 * @param {string} relPath path from the repo root, with forward slashes
 * @param {{storage: Set<string>, logging: Set<string>}} allow files that may use browser storage or console
 */
/**
 * Native append()/prepend()/replaceChildren()/before()/after() turn a null, undefined or false argument into the visible text
 * "null", "undefined" or "false" (the v1.2.0 "null" bug). Use fill()/add() from core/ui.js, which skip them. Flags an argument that
 * has `? null :` or ends in `: null`, `: undefined`, `: false` (a ternary), holds a top-level `&&`, or is a bare null/undefined/false.
 * @returns {Array<{line: number, rule: string}>}
 */
export function findNullInserts(text) {
  const out = [];
  const code = blankStrings(stripJsComments(text));
  const re = /\.(append|prepend|replaceChildren|before|after)\(/g;
  let m;
  while ((m = re.exec(code))) {
    let i = m.index + m[0].length;
    let depth = 0;
    let quote = '';
    let arg = '';
    const args = [];
    for (; i < code.length; i++) {
      const c = code[i];
      if (quote) {
        arg += c;
        if (c === '\\') { arg += code[++i] || ''; continue; }
        if (c === quote) quote = '';
        continue;
      }
      if (c === "'" || c === '"' || c === '`') { quote = c; arg += c; continue; }
      if ('([{'.includes(c)) depth++;
      if (')]}'.includes(c)) {
        if (depth === 0) break;
        depth--;
      }
      if (c === ',' && depth === 0) { args.push(arg); arg = ''; continue; }
      arg += c;
    }
    args.push(arg);
    for (const raw of args) {
      const a = raw.trim();
      if (!a) continue;
      const bare = /^(null|undefined|false)$/.test(a);
      const top = topLevel(a);
      const ternary = /\?\s*(null|undefined|false)\s*:/.test(top) || /\?[\s\S]*:\s*(null|undefined|false)$/.test(top);
      const and = /&&/.test(top);
      if (bare || ternary || and) out.push({ line: lineOf(code, m.index), rule: `${m[1]}() can write the text "null" (use fill()/add() from core/ui.js)` });
    }
  }
  return out;
}

/** Same text with the inside of every string, template literal and trailing // comment replaced by spaces (newlines kept), so code-like text there is ignored. */
function blankStrings(text) {
  let out = '';
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\') { out += '  '; i++; continue; }
      if (c === quote) { quote = ''; out += c; continue; }
      out += c === '\n' ? '\n' : ' ';
      continue;
    }
    if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') { out += ' '; i++; }
      i--;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') quote = c;
    out += c;
  }
  return out;
}

/** The argument with everything inside brackets, braces and strings blanked, so only its top-level operators remain. */
function topLevel(a) {
  let depth = 0;
  let quote = '';
  let out = '';
  for (let i = 0; i < a.length; i++) {
    const c = a[i];
    if (quote) {
      if (c === '\\') { i++; continue; }
      if (c === quote) quote = '';
      continue;
    }
    if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
    if ('([{'.includes(c)) { depth++; continue; }
    if (')]}'.includes(c)) { depth--; continue; }
    if (depth === 0) out += c;
  }
  return out.trim();
}

/** Literal string keys a file asks for: t('admin.links.title'), ctx.t("hub.pin.expired"). Keys built with ${} are skipped. */
export function findStringKeys(text, prefixes = ['admin', 'hub']) {
  const out = [];
  const re = new RegExp(`\\bt\\(\\s*(['"])((?:${prefixes.join('|')})\\.[A-Za-z0-9_.]+)\\1`, 'g');
  let m;
  while ((m = re.exec(text))) out.push({ key: m[2], line: lineOf(text, m.index) });
  return out;
}

export function findForbiddenApis(text, relPath, allow) {
  const code = stripJsComments(text);
  const hits = [];
  const add = (re, rule) => {
    const m = re.exec(code);
    if (m) hits.push({ line: lineOf(code, m.index), rule });
  };
  for (const [name, re] of DOM_RULES) add(re, `forbidden API ${name} (R3)`);
  if (!allow.storage.has(relPath)) add(STORAGE_RE, 'browser storage outside store.js (R3)');
  if (!allow.logging.has(relPath)) add(CONSOLE_RE, 'console outside log.js (R2)');
  return hits;
}

/* ---------- header comment and size (R2) ---------- */

/** The block of consecutive lines at the top of `text` that start with `prefix`. */
function leadingLines(text, prefix) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim().startsWith(prefix)) break;
    out.push(line);
  }
  return out.join('\n');
}

export function checkHeader(text, relPath) {
  const ext = relPath.slice(relPath.lastIndexOf('.') + 1).toLowerCase();
  let t = text.replace(/^\uFEFF/, '');
  if (t.startsWith('#!')) t = t.slice(t.indexOf('\n') + 1);
  t = t.trimStart();
  if (ext === 'html') t = t.replace(/^<!doctype[^>]*>\s*/i, '');
  let comment = '';
  if (ext === 'html' && t.startsWith('<!--')) {
    comment = t.slice(0, t.indexOf('-->') + 3);
  } else if (['js', 'mjs', 'css'].includes(ext)) {
    if (t.startsWith('/*')) comment = t.slice(0, t.indexOf('*/') + 2);
    else if (t.startsWith('//')) comment = leadingLines(t, '//');
  } else if (['sh', 'yml', 'yaml', 'toml'].includes(ext)) {
    comment = leadingLines(t, '#');
  }
  if (!comment) return 'missing header comment (purpose, version added, notes)';
  if (!/purpose/i.test(comment)) return 'header comment must state the Purpose';
  if (!/\bv\d+\.\d+\.\d+\b/.test(comment)) return 'header comment must name the version it was added in (vX.Y.Z)';
  return null;
}

export function sizeVerdict(lineCount) {
  if (lineCount > HARD_LINES) return 'fail';
  if (lineCount > SOFT_LINES) return 'warn';
  return 'ok';
}

/* ---------- Google site-verification file (v1.2.1) ---------- */

/** `public/google<16 hex>.html`: the file Search Console asks for, to prove who owns the site. */
export const isVerificationFile = (relPath) => /^public\/google[0-9a-f]{16}\.html$/.test(relPath);

/** Google wants exactly `google-site-verification: <file name>` (a trailing newline is fine) and nothing else. */
export function checkVerificationFile(text, relPath) {
  const name = relPath.split('/').pop();
  return text.replace(/\r?\n$/, '') === `google-site-verification: ${name}` ? null : `must contain exactly "google-site-verification: ${name}" and nothing else`;
}

/* ---------- HTML (R3 strict CSP, R4 noindex) ---------- */

export function checkHtml(text) {
  const hits = [];
  const add = (re, rule) => {
    const m = re.exec(text);
    if (m) hits.push({ line: lineOf(text, m.index), rule });
  };
  add(/<script\b(?![^>]*\bsrc\s*=)[^>]*>/i, 'inline <script> (blocked by CSP)');
  add(/<style\b/i, 'inline <style> (blocked by CSP)');
  add(/<[a-z][^>]*\sstyle\s*=/i, 'inline style attribute (blocked by CSP)');
  add(/<[a-z][^>]*\son[a-z]+\s*=/i, 'inline event handler attribute (blocked by CSP)');
  for (const m of text.matchAll(/<(script|link|img|iframe)\b[^>]*\b(?:src|href)\s*=\s*["'](https?:\/\/[^"']+)["']/gi)) {
    const tag = m[1].toLowerCase();
    let origin = '';
    try { origin = new URL(m[2]).origin; } catch { origin = m[2]; }
    const blocked = tag === 'script' ? !ALLOWED_SCRIPT_ORIGINS.includes(origin) : true;
    if (blocked) hits.push({ line: lineOf(text, m.index), rule: `external ${tag} from ${origin} is not allowed (R1, R4)` });
  }
  if (!/<meta\s+name=["']robots["']\s+content=["'][^"']*noindex/i.test(text)) {
    hits.push({ line: 1, rule: 'missing <meta name="robots" content="noindex, nofollow"> (R3)' });
  }
  return hits;
}

/* ---------- i18n parity (R2) ---------- */

export function flattenStrings(obj, prefix = '', out = new Map()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') flattenStrings(v, key, out);
    else out.set(key, String(v));
  }
  return out;
}

const placeholders = (s) => [...new Set(s.match(/\{[A-Za-z0-9_]+\}/g) || [])].sort().join(',');

export function compareI18n(en, bn) {
  const a = flattenStrings(en);
  const b = flattenStrings(bn);
  const onlyEn = [...a.keys()].filter((k) => !b.has(k));
  const onlyBn = [...b.keys()].filter((k) => !a.has(k));
  const placeholderMismatch = [...a.keys()].filter((k) => b.has(k) && placeholders(a.get(k)) !== placeholders(b.get(k)));
  return { onlyEn, onlyBn, placeholderMismatch };
}

/* ---------- versions (R10) ---------- */

const SEMVER = '(\\d+\\.\\d+\\.\\d+)';
export const swVersion = (text) => new RegExp(`const\\s+VERSION\\s*=\\s*['"]${SEMVER}['"]`).exec(text)?.[1] ?? null;
export const workerVersion = (text) => new RegExp(`export\\s+const\\s+VERSION\\s*=\\s*['"]${SEMVER}['"]`).exec(text)?.[1] ?? null;

export function compareSemver(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

/** Highest version among file names like `v1.0.0-commit.txt`. */
export function latestCommitVersion(fileNames) {
  const versions = fileNames.map((n) => new RegExp(`^v${SEMVER}-commit\\.txt$`).exec(n)?.[1]).filter(Boolean);
  return versions.sort(compareSemver).at(-1) ?? null;
}

/** Version named in the last `## Entry ... vX.Y.Z` heading of a context file. Entries with no version are skipped. */
export function latestContextVersion(text) {
  const found = [...text.matchAll(new RegExp(`^## Entry .*?\\bv${SEMVER}\\b`, 'gm'))].map((m) => m[1]);
  return found.at(-1) ?? null;
}

/* ---------- firebase.json, CSP, rules (R3, R8) ---------- */

export function checkRulesJson(obj) {
  const r = obj && obj.rules;
  if (!r || typeof r !== 'object') return 'database rules must have a top-level "rules" object';
  if (r['.read'] !== false || r['.write'] !== false) return 'database rules must be deny-all (.read and .write false) (R8)';
  if (Object.keys(r).some((k) => k !== '.read' && k !== '.write')) return 'database rules must have no child rules unless a version plan says so (R8)';
  return null;
}

export function parseCsp(value) {
  const map = new Map();
  for (const part of value.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (tokens.length) map.set(tokens[0].toLowerCase(), tokens.slice(1));
  }
  return map;
}

export function checkCsp(value, apiOrigin, { styleInline = false } = {}) {
  const issues = [];
  const csp = parseCsp(value);
  for (const needed of ['default-src', 'base-uri', 'form-action', 'frame-ancestors']) {
    if (!csp.has(needed)) issues.push(`CSP has no ${needed}`);
  }
  if (csp.has('frame-ancestors') && !csp.get('frame-ancestors').includes("'none'")) issues.push("CSP frame-ancestors must be 'none'");
  for (const [name, tokens] of csp) {
    // RULES A10 (v1.3.0): only the admin path rule may allow inline STYLES, for Google's Picker window. Scripts never.
    const inlineOk = styleInline && name === 'style-src';
    if ((tokens.includes("'unsafe-inline'") && !inlineOk) || tokens.includes("'unsafe-eval'")) issues.push(`CSP ${name} allows unsafe-inline or unsafe-eval`);
    if (tokens.includes('*')) issues.push(`CSP ${name} allows any host`);
  }
  for (const token of csp.get('script-src') ?? []) {
    if (!/^https:\/\//.test(token)) continue;
    let origin = '';
    try { origin = new URL(token).origin; } catch { origin = token; }
    if (!ALLOWED_SCRIPT_ORIGINS.includes(origin)) issues.push(`CSP script-src host ${origin} is not on the allow-list (R1)`);
  }
  if (apiOrigin && !(csp.get('connect-src') ?? []).includes(apiOrigin)) issues.push(`CSP connect-src does not list the Worker origin ${apiOrigin}`);
  return issues;
}

/** v1.4.1: Turnstile, as a script and its frame, on the home page and the sender's page only (shown on suspicion). */
export const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';
export const TURNSTILE_PATHS = ['/{,index.html}', '/send{,/**}'];
/** Path rules that may carry a CSP with third-party hosts (D-22). */
export const THIRD_PARTY_PATHS = ['/admin{,/**}'];
/** v1.3.1: hosts a path may CONNECT to and nothing else. The sender's page puts file chunks straight into Google Drive (D-21, D-22). */
export const CONNECT_ONLY_HOSTS = { '/send{,/**}': ['https://www.googleapis.com'] };
/** The one path rule that may allow inline styles (A10). */
export const INLINE_STYLE_PATHS = ['/admin{,/**}'];
/** v1.2.0: frames the Google Picker opens (not scripts), allowed on the admin path only. */
export const PICKER_FRAME_ORIGINS = ['https://docs.google.com', 'https://content.googleapis.com'];
/** v1.4.0: the players a link's video may use, frames on the sender's path only. Pictures and video files may come from any https
 *  host there (`img-src`/`media-src https:`), because the owner pastes addresses of any image host. */
export const MEDIA_PATH = '/send{,/**}';
export const MEDIA_FRAME_ORIGINS = ['https://www.youtube-nocookie.com', 'https://drive.google.com', 'https://player.vimeo.com'];
/** v1.3.3 (RULES A23): Google profile photos of admins and Drive accounts, images only, on the admin path only. */
export const ADMIN_IMAGE_ORIGINS = ['https://lh3.googleusercontent.com'];

/**
 * The catch-all CSP must name no third-party host, and only the listed path rules may add one, from the allow-list of
 * RULES R1. `apiOrigin` (our own Worker) is not third party.
 */
export function checkThirdPartyPaths(headerRules, apiOrigin) {
  const issues = [];
  for (const rule of headerRules) {
    const catchAll = rule.source === '**' || rule.source === '/**';
    for (const h of rule.headers || []) {
      if (h.key.toLowerCase() !== 'content-security-policy') continue;
      for (const [directive, tokens] of parseCsp(h.value)) {
        for (const token of tokens) {
          // v1.4.0: "any https host" is for pictures and video on the sender's page and nowhere else.
          if (token === 'https:' && !(rule.source === MEDIA_PATH && (directive === 'img-src' || directive === 'media-src'))) issues.push(`${rule.source}: CSP ${directive} allows any https host (only ${MEDIA_PATH} pictures and video may)`);
          if (!/^https:\/\//.test(token)) continue;
          let origin = '';
          try { origin = new URL(token).origin; } catch { origin = token; }
          if (origin === apiOrigin) continue;
          if (origin === TURNSTILE_ORIGIN && TURNSTILE_PATHS.includes(rule.source) && (directive === 'script-src' || directive === 'frame-src')) continue;
          if (!catchAll && directive === 'connect-src' && CONNECT_ONLY_HOSTS[rule.source]?.includes(origin)) continue;
          if (rule.source === MEDIA_PATH && directive === 'frame-src' && MEDIA_FRAME_ORIGINS.includes(origin)) continue;
          if (catchAll) issues.push(`${rule.source}: global CSP ${directive} names the third-party host ${origin} (D-22)`);
          else if (!THIRD_PARTY_PATHS.includes(rule.source)) issues.push(`${rule.source}: only ${THIRD_PARTY_PATHS.join(', ')} may add third-party hosts, found ${origin} (D-22)`);
          else if (!ALLOWED_SCRIPT_ORIGINS.includes(origin) && !PICKER_FRAME_ORIGINS.includes(origin) && !(directive === 'img-src' && ADMIN_IMAGE_ORIGINS.includes(origin))) issues.push(`${rule.source}: ${origin} is not on the host allow-list (R1)`);
        }
      }
    }
  }
  return issues;
}

/** The Worker URL written in js/core/api.js, or null. It must equal public/app.json "api". */
export const apiBaseOf = (text) => /export\s+const\s+API_BASE\s*=\s*['"]([^'"]+)['"]/.exec(text)?.[1] ?? null;

const REQUIRED_HEADERS = {
  'content-security-policy': null,
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'x-robots-tag': 'noindex, nofollow',
  'permissions-policy': null,
  'cross-origin-opener-policy': null,
};

/** Check the catch-all header rule of a firebase.json `hosting.headers` list. Later rules may override per path. */
export function checkHostingHeaders(headerRules) {
  const issues = [];
  const base = headerRules.find((r) => r.source === '**' || r.source === '/**');
  if (!base) return ['firebase.json has no catch-all ("**") header rule'];
  const have = new Map(base.headers.map((h) => [h.key.toLowerCase(), h.value]));
  for (const [key, expected] of Object.entries(REQUIRED_HEADERS)) {
    if (!have.has(key)) issues.push(`catch-all header rule lacks ${key}`);
    else if (expected !== null && have.get(key) !== expected) issues.push(`${key} should be "${expected}" in the catch-all rule`);
  }
  return issues;
}
