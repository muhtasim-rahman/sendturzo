/*
 * Purpose: set the saved theme before the first paint, so a visitor who chose dark never sees a flash of light.
 * Added: v1.1.0
 * Notes: a plain (non-module) script loaded synchronously in <head>. It is the one file besides store.js allowed to read
 *   localStorage (listed in tools/check.mjs), and it only reads the key `st.theme`. Everything else is in theme.js.
 */
(function () {
  try {
    var mode = JSON.parse(localStorage.getItem('st.theme'));
    if (mode === 'light' || mode === 'dark') document.documentElement.setAttribute('data-theme', mode);
  } catch (e) {
    /* storage blocked: the system theme applies */
  }
})();
