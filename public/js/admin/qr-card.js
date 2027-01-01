/*
 * Purpose: draws the QR card of a link on a canvas in one of six looks. What is previewed is exactly what is downloaded.
 * Added: v1.3.4
 * Notes: `round` shapes the dots and `eyeRound` the three corner squares (more than about 0.6 and some readers no longer find the code).
 *   The code itself is always dark on a light panel (some scanners cannot read light on dark). With the logo the code is made at error
 *   correction level H and the modules under the logo are left out; plain square codes without one use level M. Nothing is fetched, the fonts
 *   are the device's own. Every look and option was read back with a real decoder before release.
 */
import { qrMatrix } from './qr.js';

export const THEMES = [
  { id: 'plain', name: 'Plain', bg: '#FFFFFF', ink: '#000000', eye: '#000000', head: '#000000', muted: '#4C5357', round: 0, eyeRound: 0, logo: false },
  { id: 'rose', name: 'Rose', bg: '#B33A5A', ink: '#2B0D17', eye: '#9C2C4A', head: '#FFFFFF', muted: '#FFE8EE', round: 0.45, eyeRound: 0.5, logo: true, heading: 'Send me files' },
  { id: 'night', name: 'Night', bg: '#0F1112', ink: '#0F1112', eye: '#B33A5A', head: '#F3F5F4', muted: '#A9B1B4', round: 0.5, eyeRound: 0.5, logo: true, heading: 'Send me files' },
  { id: 'minimal', name: 'Minimal', bg: '#FFFFFF', ink: '#16191B', eye: '#16191B', head: '#16191B', muted: '#646B6F', round: 0.45, eyeRound: 0.5, logo: true },
  { id: 'poster', name: 'Poster', bg: '#FFFFFF', band: '#B33A5A', ink: '#111416', eye: '#111416', head: '#FFFFFF', muted: '#4C5357', round: 0.2, eyeRound: 0, logo: true, heading: 'Scan to send files', foot: 'Opens in any browser. No app needed.' },
  { id: 'frame', name: 'Frame', bg: '#F1F3F0', ink: '#16191B', eye: '#B33A5A', corner: '#B33A5A', head: '#16191B', muted: '#565D61', round: 0.3, eyeRound: 0.5, logo: true },
];
/** The second look (Rose) is the one a new share starts with (v1.4.0). */
export const DEFAULT_THEME = 'rose';
export const themeOf = (id) => THEMES.find((th) => th.id === id) || THEMES[1];
/** `logo: null` follows the look. */
export const DEFAULT_OPTIONS = Object.freeze({ logo: null, address: true, domain: true, title: false, passcode: false, end: false });

const WIDTH = 1080;
const PAD = 80;
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif';

/** `sendturzo.web.app/abc`, or `…/abc` when the domain is turned off. */
export const addressText = (url, domain) => {
  const parsed = new URL(url);
  return domain ? `${parsed.host}${parsed.pathname}` : `…${parsed.pathname}`;
};

/** At most two lines that fit `max`, at the largest size that allows it. `measure(text, size)` gives a width. */
export function fitLines(text, max, measure, from = 38, to = 18) {
  for (let size = from; size >= to; size -= 2) {
    if (measure(text, size) <= max) return { size, lines: [text] };
    let cut = text.length - 1;
    while (cut > 0 && measure(text.slice(0, cut), size) > max) cut -= 1;
    const nicer = Math.max(text.lastIndexOf('/', cut - 1), text.lastIndexOf('-', cut - 1), text.lastIndexOf('_', cut - 1)) + 1;
    for (const at of [nicer, cut]) {
      if (at > 0 && at <= cut && measure(text.slice(at), size) <= max) return { size, lines: [text.slice(0, at), text.slice(at)] };
    }
  }
  const half = Math.ceil(text.length / 2);
  return { size: to, lines: [text.slice(0, half), text.slice(half)] };
}

function rounded(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
  ctx.fill();
}

/** The site's mark (core/brand.js) at `size` pixels. */
function mark(ctx, x, y, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 48, size / 48);
  ctx.fillStyle = '#B33A5A';
  rounded(ctx, 0, 0, 48, 48, 11);
  ctx.translate(8, 8);
  ctx.scale(0.667, 0.667);
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 3.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const d of ['M9 39V14a5 5 0 0 1 5-5h12', 'M21 27L39 9M28 9h11v11']) ctx.stroke(new Path2D(d));
  ctx.restore();
}

