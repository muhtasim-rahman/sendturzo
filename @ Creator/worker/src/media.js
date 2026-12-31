/*
 * Purpose: the photo or video an owner shows senders (the "media link"): which addresses are allowed, what kind of thing one is, and
 *   how the sender's page can show it.
 * Added: v1.4.0
 * Notes: kinds: `img` and `vid` (a file the page loads itself), `yt`, `drive`, `vimeo` (the service's own player in a frame), `link`
 *   (nothing that can be shown: the page offers to open it). Stored on a link as `mm` = {u the owner's address, k kind, s what the
 *   page loads, p 1 when upright}. The kind is worked out here when the link is saved, never taken from the panel. Only https
 *   addresses with a real host name are asked (an admin types them; still no IP numbers, ports or passwords in them). Reading a page
 *   is bounded: 8 seconds, the first 300 KB. A failure is never an error for the save: the link is then just a `link`.
 */

export const MEDIA_URL_MAX = 600;
const PAGE_BYTES = 300 * 1024;
const WAIT_MS = 8000;
const IMAGE_EXT = /\.(?:jpe?g|png|gif|webp|avif|bmp|svg)$/i;
const VIDEO_EXT = /\.(?:mp4|webm|ogv|mov|m4v)$/i;
const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const DRIVE_ID = /^[A-Za-z0-9_-]{10,100}$/;

/** The address as a URL, or null when it may not be used. `http:` becomes `https:`; a missing scheme is added. */
export function readMediaUrl(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > MEDIA_URL_MAX || /\s/.test(text)) return null;
  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol === 'http:') url.protocol = 'https:';
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  if (!host.includes('.') || host.startsWith('[') || /^[\d.]+$/.test(host) || /\.(?:local|internal|localhost)$/.test(host)) return null;
  return url.href.length <= MEDIA_URL_MAX ? url : null;
}

/** Seconds from `90`, `90s` or `1m30s`; 0 when there is none. */
const startAt = (value) => {
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(String(value || ''));
  return m ? (Number(m[1]) || 0) * 3600 + (Number(m[2]) || 0) * 60 + (Number(m[3]) || 0) : 0;
};

