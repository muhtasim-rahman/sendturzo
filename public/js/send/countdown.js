/*
 * Purpose: the small, quiet "time left" line of the sender's page: days, hours, minutes and seconds until the link closes.
 * Added: v1.3.2
 * Notes: the time is counted against the Worker's clock (`now` of the public view), so a phone with a wrong clock shows the right thing.
 *   The seconds give one soft blink (none with reduced motion, send.css). The last five minutes are tinted. At zero `onEnd` is called once
 *   and the page asks the Worker what the link says now. `splitLeft` is pure (sender.test.mjs).
 */
import { el } from '../core/ui.js';
import { icon } from '../core/icons.js';

export function splitLeft(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return { d: Math.floor(s / 86400), h: Math.floor((s % 86400) / 3600), m: Math.floor((s % 3600) / 60), s: s % 60 };
}

const two = (n) => String(n).padStart(2, '0');

/** @returns {{element: HTMLElement, set: (view: object|null) => void, paint: () => void}} */
export function countdownChip(t, { onEnd = () => {}, now = () => Math.floor(Date.now() / 1000) } = {}) {
  const main = el('span', {});
  const seconds = el('span', { class: 'snd-count-s' });
  const node = el('div', { class: 'snd-count', role: 'timer', hidden: true }, icon('clock', { size: 13 }), main, seconds);
  let end = 0;
  let offset = 0;
  let said = false;
  let timer = 0;

  function paint() {
    if (!end) {
      node.hidden = true;
      return;
    }
    const left = end - (now() + offset);
    if (left <= 0) {
      node.hidden = true;
      clearInterval(timer);
      timer = 0;
      if (!said) {
        said = true;
        onEnd();
      }
      return;
    }
    const p = splitLeft(left);
    const u = (k) => t(`send.units.${k}`);
    const parts = p.d ? [`${p.d}${u('d')}`, `${two(p.h)}${u('h')}`, `${two(p.m)}${u('m')}`] : p.h ? [`${p.h}${u('h')}`, `${two(p.m)}${u('m')}`] : p.m ? [`${p.m}${u('m')}`] : [];
    const head = parts.join(' ');
    if (main.textContent !== head) main.textContent = head;
    seconds.textContent = `${two(p.s)}${u('s')}`;
    seconds.classList.toggle('is-tick', p.s % 2 === 0);
    node.hidden = false;
    node.classList.toggle('is-soon', left < 300);
    node.setAttribute('aria-label', t('send.countdown', { time: `${head} ${seconds.textContent}`.trim() }));
  }

  return {
    element: node,
    paint,
    set(view) {
      clearInterval(timer);
      timer = 0;
      const next = view && view.state !== 'expired' ? Number(view.expires) || 0 : 0;
      if (next !== end) said = false;
      end = next;
      offset = view && view.now ? view.now - now() : 0;
      paint();
      if (end && !said) timer = setInterval(paint, 1000);
    },
  };
}
