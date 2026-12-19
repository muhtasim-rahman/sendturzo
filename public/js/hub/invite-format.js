/*
 * Purpose: the look of an invite code while it is typed: upper case, only the 32 allowed characters, groups of four joined by
 *   dashes (XXXX-XXXX-XXXX), and where the caret goes afterwards.
 * Added: v1.2.0
 * Notes: pure functions, tested in tests/client.test.mjs. The alphabet and the length are the Worker's (worker/src/invites.js):
 *   no 0, O, 1 or I. Anything else a person types or pastes (spaces, dashes, lower case) is cleaned, never rejected, because a
 *   code copied from a chat arrives with all kinds of decoration. The Worker still validates the code itself.
 */
export const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const INVITE_LENGTH = 12;

/** Upper case, only allowed characters, at most 12. */
export function cleanInvite(raw) {
  let out = '';
  for (const ch of String(raw ?? '').toUpperCase()) {
    if (INVITE_ALPHABET.includes(ch)) out += ch;
    if (out.length === INVITE_LENGTH) break;
  }
  return out;
}

/** `ABCDEFGHJKLM` -> `ABCD-EFGH-JKLM`; a partial code is grouped as far as it goes. */
export const groupInvite = (clean) => (clean.match(/.{1,4}/g) || []).join('-');

/**
 * @param {string} raw what the input field holds right now
 * @param {number} caret where the caret is in `raw`
 * @returns {{value: string, clean: string, caret: number}} the text to put in the field, the bare code, the caret to restore
 */
export function formatTyping(raw, caret) {
  const text = String(raw ?? '');
  const at = Number.isInteger(caret) ? Math.max(0, Math.min(caret, text.length)) : text.length;
  const clean = cleanInvite(text);
  const before = Math.min(cleanInvite(text.slice(0, at)).length, clean.length);
  const position = before === 0 ? 0 : before + Math.floor((before - 1) / 4);
  return { value: groupInvite(clean), clean, caret: position };
}

export const isCompleteInvite = (clean) => clean.length === INVITE_LENGTH;
