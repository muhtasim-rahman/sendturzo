/*
 * Purpose: notifications on or off for this device (standard Web Push), under Account.
 * Added: v1.4.1
 * Notes: offered only on a remembered device: tapping a notification opens /admin, which answers a browser it does not know with
 *   "page not found". The Worker makes and keeps the keys; the browser subscribes and the Worker is told where to send.
 */
import { el, fill, toast } from '../core/ui.js';
import { ApiError, pushOff, pushOn, pushState, pushTest } from '../core/api.js';
import { getDevice } from '../hub/device-store.js';

const toBytes = (value) => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const sameKey = (buffer, value) => Boolean(buffer) && new Uint8Array(buffer).join() === toBytes(value).join();
const deviceId = () => {
  try {
    const part = String(getDevice()).split('.')[0].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(part)).did || '';
  } catch {
    return '';
  }
};

export function mountNotify(ctx, host, api) {
  const { t } = ctx;
  const body = el('div', {});
  let busy = false;
  fill(host, el('h2', { id: 'notify-title', class: 'adm-h2', text: t('admin.notify.title') }), body);

  const say = (key) => fill(body, el('p', { class: 'ui-hint', text: t(key) }));
  const supported = typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const subscription = async () => (await navigator.serviceWorker.ready).pushManager.getSubscription();

  async function paint() {
    if (!supported) return say('admin.notify.unsupported');
    if (!getDevice()) return say('admin.notify.remember');
    if (Notification.permission === 'denied') return say('admin.notify.blocked');
    let on = false;
    try {
      const sub = await subscription();
      on = Boolean(sub) && (await api.callAdmin((token) => pushState(token, sub.endpoint))).on;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return undefined;
      return say(error instanceof ApiError && error.code === 'push_not_ready' ? 'admin.notify.notReady' : 'admin.notify.failed');
    }
    const box = el('input', { class: 'adm-switch', type: 'checkbox', role: 'switch', on: { change: () => flip(box.checked) } });
    box.checked = on;
    return fill(
      body,
      el('label', { class: 'adm-switch-row' }, el('span', { class: 'adm-switch-text' }, el('span', { class: 'adm-switch-label', text: t('admin.notify.label') }), el('span', { class: 'ui-hint', text: t('admin.notify.hint') })), box),
      on ? el('button', { class: 'ui-btn ui-btn-compact', type: 'button', on: { click: test } }, t('admin.notify.test')) : null,
    );
  }

  async function flip(on) {
    if (busy) return;
    busy = true;
    try {
      if (on) {
        if ((await Notification.requestPermission()) !== 'granted') return;
        const { key } = await api.callAdmin((token) => pushState(token));
        const manager = (await navigator.serviceWorker.ready).pushManager;
        let sub = await manager.getSubscription();
        if (sub && !sameKey(sub.options.applicationServerKey, key)) {
          await sub.unsubscribe();
          sub = null;
        }
        sub ||= await manager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(key) });
        await api.callAdmin((token) => pushOn(token, { ...sub.toJSON(), device: deviceId() }));
      } else {
        const sub = await subscription();
        if (sub) {
          await api.callAdmin((token) => pushOff(token, sub.endpoint));
          await sub.unsubscribe();
        }
      }
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) toast(t('admin.notify.failed'), { ms: 5000 });
    } finally {
      busy = false;
      paint();
    }
  }

  async function test() {
    try {
      const sub = await subscription();
      await api.callAdmin((token) => pushTest(token, sub.endpoint));
      toast(t('admin.notify.sent'), { ms: 3000 });
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) toast(t('admin.notify.failed'), { ms: 5000 });
    }
  }

  paint().catch(() => say('admin.notify.failed'));
}
