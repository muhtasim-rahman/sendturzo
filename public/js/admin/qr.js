/*
 * Purpose: make a QR code for a link address with no library: byte mode, error correction level M, versions 1 to 10 (up to 213 bytes),
 *   returned as a matrix of dark and light modules, or drawn as one inline SVG path.
 * Added: v1.2.0
 * Notes: the steps are the ones of ISO/IEC 18004: pick the smallest version that fits, add the mode and length bits, pad, split into
 *   blocks, add Reed-Solomon error correction, interleave, draw the fixed patterns (finders, timing, alignment, format and version
 *   bits), place the bits in the zigzag order, and try all 8 masks, keeping the one with the lowest penalty. `qrMatrix` is pure and
 *   tested in tests/client.test.mjs; the whole of it was also checked offline against a real QR decoder. A link address is about 45
 *   bytes, so versions 3 to 4 (29 or 33 modules) are what is used in practice. Throws `qr_too_long` past 213 bytes.
 */
const ECC_PER_BLOCK = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26]; // level M, indexed by version
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const FORMAT_M = 0; // the two format bits of level M
const MAX_VERSION = 10;

const sizeOf = (version) => version * 4 + 17;
const bit = (value, i) => ((value >>> i) & 1) === 1;

function rawModules(version) {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const align = Math.floor(version / 7) + 2;
    result -= (25 * align - 10) * align - 55;
    if (version >= 7) result -= 36;
  }
  return result;
}
const dataCodewords = (version) => Math.floor(rawModules(version) / 8) - ECC_PER_BLOCK[version] * BLOCKS[version];

function alignPositions(version) {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
  const out = [6];
  for (let pos = sizeOf(version) - 7; out.length < count; pos -= step) out.splice(1, 0, pos);
  return out;
}

/* Reed-Solomon over GF(256) with the polynomial 0x11D */
function gfMul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}
function rsDivisor(degree) {
  const result = new Array(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMul(result[j], root);
      if (j + 1 < degree) result[j] ^= result[j + 1];
    }
    root = gfMul(root, 2);
  }
  return result;
}
function rsRemainder(data, divisor) {
  const result = divisor.map(() => 0);
  for (const byte of data) {
    const factor = byte ^ result.shift();
    result.push(0);
    divisor.forEach((coef, i) => {
      result[i] ^= gfMul(coef, factor);
    });
  }
  return result;
}

function encodeData(bytes, version) {
  const bits = [];
  const put = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  put(0b0100, 4);
  put(bytes.length, version >= 10 ? 16 : 8);
  for (const byte of bytes) put(byte, 8);
  const capacity = dataCodewords(version) * 8;
  put(0, Math.min(4, capacity - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  const out = [];
  for (let i = 0; i < bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; out.length < dataCodewords(version); pad ^= 0xec ^ 0x11) out.push(pad);
  return out;
}

function addEccAndInterleave(data, version) {
  const blocks = BLOCKS[version];
  const eccLen = ECC_PER_BLOCK[version];
  const raw = Math.floor(rawModules(version) / 8);
  const short = Math.floor(raw / blocks);
  const shortCount = blocks - (raw % blocks);
  const divisor = rsDivisor(eccLen);
  const parts = [];
  for (let i = 0, at = 0; i < blocks; i++) {
    const length = short - eccLen + (i < shortCount ? 0 : 1);
    const chunk = data.slice(at, at + length);
    at += length;
    parts.push({ data: chunk, ecc: rsRemainder(chunk, divisor) });
  }
  const out = [];
  for (let i = 0; i < short - eccLen + 1; i++) {
    parts.forEach((part, j) => {
      if (i !== short - eccLen || j >= shortCount) out.push(part.data[i]);
    });
  }
  for (let i = 0; i < eccLen; i++) parts.forEach((part) => out.push(part.ecc[i]));
  return out;
}

function penalty(modules, size) {
  let score = 0;
  const lines = [];
  for (let a = 0; a < size; a++) {
    lines.push(modules[a].map((v) => (v ? 1 : 0)));
    lines.push(modules.map((row) => (row[a] ? 1 : 0)));
  }
  for (const line of lines) {
    let run = 1;
    for (let i = 1; i <= size; i++) {
      if (i < size && line[i] === line[i - 1]) run++;
      else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    const text = line.join('');
    for (const pattern of ['10111010000', '00001011101']) {
      for (let at = text.indexOf(pattern); at !== -1; at = text.indexOf(pattern, at + 1)) score += 40;
    }
  }
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const v = modules[y][x];
      if (v === modules[y][x + 1] && v === modules[y + 1][x] && v === modules[y + 1][x + 1]) score += 3;
    }
  }
  const dark = modules.reduce((sum, row) => sum + row.filter(Boolean).length, 0);
  score += (Math.ceil(Math.abs(dark * 20 - size * size * 10) / (size * size)) - 1) * 10;
  return score;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x, y) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => ((((x + y) % 2) + ((x * y) % 3)) % 2) === 0,
];

