/*
 * Purpose: the Turnstile check, shown only when the Worker asks for it (error `challenge`), and the proof it gives.
 * Added: v1.4.1
 * Notes: Cloudflare's script is loaded only at that moment; the CSP allows it on / and /send alone. The proof is kept for this tab
 *   and the Worker accepts it for an hour from the same address.
 */
import { el, openSheet } from './ui.js';
import { humanProof } from './api.js';
import { session } from './store.js';

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let loading = null;

export const savedProof = () => session.get('human') || '';

function loadWidget() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ||= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT;
    script.async = true;
    const fail = () => {
      loading = null;
      script.remove();
      reject(new Error('turnstile'));
    };
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : fail());
    script.onerror = fail;
    document.head.append(script);
  });
  return loading;
}

/** @returns {Promise<string>} the proof; rejects when the person closes the check. */
export function askHuman(t, siteKey) {
  return new Promise((resolve, reject) => {
    const box = el('div', { class: 'ui-human' });
    const status = el('p', { class: 'ui-hint', role: 'status', text: t('human.loading') });
    let proof = '';
    const sheet = openSheet({
      title: t('human.title'),
      body: el('div', {}, el('p', { class: 'ui-confirm-text', text: t('human.text') }), box, status),
      closeLabel: t('common.close'),
      onClose: () => (proof ? resolve(proof) : reject(new Error('cancelled'))),
    });
    loadWidget()
      .then((widget) => {
        status.textContent = '';
        widget.render(box, {
          sitekey: siteKey,
          theme: 'auto',
          callback: async (token) => {
            try {
              proof = (await humanProof(token)).human;
              session.set('human', proof);
              sheet.close();
            } catch {
              status.textContent = t('human.failed');
              widget.reset();
            }
          },
          'error-callback': () => {
            status.textContent = t('human.failed');
          },
        });
      })
      .catch(() => {
        status.textContent = t('human.blocked');
      });
  });
}

/** Run `call(proof)`; when the Worker asks for the check, show it and run once more. */
export async function withHuman(t, call) {
  try {
    return await call(savedProof());
  } catch (error) {
    if (error?.code !== 'challenge' || !error.siteKey) throw error;
    return call(await askHuman(t, error.siteKey));
  }
}