/** What the address says by itself, without asking it. Null when it has to be asked. */
export function knownMedia(url) {
  const host = url.hostname.toLowerCase().replace(/^(?:www|m)\./, '');
  const parts = url.pathname.split('/').filter(Boolean);
  if (['youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'youtu.be'].includes(host)) {
    const short = parts[0] === 'shorts';
    const id = host === 'youtu.be' ? parts[0] : url.searchParams.get('v') || (['shorts', 'embed', 'live', 'v'].includes(parts[0]) ? parts[1] : '');
    if (!YT_ID.test(id || '')) return null;
    const start = startAt(url.searchParams.get('t') || url.searchParams.get('start'));
    return { k: 'yt', s: `https://www.youtube-nocookie.com/embed/${id}?rel=0&playsinline=1${start ? `&start=${start}` : ''}`, ...(short ? { p: 1 } : {}) };
  }
  if (host === 'drive.google.com' || host === 'docs.google.com') {
    const id = parts[0] === 'file' && parts[1] === 'd' ? parts[2] : ['open', 'uc', 'thumbnail'].includes(parts[0]) ? url.searchParams.get('id') : '';
    return DRIVE_ID.test(id || '') ? { k: 'drive', s: `https://drive.google.com/file/d/${id}/preview`, id } : null;
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const id = parts.find((p) => /^\d{5,12}$/.test(p));
    return id ? { k: 'vimeo', s: `https://player.vimeo.com/video/${id}` } : null;
  }
  const file = new URL(url.href);
  if (host === 'dropbox.com') {
    file.searchParams.delete('dl');
    file.searchParams.set('raw', '1');
  }
  if (IMAGE_EXT.test(file.pathname)) return { k: 'img', s: file.href };
  if (VIDEO_EXT.test(file.pathname)) return { k: 'vid', s: file.href };
  return null;
}

const decode = (text) => text.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&#x2F;|&#47;/g, '/');

/** The picture or video a web page names for itself (Open Graph and Twitter tags), or null. */
export function pageMedia(html, base) {
  const tags = new Map();
  for (const [tag] of html.matchAll(/<meta\b[^>]{0,2000}>/gi)) {
    const name = /\b(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
    const content = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    const value = content ? content[1] ?? content[2] : '';
    if (name && value && !tags.has(name)) tags.set(name, decode(value));
  }
  const pick = (names) => {
    for (const name of names) {
      const raw = tags.get(name);
      if (!raw) continue;
      try {
        const url = readMediaUrl(new URL(raw, base).href);
        if (url) return url;
      } catch {
        // not an address
      }
    }
    return null;
  };
  const video = pick(['og:video:secure_url', 'og:video:url', 'og:video']);
  if (video && (VIDEO_EXT.test(video.pathname) || String(tags.get('og:video:type') || '').startsWith('video/'))) return { k: 'vid', s: video.href };
  const image = pick(['og:image:secure_url', 'og:image:url', 'og:image', 'twitter:image']);
  return image ? { k: 'img', s: image.href } : null;
}

/** The first `max` bytes of an answer as text; the rest is not downloaded. */
async function readStart(res, max) {
  const reader = res.body?.getReader?.();
  if (!reader) return (await res.text()).slice(0, max);
  const decoder = new TextDecoder();
  let text = '';
  let got = 0;
  while (got < max) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value.length;
    text += decoder.decode(value, { stream: true });
  }
  reader.cancel().catch(() => {});
  return text;
}

async function askAddress(ctx, url) {
  const nothing = { k: 'link', s: url.href };
  try {
    const res = await ctx.fetchFn(url.href, { headers: { Accept: 'text/html,image/*,video/*;q=0.9,*/*;q=0.5', 'User-Agent': 'SendTurzo/1.4 (media link check)' }, redirect: 'follow', signal: AbortSignal.timeout(WAIT_MS) });
    if (!res.ok) return nothing;
    const final = readMediaUrl(res.url || url.href);
    if (!final) return nothing;
    const type = String(res.headers.get('Content-Type') || '').toLowerCase();
    if (type.startsWith('image/') || type.startsWith('video/')) {
      res.body?.cancel?.().catch(() => {});
      return { k: type.startsWith('image/') ? 'img' : 'vid', s: final.href };
    }
    if (!type.includes('html')) return nothing;
    return pageMedia(await readStart(res, PAGE_BYTES), final.href) || nothing;
  } catch {
    return nothing;
  }
}

/** Can anyone open this Drive file (a sender has no access of their own)? True, false, or null when it cannot be told. */
async function driveShared(ctx, id) {
  try {
    const res = await ctx.fetchFn(`https://drive.google.com/thumbnail?id=${id}&sz=w64`, { redirect: 'manual', signal: AbortSignal.timeout(WAIT_MS) });
    if (res.status >= 300 && res.status < 400) return !String(res.headers.get('Location') || '').includes('accounts.google.com');
    return res.status === 200 ? true : [401, 403, 404].includes(res.status) ? false : null;
  } catch {
    return null;
  }
}

/** @returns {Promise<{record: {u: string, k: string, s: string, p?: number}, shared: boolean|null}|null>} null: not an allowed address */
export async function resolveMedia(ctx, value) {
  const url = readMediaUrl(value);
  if (!url) return null;
  const found = knownMedia(url) || (await askAddress(ctx, url));
  const { id, ...rest } = found;
  return { record: { u: url.href, ...rest }, shared: rest.k === 'drive' ? await driveShared(ctx, id) : null };
}

/** The shape the panel and the sender's page get. */
export const mediaView = (mm) => (mm && typeof mm.s === 'string' && mm.s ? { kind: String(mm.k || 'link'), src: mm.s, url: String(mm.u || mm.s), portrait: mm.p === 1 } : null);
