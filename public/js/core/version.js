/*
 * Purpose: the version the page is running, shown as a small quiet line.
 * Added: v1.4.1
 * Notes: must equal public/app.json "version" (the gate checks it). It is written here, not read from the server, so it names the
 *   code that is really running, also when a browser still holds old files.
 */
export const VERSION = '1.4.1';