/**
 * @param {string} text what the code says (a link address)
 * @returns {boolean[][]} rows of modules, true = dark, without the quiet zone
 */
export function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(String(text))];
  let version = 1;
  const needed = (v) => 4 + (v >= 10 ? 16 : 8) + bytes.length * 8;
  while (version <= MAX_VERSION && needed(version) > dataCodewords(version) * 8) version++;
  if (version > MAX_VERSION) throw new Error('qr_too_long');
  const size = sizeOf(version);
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
  const setFixed = (x, y, dark) => {
    modules[y][x] = dark;
    fixed[y][x] = true;
  };

  for (let i = 0; i < size; i++) {
    setFixed(6, i, i % 2 === 0);
    setFixed(i, 6, i % 2 === 0);
  }
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x >= 0 && x < size && y >= 0 && y < size) setFixed(x, y, Math.max(Math.abs(dx), Math.abs(dy)) !== 2 && Math.max(Math.abs(dx), Math.abs(dy)) !== 4);
      }
    }
  };
  finder(3, 3);
  finder(size - 4, 3);
  finder(3, size - 4);
  const align = alignPositions(version);
  align.forEach((ax, i) => {
    align.forEach((ay, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === align.length - 1) || (i === align.length - 1 && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) setFixed(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    });
  });

  const formatBits = (mask) => {
    const data = (FORMAT_M << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    return ((data << 10) | rem) ^ 0x5412;
  };
  const drawFormat = (mask) => {
    const bits = formatBits(mask);
    for (let i = 0; i <= 5; i++) setFixed(8, i, bit(bits, i));
    setFixed(8, 7, bit(bits, 6));
    setFixed(8, 8, bit(bits, 7));
    setFixed(7, 8, bit(bits, 8));
    for (let i = 9; i < 15; i++) setFixed(14 - i, 8, bit(bits, i));
    for (let i = 0; i < 8; i++) setFixed(size - 1 - i, 8, bit(bits, i));
    for (let i = 8; i < 15; i++) setFixed(8, size - 15 + i, bit(bits, i));
    setFixed(8, size - 8, true);
  };
  drawFormat(0); // reserves the cells; the real mask is drawn below
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFixed(a, b, bit(bits, i));
      setFixed(b, a, bit(bits, i));
    }
  }

  const codewords = addEccAndInterleave(encodeData(bytes, version), version);
  let at = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (!fixed[y][x] && at < codewords.length * 8) {
          modules[y][x] = bit(codewords[at >>> 3], 7 - (at & 7));
          at++;
        }
      }
    }
  }

  const apply = (mask) => {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[mask](x, y)) modules[y][x] = !modules[y][x];
  };
  let best = 0;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    apply(mask);
    drawFormat(mask);
    const score = penalty(modules, size);
    if (score < bestScore) {
      best = mask;
      bestScore = score;
    }
    apply(mask);
  }
  apply(best);
  drawFormat(best);
  return modules;
}

/** The code as an SVG element (one path, `currentColor`), with a light quiet zone of `margin` modules. */
export function qrSvg(text, { size = 200, margin = 4, label = '' } = {}) {
  const matrix = qrMatrix(text);
  const span = matrix.length + margin * 2;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${span} ${span}`);
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', label || 'QR code');
  const back = document.createElementNS(ns, 'rect');
  back.setAttribute('width', String(span));
  back.setAttribute('height', String(span));
  back.setAttribute('fill', '#fff');
  const path = document.createElementNS(ns, 'path');
  let d = '';
  matrix.forEach((row, y) => {
    for (let x = 0; x < row.length; ) {
      if (!row[x]) {
        x++;
        continue;
      }
      let end = x;
      while (end < row.length && row[end]) end++;
      d += `M${x + margin} ${y + margin}h${end - x}v1h-${end - x}z`;
      x = end;
    }
  });
  path.setAttribute('d', d);
  path.setAttribute('fill', '#000');
  svg.append(back, path);
  return svg;
}
