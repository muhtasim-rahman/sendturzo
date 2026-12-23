/*
 * Purpose: decide how a chosen file can be shown: by its name's ending first, then its type.
 * Added: v1.3.1
 * Notes: pure (tests/sender.test.mjs). Views with two faces (the shown result and the source) are listed in TOGGLE.
 */
import { fileKind } from './files.js';

const CODE = new Set('js mjs cjs ts tsx jsx vue svelte css scss less py java kt kts c h cpp hpp cc cs go rs rb php swift dart lua r sql sh bash zsh bat cmd ps1 yml yaml toml ini conf cfg env gitignore xml plist gradle properties dockerfile makefile jsonl'.split(' '));
const PLAIN = new Set(['txt', 'log', 'srt', 'vtt', 'rtf']);
const BY_EXT = { md: 'markdown', markdown: 'markdown', csv: 'csv', tsv: 'csv', html: 'html', htm: 'html', svg: 'svg', json: 'json', pdf: 'pdf', docx: 'docx', xlsx: 'xlsx', xlsm: 'xlsx', zip: 'zip', jar: 'zip', apk: 'zip', epub: 'zip' };
export const TOGGLE = new Set(['markdown', 'csv', 'html', 'svg']);

export const extOf = (name) => String(name).slice(String(name).lastIndexOf('.') + 1).toLowerCase();

/** @returns {'image'|'svg'|'video'|'audio'|'pdf'|'markdown'|'csv'|'html'|'json'|'code'|'text'|'docx'|'xlsx'|'zip'|'none'} */
export function viewFor({ name, type }) {
  const ext = extOf(name);
  if (BY_EXT[ext]) return BY_EXT[ext];
  if (CODE.has(ext)) return 'code';
  if (PLAIN.has(ext)) return 'text';
  const kind = fileKind({ name, type });
  if (kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'pdf') return kind;
  return kind === 'text' || String(type || '').startsWith('text/') ? 'text' : 'none';
}
