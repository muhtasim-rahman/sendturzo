/*
 * Purpose: keep the sender's screen on while files are sending, and warn before the page is closed in the middle of a send.
 * Added: v1.3.0
 * Notes: the Screen Wake Lock is released by the browser whenever the page is hidden, so it is asked for again when the page comes back. Where
 *   it does not exist (older browsers) nothing breaks: `supported` is false and the page shows the plain "keep this page open" line instead.
 *   The close warning (`beforeunload`) is only on while `start()` has been called, and off again after `stop()`.
 */
export function keepAwake() {
  let lock = null;
  let on = false;
  const supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator;
  async function acquire() {
    if (!supported || lock) return;
    try {
      lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', () => {
        lock = null;
      });
    } catch {
      lock = null; // refused (low battery, background): the page carries on without it
    }
  }
  const onVisible = () => {
    if (on && document.visibilityState === 'visible') acquire();
  };
  const warn = (event) => {
    event.preventDefault();
    event.returnValue = '';
  };
  return {
    supported,
    start() {
      if (on) return;
      on = true;
      acquire();
      document.addEventListener('visibilitychange', onVisible);
      window.addEventListener('beforeunload', warn);
    },
    stop() {
      on = false;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('beforeunload', warn);
      lock?.release().catch(() => {});
      lock = null;
    },
  };
}
