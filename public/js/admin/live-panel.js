/*
 * Purpose: the top of the Links page: the kill switch and the sends in progress.
 * Added: v1.4.1
 * Notes: it is read when the page opens and again about every 30 seconds while the page is visible (links.js drives that, through
 *   `api.peek`, so the panel still locks itself). A failed read shows nothing new and never blocks the list below.
 */
import { el, fill, confirmSheet, toast } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, killSwitch, readLive } from '../core/api.js';
import { formatBytes } from '../core/format.js';

export function mountLivePanel(ctx, api) {
  const { t } = ctx;
  const element = el('div', { class: 'adm-live' });
  let state = { since: 0, running: [] };
  let busy = false;

  async function refresh(quiet = true) {
    try {
      const res = await (quiet ? api.peek : api.callAdmin)((token) => readLive(token));
      state = res;
      api.setPaused(res.since);
      paint();
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401) && !element.childElementCount) paint();
    }
  }

  async function flip(on) {
    if (busy) return;
    if (on && !(await confirmSheet({ title: t('admin.kill.title'), text: t('admin.kill.text'), confirmLabel: t('admin.kill.yes'), cancelLabel: t('common.cancel'), closeLabel: t('common.close'), danger: true }))) return;
    busy = true;
    try {
      const res = await api.callAdmin((token) => killSwitch(token, on));
      state = { ...state, since: res.since };
      api.setPaused(res.since);
      toast(t(on ? 'admin.kill.onDone' : 'admin.kill.offDone'), { ms: 3500 });
      paint();
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) toast(t('hub.errors.generic'), { ms: 4000 });
    } finally {
      busy = false;
    }
  }

  function paint() {
    const paused = state.since > 0;
    fill(
      element,
      el(
        'div',
        { class: `adm-killrow${paused ? ' is-off' : ''}` },
        el('span', { class: 'adm-killdot', 'aria-hidden': 'true' }),
        el('span', { class: 'adm-killtext', text: t(paused ? 'admin.kill.paused' : 'admin.kill.live') }),
        el('button', { class: paused ? 'ui-btn ui-btn-compact ui-btn-primary' : 'ui-btn ui-btn-compact', type: 'button', on: { click: () => flip(!paused) } }, icon(paused ? 'play' : 'pause', { size: 13 }), t(paused ? 'admin.kill.resume' : 'admin.kill.pause')),
      ),
      state.running.length
        ? el(
            'div',
            { class: 'adm-running' },
            el('p', { class: 'adm-h2', text: t('admin.live.title', { n: state.running.length }) }),
            state.running.map((run) =>
              el(
                'button',
                { class: 'adm-run', type: 'button', on: { click: () => api.openSend(run.id) } },
                el('span', { class: 'adm-run-top' }, el('strong', { text: run.name || t('admin.sends.noName') }), el('span', { class: 'adm-muted', text: run.label || run.code })),
                el('progress', { class: 'adm-progress', max: Math.max(1, run.bytes), value: run.doneBytes }),
                el('span', { class: 'adm-muted', text: t('admin.live.progress', { done: run.done, files: run.files, size: formatBytes(run.doneBytes), total: formatBytes(run.bytes) }) }),
              ),
            ),
          )
        : null,
    );
  }

  return { element, refresh };
}
