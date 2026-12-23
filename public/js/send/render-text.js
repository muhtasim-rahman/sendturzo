/*
 * Purpose: previews made from text: source code with line numbers and light colouring, Markdown, and CSV tables.
 * Added: v1.3.1
 * Notes: everything is built as elements with textContent, never as markup, so a file cannot run anything. `tokenize`, `parseCsv` and
 *   `markdownBlocks` are pure (tests/sender.test.mjs). The colouring is deliberately small: comments, strings, numbers and common keywords.
 */
import { el } from '../core/ui.js';

const KEYWORDS = 'abstract|async|await|break|case|catch|class|const|continue|def|default|delete|do|elif|else|enum|export|extends|false|False|final|finally|fn|for|from|func|function|if|implements|import|in|interface|let|new|None|not|null|nil|package|private|protected|public|return|static|struct|super|switch|this|throw|true|True|try|type|typeof|var|void|while|with|yield|SELECT|FROM|WHERE|INSERT|UPDATE|DELETE|CREATE|TABLE|JOIN|ORDER|GROUP|BY|AND|OR';
const HASH = /^(py|rb|sh|bash|zsh|yml|yaml|toml|ini|conf|cfg|env|gitignore|r|ps1|dockerfile|makefile|properties)$/;
const MARKUP = /^(html|htm|xml|svg|md|markdown|plist|vue|svelte)$/;
const MAX_LINES = 5000;

/** @returns {Array<[string, string]>} pairs of (class or '', text) that add up to the input */
export function tokenize(text, ext) {
  const comment = HASH.test(ext) ? '#[^\\n]*' : ext === 'sql' || ext === 'lua' ? '--[^\\n]*' : MARKUP.test(ext) ? '<!--[\\s\\S]*?-->' : '\\/\\*[\\s\\S]*?\\*\\/|(?<![:\\\\])\\/\\/[^\\n]*';
  const re = new RegExp(`(${comment})|("(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*'|\`(?:\\\\.|[^\`\\\\])*\`)|\\b(\\d+(?:\\.\\d+)?)\\b|\\b(${KEYWORDS})\\b`, 'g');
  const out = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push(['', text.slice(last, m.index)]);
    out.push([m[1] ? 'c' : m[2] ? 's' : m[3] ? 'n' : 'k', m[0]]);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(['', text.slice(last)]);
  return out;
}

export function codeView(text, ext, { plain = false } = {}) {
  const box = el('div', { class: plain ? 'snd-pv-code is-plain' : 'snd-pv-code' });
  let line = el('div', { class: 'snd-ln' });
  let lines = 0;
  const push = () => {
    box.append(line);
    line = el('div', { class: 'snd-ln' });
    lines++;
  };
  for (const [cls, chunk] of plain ? [['', text]] : tokenize(text, ext)) {
    const parts = chunk.split('\n');
    for (let i = 0; i < parts.length && lines < MAX_LINES; i++) {
      if (i) push();
      if (parts[i]) line.append(cls ? el('span', { class: `tk-${cls}`, text: parts[i] }) : document.createTextNode(parts[i]));
    }
    if (lines >= MAX_LINES) break;
  }
  if (lines < MAX_LINES) push();
  return box;
}

export function parseCsv(text, delimiter = ',', maxRows = 500) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length && rows.length < maxRows; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === delimiter) {
      row.push(cell);
      cell = '';
    } else if (c === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (c !== '\r') cell += c;
  }
  if ((cell || row.length) && rows.length < maxRows) rows.push([...row, cell]);
  return rows;
}

export function tableView(rows) {
  const [head = [], ...body] = rows.map((r) => r.slice(0, 40));
  return el('div', { class: 'snd-pv-table' }, el('table', {}, el('thead', {}, el('tr', {}, head.map((c) => el('th', { text: c })))), el('tbody', {}, body.map((r) => el('tr', {}, r.map((c) => el('td', { text: c })))))));
}

