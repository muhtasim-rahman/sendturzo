/*
 * Purpose: load Google Identity Services on demand and draw the "Sign in with Google" button.
 * Added: v1.1.0 (one shared initialize and isDarkTheme added in v1.2.0)
 * Notes: Google allows one `initialize` per page, so it is called once per door visit and its callback hands every credential to
 *   whichever screen asked last (`useCredentialHandler`): the sign-in card, or the invite sheet while it is open. The script is fetched only on the hub sign-in screen, after the door ticket exists, never on any other page. The
 *   CSP rule for /admin/** allows exactly the hosts Google lists for Identity Services. The ticket's nonce is passed to Google,
 *   so the ID token it returns is only valid for this one door visit. Loading has a time limit so the screen can offer a retry.
 */
const SRC = 'https://accounts.google.com/gsi/client';

export function loadGis(timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    if (window.google && window.google.accounts && window.google.accounts.id) return resolve(window.google.accounts.id);
    const timer = setTimeout(() => reject(new Error('gis_timeout')), timeoutMs);
    const script = document.createElement('script');
    script.src = SRC;
    script.async = true;
    script.defer = true;
    script.addEventListener('load', () => {
      clearTimeout(timer);
      if (window.google && window.google.accounts && window.google.accounts.id) resolve(window.google.accounts.id);
      else reject(new Error('gis_missing'));
    });
    script.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('gis_failed'));
    });
    document.head.append(script);
  });
}

let handler = null;
let initialisedFor = '';

/** Who receives the next Google credential. */
export const useCredentialHandler = (fn) => {
  handler = fn;
};

export const isDarkTheme = () => document.documentElement.dataset.theme === 'dark' || (!document.documentElement.dataset.theme && window.matchMedia('(prefers-color-scheme: dark)').matches);

/** @param {HTMLElement} host @param {{clientId: string, nonce: string, onCredential: (credential: string) => void, dark: boolean, lang: string}} options */
export async function renderGoogleButton(host, { clientId, nonce, onCredential, dark, lang }) {
  const gis = await loadGis();
  handler = onCredential;
  if (initialisedFor !== `${clientId}|${nonce}`) {
    gis.initialize({
      client_id: clientId,
      nonce,
      ux_mode: 'popup',
      auto_select: false,
      cancel_on_tap_outside: true,
      callback: (response) => {
        if (response && typeof response.credential === 'string' && handler) handler(response.credential);
      },
    });
    initialisedFor = `${clientId}|${nonce}`;
  }
  host.replaceChildren();
  gis.renderButton(host, {
    type: 'standard',
    theme: dark ? 'filled_black' : 'outline',
    size: 'large',
    text: 'continue_with',
    shape: 'rectangular',
    logo_alignment: 'left',
    width: Math.min(300, Math.max(200, host.clientWidth || 280)),
    locale: lang,
  });
}
