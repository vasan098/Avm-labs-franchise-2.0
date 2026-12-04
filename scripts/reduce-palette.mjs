// Collapses the site's ~290 colours onto a small palette:
// navy/indigo brand ramp + one gold accent + neutral ramp + green (success) + red (errors only).
import fs from 'node:fs';
import path from 'node:path';

const root = process.argv[2];
const toRGB = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));

const RAMPS = {
  // [min lightness, colour] — first match from the top wins
  brand: [
    [0.95, '#F3F2FB'],
    [0.88, '#E4E2F6'],
    [0.72, '#C7C3EC'],
    [0.6, '#8F88EA'],
    [0.5, '#5A52D5'],
    [0.42, '#4338CA'],
    [0.22, '#2A2366'],
    [0, '#171242'],
  ],
  neutral: [
    [0.985, '#FFFFFF'],
    [0.95, '#F7F7FA'],
    [0.9, '#ECEBF2'],
    [0.8, '#DCDAE6'],
    [0.6, '#A9A6BD'],
    [0.4, '#6B6884'],
    [0.2, '#3F3B5C'],
    [0, '#1A1638'],
  ],
  gold: [
    [0.93, '#FDF3DC'],
    [0.78, '#F8D98A'],
    [0.5, '#F5B027'],
    [0, '#9A6416'],
  ],
  green: [
    [0.9, '#E7F6EF'],
    [0.4, '#059669'],
    [0, '#047857'],
  ],
  red: [
    [0.9, '#FDECEC'],
    [0.6, '#F0A3A3'],
    [0, '#B91C1C'],
  ],
};

// Tailwind red family — the only reds used for errors/remove actions.
const ERROR_REDS = new Set(['B91C1C', 'DC2626', 'EF4444', 'FEE2E2', 'FECACA', 'FEF2F2', '991B1B', 'F87171', 'FCA5A5', '7F1D1D']);

function hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0));
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return { h, s, l };
}

// Perceived lightness (CIE L*), so a colour keeps its contrast against its background.
function lstar(r, g, b) {
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const y = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return y > 216 / 24389 ? 116 * Math.cbrt(y) - 16 : (24389 / 27) * y;
}
const hexL = (hex) => lstar(...toRGB(hex.slice(1)));
let SRC = [0, 0, 0];
function pick(ramp) {
  const target = lstar(...SRC);
  let best = null, bd = Infinity;
  for (const [, c] of RAMPS[ramp]) {
    const d = Math.abs(hexL(c) - target);
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}

function mapRGB(r, g, b) {
  const hex = [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
  const { h, s, l } = hsl(r, g, b);
  SRC = [r, g, b];
  if (l >= 0.985) return '#FFFFFF';
  if (l <= 0.03) return '#0B0920';
  if (ERROR_REDS.has(hex)) return pick('red', l);
  // low chroma (tinted greys used for text, borders, surfaces) -> neutral ramp
  if ((Math.max(r, g, b) - Math.min(r, g, b)) / 255 < 0.2 || s < 0.14) return pick('neutral', l);
  if (h >= 95 && h <= 170) return pick('green', l);
  // warm hues (gold, amber, orange, coral, rose) -> the single gold accent
  if (h < 70 || h >= 335) return pick('gold', l);
  return pick('brand', l);
}


function transform(src, isCss) {
  // #rgb, #rrggbb, #rrggbbaa (also %23-encoded inside data URIs)
  src = src.replace(/(#|%23)([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g, (m, pre, hex) => {
    if (hex.length === 3 && !isCss) return m;
    let full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
    const alpha = full.length === 8 ? full.slice(6) : '';
    const out = mapRGB(...toRGB(full.slice(0, 6))).slice(1);
    return pre + out + alpha;
  });
  // rgb()/rgba() with comma or space syntax
  src = src.replace(/rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})\s*([,/]\s*[\d.]+%?)?\s*\)/g, (m, r, g, b, a) => {
    const [nr, ng, nb] = toRGB(mapRGB(+r, +g, +b).slice(1));
    if (a) return `rgba(${nr}, ${ng}, ${nb}, ${a.replace(/^[,/]\s*/, '')})`;
    return `rgb(${nr}, ${ng}, ${nb})`;
  });
  return src;
}

const targets = [];
const walk = (dir, exts) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, exts);
    else if (exts.includes(path.extname(e.name))) targets.push(p);
  }
};
walk(path.join(root, 'css'), ['.css']);
walk(path.join(root, 'src'), ['.css', '.jsx', '.js']);
targets.push(path.join(root, 'index.html'));

let changed = 0;
for (const f of targets) {
  const before = fs.readFileSync(f, 'utf8');
  const after = transform(before, f.endsWith('.css'));
  if (after !== before) { fs.writeFileSync(f, after); changed++; }
}
console.log(`rewrote ${changed} files`);