const STARTS = /^(#{1,6}\s|```|\s*[-*+]\s|\s*\d+[.)]\s|>|(-{3,}|\*{3,}|_{3,})\s*$)/;
const isRule = (line) => /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(line) && line.includes('-');
const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

/** @returns {Array<{kind: string, level?: number, text?: string, items?: string[], rows?: string[][]}>} */
export function markdownBlocks(text) {
  const lines = text.split(/\r?\n/);
  const out = [];
  let i = 0;
  const take = (re) => {
    const got = [];
    while (i < lines.length && re.test(lines[i])) got.push(lines[i++].replace(re, ''));
    return got;
  };
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith('```')) {
      const body = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) body.push(lines[i++]);
      i++;
      out.push({ kind: 'code', text: body.join('\n'), lang: line.slice(3).trim() });
    } else if (/^#{1,6}\s/.test(line)) {
      out.push({ kind: 'h', level: line.indexOf(' '), text: line.replace(/^#+\s+/, '') });
      i++;
    } else if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push({ kind: 'hr' });
      i++;
    } else if (/^\s*[-*+]\s/.test(line)) out.push({ kind: 'ul', items: take(/^\s*[-*+]\s+/) });
    else if (/^\s*\d+[.)]\s/.test(line)) out.push({ kind: 'ol', items: take(/^\s*\d+[.)]\s+/) });
    else if (line.startsWith('>')) out.push({ kind: 'quote', text: take(/^>\s?/).join(' ') });
    else if (line.includes('|') && isRule(lines[i + 1] || '')) {
      const rows = [cells(line)];
      i += 2;
      while (i < lines.length && lines[i].includes('|')) rows.push(cells(lines[i++]));
      out.push({ kind: 'table', rows });
    } else if (!line.trim()) i++;
    else {
      const body = [line];
      i++;
      while (i < lines.length && lines[i].trim() && !STARTS.test(lines[i])) body.push(lines[i++]);
      out.push({ kind: 'p', text: body.join(' ') });
    }
  }
  return out;
}

/** Bold, italic, code and links inside one line. Only http(s) links can be pressed. */
function inline(text) {
  return String(text)
    .split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*\s][^*]*\*|!?\[[^\]]*\]\([^)\s]+\))/g)
    .filter(Boolean)
    .map((part) => {
      if (part.startsWith('`') && part.length > 2) return el('code', { text: part.slice(1, -1) });
      if (part.startsWith('**') && part.length > 4) return el('strong', { text: part.slice(2, -2) });
      const link = /^(!?)\[([^\]]*)\]\(([^)\s]+)\)$/.exec(part);
      if (link) return !link[1] && /^https?:\/\//i.test(link[3]) ? el('a', { href: link[3], target: '_blank', rel: 'noopener noreferrer', text: link[2] || link[3] }) : document.createTextNode(link[2]);
      if (part.startsWith('*') && part.endsWith('*') && part.length > 2) return el('em', { text: part.slice(1, -1) });
      return document.createTextNode(part);
    });
}

export function markdownView(text) {
  const box = el('div', { class: 'snd-pv-doc' });
  for (const b of markdownBlocks(text)) {
    if (b.kind === 'h') box.append(el(`h${Math.min(4, b.level + 1)}`, {}, inline(b.text)));
    else if (b.kind === 'ul' || b.kind === 'ol') box.append(el(b.kind, {}, b.items.map((item) => el('li', {}, inline(item)))));
    else if (b.kind === 'quote') box.append(el('blockquote', {}, inline(b.text)));
    else if (b.kind === 'code') box.append(codeView(b.text, b.lang || 'js'));
    else if (b.kind === 'table') box.append(tableView(b.rows));
    else if (b.kind === 'hr') box.append(el('hr', {}));
    else box.append(el('p', {}, inline(b.text)));
  }
  return box;
}
