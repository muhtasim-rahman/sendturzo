/*
 * Purpose: the "Your devices" section of the panel: the browsers that were remembered with "remember this device", with the last time
 *   each was used, and a button to forget one.
 * Added: v1.2.0
 * Notes: only this admin's own devices are listed (the Worker enforces that). The device that is open right now is marked, found by the
 *   id inside this browser's own token (hub/device-store.js). Forgetting THIS device also drops the token from this browser. A device
 *   that is forgotten here can no longer come back through /admin; it needs the secret path, Google and the PIN again.
 */
import { el, skeleton, errorView, confirmSheet, announce } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, listDevices, removeDevice } from '../core/api.js';
import { formatRelative } from '../core/format.js';
import { dropDevice, getDevice } from '../hub/device-store.js';
import { readClaims } from '../hub/token-view.js';

/** @param {object} ctx @param {HTMLElement} host @param {{callAdmin: Function}} api */
export function mountDevices(ctx, host, api) {
  const { t } = ctx;
  const title = () => el('h2', { id: 'devices-title', class: 'adm-h2', text: t('admin.devices.title') });
  const here = () => {
    const device = getDevice();
    return device ? readClaims(device.token).did || '' : '';
  };

  async function load() {
    host.replaceChildren(title(), skeleton(2));
    try {
      const res = await api.callAdmin((token) => listDevices(token));
      paint(res.devices);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      host.replaceChildren(title(), errorView({ error, title: t('error.title'), text: t('admin.devices.loadFailed'), actionLabel: t('error.retry'), onAction: load }));
    }
  }

  function row(device, mine) {
    const when = device.u ? t('admin.devices.lastUsed', { when: formatRelative(device.u, Math.floor(Date.now() / 1000), ctx.lang) }) : '';
    const mobile = /Android|iOS/.test(device.l);
    return el(
      'li',
      { class: 'adm-row' },
      el('span', { class: 'adm-row-icon' }, icon(mobile ? 'mobile-screen' : 'laptop', { size: 20 })),
      el(
        'div',
        { class: 'adm-row-main' },
        el('p', { class: 'adm-person-name' }, device.l || t('admin.devices.unknown'), mine ? el('span', { class: 'adm-pill', text: t('admin.devices.thisOne') }) : null),
        el('p', { class: 'adm-muted', text: when }),
      ),
      el('button', { class: 'ui-iconbtn ui-iconbtn-danger', type: 'button', 'aria-label': t('admin.devices.forgetLabel', { name: device.l || t('admin.devices.unknown') }), on: { click: () => forget(device, mine) } }, icon('trash-can')),
    );
  }

  function paint(devices) {
    const mine = here();
    host.replaceChildren(
      title(),
      devices.length ? el('ul', { class: 'adm-list' }, devices.map((d) => row(d, d.id === mine))) : el('p', { class: 'adm-muted adm-gap', text: t('admin.devices.none') }),
      el('p', { class: 'adm-muted', text: getDevice() ? t('admin.devices.hint') : t('admin.devices.notHere') }),
    );
  }

  async function forget(device, mine) {
    const yes = await confirmSheet({ title: t('admin.devices.forgetTitle'), text: mine ? t('admin.devices.forgetHere') : t('admin.devices.forgetText'), confirmLabel: t('admin.devices.forget'), cancelLabel: t('common.cancel'), closeLabel: t('common.close'), danger: true });
    if (!yes) return;
    try {
      await api.callAdmin((token) => removeDevice(token, device.id));
      if (mine) dropDevice();
      announce(t('admin.devices.forgotten'));
      await load();
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) announce(t('hub.errors.generic'));
    }
  }

  load();
}
