/*
 * Purpose: quiet refreshing while somebody is there: run a task every 30 seconds only while the page is visible and the person moved in the
 *   last minute, and once straight away when they come back after longer than that.
 * Added: v1.3.2 (used by the sender's page and the admin panel)
 * Notes: nothing is asked while nobody is looking, so an open tab costs nothing. The task decides by itself whether anything changed; a
 *   failed run changes nothing. `due` is pure (sender.test.mjs).
 */
export const EVERY_MS = 30000;
export const IDLE_MS = 60000;
const EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'];

export const due = (now, { lastActive, lastRun }, every = EVERY_MS, idle = IDLE_MS) => now - lastActive < idle && now - lastRun >= every;

/** @returns {{stop: () => void}} */
export function createLive({ run, every = EVERY_MS, idle = IDLE_MS, doc = document, now = () => Date.now() }) {
  let lastActive = now();
  let lastRun = now();
  let busy = false;
  const visible = () => doc.visibilityState !== 'hidden';
  async function go() {
    if (busy) return;
    busy = true;
    lastRun = now();
    try {
      await run();
    } catch {
      // the screen stays as it was
    } finally {
      busy = false;
    }
  }
  const activity = () => {
    const at = now();
    const wasAway = at - lastActive >= idle;
    lastActive = at;
    if (wasAway && at - lastRun >= every && visible()) go();
  };
  const onVisible = () => {
    if (visible()) activity();
  };
  for (const name of EVENTS) doc.addEventListener(name, activity, { capture: true, passive: true });
  doc.addEventListener('visibilitychange', onVisible);
  const timer = setInterval(() => {
    if (visible() && due(now(), { lastActive, lastRun }, every, idle)) go();
  }, 5000);
  return {
    stop() {
      clearInterval(timer);
      for (const name of EVENTS) doc.removeEventListener(name, activity, { capture: true });
      doc.removeEventListener('visibilitychange', onVisible);
    },
  };
}
