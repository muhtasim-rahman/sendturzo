/*
 * Purpose: the kill switch: one flag (`sys/off`) that pauses every link at once.
 * Added: v1.4.1
 * Notes: link records are never touched, so switching it off returns each link to its own state. While it is on a sender sees
 *   "paused", nothing new starts, and what was already uploaded is still recorded (`file/done`, `send/end`).
 */
export const pausedSince = async (db) => Number((await db.get('sys/off'))?.t) || 0;