/** The code with its own white quiet zone, `side` pixels square, at x, y. */
function code(ctx, url, look, withLogo, x, y, side) {
  const matrix = qrMatrix(url, withLogo || look.round ? 'H' : 'M'); // round dots read better with more to spare
  const n = matrix.length;
  const cell = side / (n + 8);
  const left = x + cell * 4;
  const top = y + cell * 4;
  ctx.fillStyle = '#FFFFFF';
  rounded(ctx, x, y, side, side, look.round ? 44 : 0);
  // The logo takes an odd number of modules in the middle, about a quarter of the width (level H reads through it).
  let hole = 0;
  if (withLogo) hole = Math.round(n * 0.24) | 1;
  const from = (n - hole) / 2;
  const hidden = (col, row) => hole && col >= from && col < from + hole && row >= from && row < from + hole;
  const eye = (col, row) => (col < 7 && row < 7) || (col >= n - 7 && row < 7) || (col < 7 && row >= n - 7);
  ctx.fillStyle = look.ink;
  const gap = look.round ? cell * 0.04 : 0;
  matrix.forEach((line, row) => line.forEach((dark, col) => {
    if (!dark || eye(col, row) || hidden(col, row)) return;
    if (look.round) rounded(ctx, left + col * cell + gap, top + row * cell + gap, cell - gap * 2, cell - gap * 2, cell * look.round);
    else ctx.fillRect(left + col * cell, top + row * cell, cell + 0.5, cell + 0.5);
  }));
  for (const [col, row] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
    const ex = left + col * cell;
    const ey = top + row * cell;
    ctx.fillStyle = look.eye;
    rounded(ctx, ex, ey, cell * 7, cell * 7, cell * look.eyeRound * 1.8);
    ctx.fillStyle = '#FFFFFF';
    rounded(ctx, ex + cell, ey + cell, cell * 5, cell * 5, cell * look.eyeRound);
    ctx.fillStyle = look.eye;
    rounded(ctx, ex + cell * 2, ey + cell * 2, cell * 3, cell * 3, cell * look.eyeRound * 0.6);
  }
  if (hole) mark(ctx, left + (from + 0.6) * cell, top + (from + 0.6) * cell, (hole - 1.2) * cell);
}

/**
 * Draw the card. The canvas gets its own size (1080 wide, as tall as needed).
 * @param {HTMLCanvasElement} canvas
 * @param {{url: string, theme: string, options: object, title?: string, passcode?: string, closes?: string}} card
 */
export function drawCard(canvas, { url, theme, options, title = '', passcode = '', closes = '', heading }) {
  // v1.4.1: the owner's own words above the code; undefined keeps the look's own, '' leaves them out (the band keeps its own).
  const base = themeOf(theme);
  const look = { ...base, heading: heading === undefined ? base.heading : heading || (base.band ? base.heading : '') };
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const withLogo = opts.logo === null ? look.logo : opts.logo;
  const ctx = canvas.getContext('2d');
  const font = (size, weight = 500) => `${weight} ${size}px ${FONT}`;
  const inner = WIDTH - PAD * 2;
  const measure = (weight) => (text, size) => {
    ctx.font = font(size, weight);
    return ctx.measureText(text).width;
  };

  // First decide every block and its height, then size the canvas and draw.
  const blocks = [];
  const gap = (h) => blocks.push({ h });
  const words = (text, color, weight, from, to, box = 0) => {
    const fit = fitLines(text, inner, measure(weight), from, to);
    const tall = fit.lines.length * fit.size * 1.32;
    blocks.push({ h: box || tall, draw: (y) => {
      ctx.fillStyle = color;
      ctx.font = font(fit.size, weight);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const top = y + Math.max(0, (box - tall) / 2);
      fit.lines.forEach((line, i) => ctx.fillText(line, WIDTH / 2, top + i * fit.size * 1.32));
    } });
  };
  // v1.4.0: the address has the same room whether it is on, off or short, so those switches never change the card's height.
  const full = fitLines(addressText(url, true), inner, measure(550), 38, 18);
  const room = full.lines.length * full.size * 1.32;
  const spare = opts.address ? 0 : (48 + room) / 2;

  if (look.band) {
    blocks.push({ h: 210, draw: () => {
      ctx.fillStyle = look.band;
      ctx.fillRect(0, 0, WIDTH, 210);
      ctx.fillStyle = look.head;
      let size = 68;
      for (ctx.font = font(size, 750); size > 28 && ctx.measureText(look.heading).width > inner; size -= 2) ctx.font = font(size - 2, 750);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(look.heading, WIDTH / 2, 108);
    } });
    gap(56);
  } else {
    gap(PAD);
    if (look.heading) {
      words(look.heading, look.head, 750, 70, 40);
      gap(34);
    }
  }
  if (opts.title && title) {
    words(title, look.band ? '#111416' : look.head, 650, 48, 30);
    gap(28);
  }
  gap(spare);
  blocks.push({ h: inner, draw: (y) => {
    code(ctx, url, look, withLogo, PAD, y, inner);
    if (!look.corner) return;
    ctx.fillStyle = look.corner;
    const arm = 130;
    for (const [sx, sy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const cx = PAD - 30 + sx * (inner + 60);
      const cy = y - 30 + sy * (inner + 60);
      rounded(ctx, sx ? cx - arm : cx, sy ? cy - 16 : cy, arm, 16, 8);
      rounded(ctx, sx ? cx - 16 : cx, sy ? cy - arm : cy, 16, arm, 8);
    }
  } });
  if (opts.address) {
    gap(48);
    words(addressText(url, opts.domain), look.muted, 550, 38, 18, room);
  }
  gap(spare);
  if (opts.passcode && passcode) {
    gap(18);
    words(`Passcode: ${passcode}`, look.band ? '#111416' : look.head, 700, 40, 24);
  }
  if (opts.end && closes) {
    gap(18);
    words(closes, look.muted, 550, 34, 20);
  }
  if (look.foot) {
    gap(24);
    words(look.foot, look.muted, 500, 30, 22);
  }
  gap(PAD);

  canvas.width = WIDTH;
  canvas.height = Math.round(blocks.reduce((sum, b) => sum + b.h, 0));
  ctx.fillStyle = look.bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  let y = 0;
  for (const block of blocks) {
    block.draw?.(y);
    y += block.h;
  }
}
