/*
 * Purpose: keep the browser's "this can be installed" event from the very first moment.
 * Added: v1.4.0
 * Notes: a plain (non-module) script in <head>. The event can fire before the page's modules have loaded, and it is not fired again;
 *   before v1.4.0 it was often lost, so the install button never showed. js/send/install-card.js reads `window.__stInstall`.
 */
(function () {
  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    window.__stInstall = event;
    window.dispatchEvent(new Event('st-installable'));
  });
})();
