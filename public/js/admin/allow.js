/*
 * Purpose: the "Allowed emails" section of the Account view: who may be an admin, with a switch that decides whether the list is used.
 * Added: v1.3.2 (the switch in v1.3.3)
 * Notes: the rules are the Worker's (routes-admin-allow.js). The page only ever sees masked addresses and opaque ids. While the switch is
 *   off the saved addresses stay, drawn muted. Switching on or off and removing an entry ask first.
 */
import { el, fill, skeleton, errorView, confirmSheet, announce, toast } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, addAllowed, listAllowed, removeAllowed, switchAllowed } from '../core/api.js';

const ERRORS = { bad_email: 'admin.allow.bad', signin_again: 'admin.allow.signinAgain', cannot_remove_self: 'admin.allow.self', too_many_allowed: 'admin.allow.full' };

/** @param {object} ctx @param {HTMLElement} host @param {{callAdmin: Function}} api */
export function mountAllow(ctx, host, { callAdmin }) {
  const { t } = ctx;
  const title = () => el('h2', { id: 'allow-title', class: 'adm-h2', text: t('admin.allow.title') });
  let data = null;
  let busy = false;

  async function load() {
    fill(host, title(), skeleton(2));
    try {
      data = await callAdmin((token) => listAllowed(token));
      paint();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      fill(host, title(), errorView({ error, title: t('error.title'), text: t('admin.allow.loadFailed'), actionLabel: t('error.retry'), onAction: load }));
    }
  }

  async function act(fn, done) {
    if (busy) return;
    busy = true;
    host.classList.add('is-busy');
    try {
      data = await callAdmin(fn);
      toast(t(done), { ms: 3000 });
      announce(t(done));
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      toast(t((error instanceof ApiError && ERRORS[error.code]) || 'hub.errors.generic'), { ms: 7000 });
    } finally {
      busy = false;
      host.classList.remove('is-busy');
    }
    paint();
  }

  const ask = (key, params, danger = true) => confirmSheet({ title: t(`admin.allow.${key}Title`, params), text: t(`admin.allow.${key}Text`, params), confirmLabel: t(`admin.allow.${key}Yes`), cancelLabel: t('common.cancel'), closeLabel: t('common.close'), danger });

  async function toggle(input) {
    const on = input.checked;
    if (!(await ask(on ? 'on' : 'off', undefined, on))) {
      input.checked = !on;
      return;
    }
    await act((token) => switchAllowed(token, on), on ? 'admin.allow.switchedOn' : 'admin.allow.switchedOff');
  }

  async function add(input) {
    const email = input.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      input.focus();
      toast(t('admin.allow.bad'), { ms: 4000 });
      return;
    }
    await act((token) => addAllowed(token, email), 'admin.allow.added');
  }

  async function remove(item) {
    const last = data.items.length === 1;
    const sure = !data.on
      ? await confirmSheet({ title: t('admin.allow.removeTitle'), text: t('admin.allow.removeSavedText', { email: item.email }), confirmLabel: t('admin.allow.removeYes'), cancelLabel: t('common.cancel'), closeLabel: t('common.close'), danger: true })
      : await ask(last ? 'last' : 'remove', { email: item.email });
    if (sure) await act((token) => removeAllowed(token, item.id), 'admin.allow.removed');
  }

  function paint() {
    const input = el('input', { id: 'allow-email', class: 'ui-input adm-plain', type: 'email', autocomplete: 'off', placeholder: t('admin.allow.placeholder'), 'aria-label': t('admin.allow.email') });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') add(input);
    });
    const swap = el('input', { id: 'allow-on', class: 'adm-switch', type: 'checkbox', role: 'switch', checked: data.on ? true : null });
    swap.addEventListener('change', () => toggle(swap));
    // Your own address can only go while the list is off, or when it is the last one.
    const removable = (item) => !data.on || !item.me || data.items.length === 1;
    const rows = data.items.map((item) =>
      el(
        'li',
        { class: 'adm-row' },
        el('div', { class: 'adm-row-main' }, el('p', { class: 'adm-person-name' }, item.email || '—', item.me ? el('span', { class: 'adm-you', text: ` (${t('admin.admins.you')})` }) : null)),
        removable(item) ? el('button', { class: 'ui-iconbtn ui-iconbtn-danger', type: 'button', 'aria-label': t('admin.allow.removeLabel', { email: item.email }), on: { click: () => remove(item) } }, icon('trash-can')) : null,
      ),
    );
    fill(
      host,
      title(),
      el(
        'div',
        { class: 'adm-card-flat' },
        el('label', { class: 'adm-switch-row', for: 'allow-on' }, el('span', { class: 'adm-switch-text' }, el('span', { class: 'adm-switch-label', text: t('admin.allow.switchLabel') }), el('span', { class: 'ui-hint', text: t(data.on ? 'admin.allow.listOn' : 'admin.allow.listOff') })), swap),
      ),
      rows.length ? el('ul', { class: `adm-list${data.on ? '' : ' is-muted'}` }, rows) : el('p', { class: 'adm-muted', text: t('admin.allow.empty') }),
      data.env ? el('p', { class: 'ui-hint', text: t('admin.allow.env', { n: data.env }) }) : null,
      el('div', { class: 'adm-address' }, input, el('button', { class: 'ui-btn', type: 'button', on: { click: () => add(input) } }, icon('plus', { size: 16 }), t('admin.allow.add'))),
      el('p', { class: 'ui-hint', text: t('admin.allow.note') }),
    );
  }

  load();
}
