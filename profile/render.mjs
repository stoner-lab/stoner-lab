#!/usr/bin/env node
/**
 * profile/render.mjs
 * ---------------------------------------------------------------------------
 * Draws every card twice (light + dark) into profile/cards/ and writes README.md.
 *
 * Rules this file obeys (see SPEC.md):
 *   - no JavaScript inside the SVGs, only CSS keyframes
 *   - JetBrains Mono embedded as base64, subset per card with `subset-font`
 *   - every card loops with a 12s period, rest state = finished card
 *   - prefers-reduced-motion: reduce -> finished card, no movement
 *   - no network access at render time, no Math.random (output is deterministic)
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CARDS_DIR = path.join(HERE, 'cards');
const DATA_FILE = path.join(HERE, 'data', 'github.json');
const CONFIG_FILE = path.join(HERE, 'config.json');
const FONT_FILE = path.join(HERE, 'fonts', 'JetBrainsMono.ttf');
const README_FILE = path.join(ROOT, 'README.md');

// ---------------------------------------------------------------------------
// palette
// ---------------------------------------------------------------------------

const PAL = {
  light: {
    card: '#FBF3EC',
    border: '#EAD3CC',
    text: '#1E0B0C',
    sub: '#7A5E5A',
    tile: '#F5E7E2',
    // spec ramp: #F1E2DD #F7C6BF #F08A80 #E1141A #9A0B10, extended to 7 shades
    ramp: ['#F1E2DD', '#F7C6BF', '#F4A9A1', '#F08A80', '#E1141A', '#C11016', '#9A0B10'],
    sweep: '#FFFFFF',
    onAccent: '#FBF3EC',
  },
  dark: {
    card: '#140A0B',
    border: '#2E1A1C',
    text: '#FBF3EC',
    sub: '#A98F8B',
    tile: '#1D0E0F',
    // spec ramp: #24100F #5A0D12 #9A1218 #E1141A #FF5A5E, extended to 7 shades
    ramp: ['#24100F', '#3A0F12', '#5A0D12', '#7C1015', '#9A1218', '#E1141A', '#FF5A5E'],
    sweep: '#FFFFFF',
    onAccent: '#140A0B',
  },
};

const THEMES = ['light', 'dark'];
const MONO_ADVANCE = 0.6; // JetBrains Mono advance width, in em

// ---------------------------------------------------------------------------
// animation engine: one 12s cycle for every card
// build (0 -> 3.1s) | hold (-> 10.5s) | clear (-> 11.1s) | empty (-> 12s)
// ---------------------------------------------------------------------------

const DUR = 12;
const BUILD = 3.1;
const HOLD = 10.5;
const CLEAR = 11.1;

const round = (v, p = 2) => {
  const f = 10 ** p;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
};
const n = (v) => String(round(v));

/** Build one @keyframes block from [t, cssDeclarations] pairs (t in seconds). */
function keyframes(name, frames) {
  const map = new Map();
  for (const [t, css] of frames) {
    const clamped = round(Math.max(0, Math.min(DUR, t)), 3);
    map.set(clamped, css);
  }
  const times = [...map.keys()].sort((a, b) => a - b);
  const body = times.map((t) => `${round((t / DUR) * 100, 3)}%{${map.get(t)}}`).join('');
  return `@keyframes ${name}{${body}}`;
}

/**
 * Register a staggered animation on a card.
 * Returns `cls(bucket)` -> the class name to put on an element.
 */
function addAnim(card, { prefix, buckets, from = 0, to = BUILD, frames }) {
  const count = Math.max(1, buckets);
  for (let b = 0; b < count; b++) {
    const delay = count === 1 ? from : from + (b * (to - from)) / (count - 1);
    const name = `${prefix}${b}`;
    card.css.push(keyframes(name, frames(delay)));
    card.css.push(
      `.${name}{animation:${name} ${DUR}s linear infinite;animation-fill-mode:both}`
    );
  }
  return (b) => `${prefix}${Math.max(0, Math.min(count - 1, Math.round(b)))}`;
}

const EXIT = `opacity:0;transform:scale(.55)`;

/** squares / tiles popping in one after another */
const popFrames = (d) => [
  [0, 'opacity:0;transform:scale(.2)'],
  [d, 'opacity:0;transform:scale(.2)'],
  [d + 0.14, 'opacity:1;transform:scale(1.16)'],
  [d + 0.42, 'opacity:1;transform:scale(1)'],
  [HOLD, 'opacity:1;transform:scale(1)'],
  [HOLD + 0.35, EXIT],
  [DUR, 'opacity:0;transform:scale(.2)'],
];

/** stack tiles flipping in */
const flipFrames = (d) => [
  [0, 'opacity:.15;transform:scaleX(.04)'],
  [d, 'opacity:.15;transform:scaleX(.04)'],
  [d + 0.2, 'opacity:1;transform:scaleX(1.06)'],
  [d + 0.45, 'opacity:1;transform:scaleX(1)'],
  [HOLD, 'opacity:1;transform:scaleX(1)'],
  [HOLD + 0.35, 'opacity:0;transform:scaleX(.04)'],
  [DUR, 'opacity:.15;transform:scaleX(.04)'],
];

/** stats blocks dropping in from above */
const dropFrames = (d) => [
  [0, 'opacity:0;transform:translateY(-14px)'],
  [d, 'opacity:0;transform:translateY(-14px)'],
  [d + 0.16, 'opacity:1;transform:translateY(1.5px)'],
  [d + 0.34, 'opacity:1;transform:translateY(0)'],
  [HOLD, 'opacity:1;transform:translateY(0)'],
  [HOLD + 0.35, 'opacity:0;transform:translateY(-8px)'],
  [DUR, 'opacity:0;transform:translateY(-14px)'],
];

/** text rows: fade + small slide */
const rowFrames = (d) => [
  [0, 'opacity:0;transform:translateX(-6px)'],
  [d, 'opacity:0;transform:translateX(-6px)'],
  [d + 0.3, 'opacity:1;transform:translateX(0)'],
  [HOLD, 'opacity:1;transform:translateX(0)'],
  [HOLD + 0.3, 'opacity:0;transform:translateX(4px)'],
  [DUR, 'opacity:0;transform:translateX(-6px)'],
];

/** bars/columns growing from the bottom */
const riseFrames = (d) => [
  [0, 'opacity:.12;transform:scaleY(.02)'],
  [d, 'opacity:.12;transform:scaleY(.02)'],
  [d + 0.5, 'opacity:1;transform:scaleY(1.02)'],
  [d + 0.62, 'opacity:1;transform:scaleY(1)'],
  [HOLD, 'opacity:1;transform:scaleY(1)'],
  [HOLD + 0.35, 'opacity:0;transform:scaleY(.2)'],
  [DUR, 'opacity:.12;transform:scaleY(.02)'],
];

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------

const esc = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const fmt = (v) => {
  const s = String(Math.round(Number(v) || 0));
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
};

/** short fake git hash, derived from the text itself (stable) */
function shortHash(text, len = 7) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = (h1 ^ c) * 0x01000193;
    h1 >>>= 0;
    h2 = (h2 + c * (i + 7)) >>> 0;
    h2 = ((h2 << 5) | (h2 >>> 27)) >>> 0;
  }
  const hex = (h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')).slice(0, len);
  return /^[0-9]/.test(hex) ? 'a' + hex.slice(1) : hex;
}

/** deterministic PRNG (mulberry32) — used for sample data only */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const iso = (d) => d.toISOString().slice(0, 10);

// ---------------------------------------------------------------------------
// icons (simple-icons + a couple of line icons for brands it dropped)
// ---------------------------------------------------------------------------

const ICON_BY_SLUG = new Map();
const token = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
for (const value of Object.values(simpleIcons)) {
  if (!value || typeof value !== 'object' || typeof value.path !== 'string') continue;
  ICON_BY_SLUG.set(String(value.slug).toLowerCase(), value);
  ICON_BY_SLUG.set(token(value.title), value);
  ICON_BY_SLUG.set(token(value.slug), value);
}

function findIcon(name) {
  if (!name) return null;
  return ICON_BY_SLUG.get(String(name).toLowerCase()) || ICON_BY_SLUG.get(token(name)) || null;
}

/** drawn by hand when simple-icons has no logo (e.g. LinkedIn is not in v16) */
const LINE_ICONS = {
  linkedin: {
    title: 'LinkedIn',
    viewBox: '0 0 24 24',
    d: 'M4 4h16v16H4z M7.6 10.2v6.2 M7.6 7.3v.1 M11.4 16.4v-6.2 M11.4 12.7c0-1.4.9-2.4 2.3-2.4 1.5 0 2.3 1 2.3 2.6v3.5',
    stroke: true,
  },
  globe: {
    title: 'Website',
    viewBox: '0 0 24 24',
    d: 'M12 3.2a8.8 8.8 0 1 0 0 17.6a8.8 8.8 0 0 0 0-17.6 M3.4 12h17.2 M12 3.2c2.6 2.4 3.9 5.4 3.9 8.8s-1.3 6.4-3.9 8.8c-2.6-2.4-3.9-5.4-3.9-8.8s1.3-6.4 3.9-8.8',
    stroke: true,
  },
  mail: {
    title: 'Email',
    viewBox: '0 0 24 24',
    d: 'M3.4 6.6h17.2v10.8H3.4z M3.8 7.1l8.2 6.1l8.2-6.1',
    stroke: true,
  },
  doc: {
    title: 'Document',
    viewBox: '0 0 24 24',
    d: 'M6.4 3.4h7.6l3.6 3.6v13.6H6.4z M13.8 3.6v3.8h3.8 M9 12h6 M9 15.4h6',
    stroke: true,
  },
};

/** returns svg markup for an icon scaled into a size x size box (internal, no href) */
function iconMarkup(name, { x, y, size, color, strokeWidth = 1.9 }) {
  const brand = findIcon(name);
  if (brand) {
    const scale = size / 24;
    return `<g transform="translate(${n(x)} ${n(y)}) scale(${round(scale, 4)})" fill="${color}"><path d="${brand.path}"/></g>`;
  }
  const line = LINE_ICONS[token(name)] || LINE_ICONS.globe;
  const scale = size / 24;
  return `<g transform="translate(${n(x)} ${n(y)}) scale(${round(scale, 4)})" fill="none" stroke="${color}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"><path d="${line.d}"/></g>`;
}

// ---------------------------------------------------------------------------
// font subsetting (cache by exact char set -> deterministic output)
// ---------------------------------------------------------------------------

let FONT_BUF = null;
const SUBSET_CACHE = new Map();

async function fontFace(texts) {
  const chars = [...new Set(texts.join(''))].sort().join('');
  const needed = chars.length ? chars : '0123456789';
  if (SUBSET_CACHE.has(needed)) return SUBSET_CACHE.get(needed);
  if (!FONT_BUF) FONT_BUF = await fsp.readFile(FONT_FILE);
  const out = await subsetFont(FONT_BUF, needed, { targetFormat: 'woff2' });
  const b64 = Buffer.from(out).toString('base64');
  SUBSET_CACHE.set(needed, b64);
  return b64;
}

// ---------------------------------------------------------------------------
// card shell
// ---------------------------------------------------------------------------

function newCard(w, h, label) {
  return { w, h, label, body: [], css: [], texts: [] };
}

function paint(card, s) {
  card.body.push(s);
}

function text(card, s) {
  card.texts.push(s);
  return s;
}

function svgDoc(card, theme) {
  const pal = PAL[theme];
  const shades = pal.ramp.map((c, i) => `.s${i}{fill:${c}}`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${card.w}" height="${card.h}" viewBox="0 0 ${card.w} ${card.h}" role="img" aria-label="${esc(card.label)}">
<title>${esc(card.label)}</title>
<style>
@font-face{font-family:"JBM";src:url("data:font/woff2;base64,${card.fontB64}") format("woff2");font-weight:100 800;font-style:normal;font-display:block}
text{font-family:"JBM",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.card{fill:${pal.card}}
.bd{fill:none;stroke:${pal.border};stroke-width:2}
.tx{fill:${pal.text}}
.sb{fill:${pal.sub}}
.ac{fill:${pal.ramp[5]}}
.tl{fill:${pal.tile}}
.pf{transform-box:fill-box;transform-origin:center}
.pb{transform-box:fill-box;transform-origin:center bottom}
${shades}
${card.css.join('\n')}
@media (prefers-reduced-motion: reduce){*{animation:none !important}}
</style>
<rect class="card" x="1" y="1" width="${card.w - 2}" height="${card.h - 2}" rx="18"/>
${card.body.join('\n')}
<rect class="bd" x="1" y="1" width="${card.w - 2}" height="${card.h - 2}" rx="18"/>
</svg>
`;
}

/**
 * Guards the bug class that shipped once: a reduced-motion rule that nulled
 * `transform` on `*` also killed the `transform` presentation attribute on every
 * icon group, so every logo collapsed into the top-left corner. Static placement
 * in these cards lives in attributes, never in CSS, and CSS must never touch it.
 */
function assertPlacementSafe(name, theme, svg) {
  const problems = [];
  // no CSS rule may set transform on a universal selector (that beats the attributes)
  for (const rule of svg.matchAll(/@media[^{]*\{((?:[^{}]*\{[^{}]*\})*)\}/g)) {
    for (const inner of rule[1].matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (inner[1].trim() === '*' && /(^|;|\s)transform\s*:/.test(inner[2])) {
        problems.push('universal rule sets transform');
      }
    }
  }
  // nor anywhere with !important (that would beat an attribute too)
  for (const decl of svg.matchAll(/([^{};]*transform[^{};]*)\s*!important/g)) {
    problems.push(`!important on transform: ${decl[1].trim().slice(0, 60)}`);
  }
  // no inline style attributes at all: styles would be overridable the same way
  if (/\sstyle\s*=/.test(svg)) problems.push('inline style attribute');
  // every icon wrapper (<g …><path …/>) must keep its transform attribute
  for (const g of svg.matchAll(/<g ([^>]*)><path /g)) {
    if (!/\btransform="/.test(g[1])) problems.push('icon group without transform attribute');
  }
  if (problems.length) {
    throw new Error(`unsafe CSS in ${name}-${theme}.svg: ${problems.join('; ')}`);
  }
}

const R = (x, y, w, h, rx, cls, extra = '') =>
  `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(rx)}" class="${cls}"${extra ? ' ' + extra : ''}/>`;

const T = (x, y, size, cls, str, extra = '') =>
  `<text x="${n(x)}" y="${n(y)}" font-size="${n(size)}" class="${cls}"${extra ? ' ' + extra : ''}>${esc(str)}</text>`;

function title(card, label, sub, subRight = card.w - 44) {
  paint(card, T(44, 56, 17, 'tx', text(card, label), 'font-weight="700"'));
  if (sub) paint(card, T(subRight, 56, 12, 'sb', text(card, sub), 'text-anchor="end"'));
}

/** width the "Sample data" pill takes, so a title can make room for it */
const SAMPLE_PILL_W = 'Sample data'.length * 6.6 + 22;

/** the small "Sample data" pill the spec asks for */
function samplePill(card, x, y) {
  const label = text(card, 'Sample data');
  const w = label.length * 6.6 + 22;
  paint(
    card,
    `<g>${R(x - w, y - 15, w, 24, 8, 'tl')}${R(x - w, y - 15, w, 24, 8, 'bd')}${T(
      x - w / 2,
      y + 2,
      11,
      'sb',
      label,
      'text-anchor="middle"'
    )}</g>`
  );
}

// ---------------------------------------------------------------------------
// face: avatar.jpg (40x40) or a deterministic procedural placeholder
// ---------------------------------------------------------------------------

const AVATAR_CANDIDATES = ['avatar.jpg', 'avatar.jpeg', 'avatar.png', 'avatar.webp'];

// optional face box, so a photo whose face is not at the top still reads as a face.
// config.json: "avatarCrop": { "left": 370, "top": 230, "width": 460, "height": 460 }
// (pixels of the source image; any missing side falls back to a centred square)
function avatarCropBox(meta) {
  let cfg = null;
  try {
    cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {
    return null;
  }
  const c = cfg && cfg.avatarCrop;
  if (!c || typeof c !== 'object') return null;
  const side = Math.min(meta.width, meta.height);
  const wantW = Number.isFinite(c.width) ? c.width : side;
  const wantH = Number.isFinite(c.height) ? c.height : wantW;
  const width = Math.max(1, Math.min(Math.round(wantW), meta.width));
  const height = Math.max(1, Math.min(Math.round(wantH), meta.height));
  const wantLeft = Number.isFinite(c.left) ? c.left : (meta.width - width) / 2;
  const wantTop = Number.isFinite(c.top) ? c.top : (meta.height - height) / 2;
  const clamp = (v, max) => Math.max(0, Math.min(Math.round(v), max));
  return {
    left: clamp(wantLeft, meta.width - width),
    top: clamp(wantTop, meta.height - height),
    width,
    height,
  };
}

function placeholderFace() {
  // a deterministic 40x40 portrait: head, hair cap, eyes, nose, mouth.
  // no randomness, no network — same pixels on every machine and every run.
  const N = 40;
  const lum = new Float64Array(N * N);
  const inHead = (x, y) => {
    const cx = (x + 0.5 - 20) / 12.6;
    const cy = (y + 0.5 - 21.5) / 15.2;
    return cx * cx + cy * cy <= 1;
  };
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let v = 240; // bright background -> empty squares
      if (inHead(x, y)) {
        v = 196 - Math.round(Math.abs(x + 0.5 - 20) * 1.6); // skin, shaded to the sides
        if (y <= 13) v = 62; // hair cap
        if (y === 15 && ((x >= 13 && x <= 16) || (x >= 23 && x <= 26))) v = 96; // brows
        if ((y === 18 || y === 19) && ((x >= 13 && x <= 15) || (x >= 24 && x <= 26))) v = 30; // eyes
        if (x >= 19 && x <= 21 && y >= 22 && y <= 25) v = 168; // nose
        if (y === 28 && x >= 16 && x <= 23) v = 104; // mouth
        if (y === 29 && x >= 17 && x <= 22) v = 120;
        if (y >= 33 && inHead(x, y) && (x < 12 || x > 27)) v = 178; // jaw
      }
      lum[y * N + x] = v;
    }
  }
  return lum;
}

// optional posterised reading of a flat/cartoon avatar: fur, face plate, outlines and
// background are told apart by saturation instead of luminance, which keeps the face
// legible when the drawing has heavy texture. config.json: "avatarMode": "mask".
function maskFaceLum(rgb, w, h) {
  const lum = new Float64Array(40 * 40);
  const counts = [];
  for (let cy = 0; cy < 40; cy++) {
    for (let cx = 0; cx < 40; cx++) {
      const x0 = Math.floor((cx * w) / 40);
      const x1 = Math.max(x0 + 1, Math.floor(((cx + 1) * w) / 40));
      const y0 = Math.floor((cy * h) / 40);
      const y1 = Math.max(y0 + 1, Math.floor(((cy + 1) * h) / 40));
      const tally = [0, 0, 0, 0]; // bg, fur, face, dark
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * w + x) * 3;
          const r = rgb[i];
          const g = rgb[i + 1];
          const b = rgb[i + 2];
          const mx = Math.max(r, g, b);
          const mn = Math.min(r, g, b);
          const sat = mx === 0 ? 0 : (mx - mn) / mx;
          const l = 0.299 * r + 0.587 * g + 0.114 * b;
          let c;
          if (l < 62) c = 3; // ink outlines, eyes, mouth
          else if (b - r > 25 && b > 120) c = 0; // light backdrop
          else if (l > 200 && sat < 0.25) c = 0;
          else if (sat < 0.2 && l < 205) c = 2; // the face plate
          else c = 1; // fur / body
          tally[c]++;
        }
      }
      let best = 0;
      for (let k = 1; k < 4; k++) if (tally[k] > tally[best]) best = k;
      counts.push(best);
      // 255 = empty square, 0 = full square. features read as the brightest squares.
      lum[cy * 40 + cx] = { 0: 255, 1: 150, 2: 205, 3: 20 }[best];
    }
  }
  return lum;
}

let FACE_PROMISE = null;

async function loadFace() {
  if (FACE_PROMISE) return FACE_PROMISE;
  FACE_PROMISE = (async () => {
    let cfg = {};
    try {
      cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    } catch {
      cfg = {};
    }
    for (const name of AVATAR_CANDIDATES) {
      const file = path.join(HERE, name);
      if (fs.existsSync(file)) {
        const img = sharp(file);
        const meta = await img.metadata();
        const box = avatarCropBox(meta);
        const piped = box ? img.extract(box) : img;
        if (cfg.avatarMode === 'mask') {
          const w = box ? box.width : meta.width;
          const h = box ? box.height : meta.height;
          const { data } = await piped.removeAlpha().raw().toBuffer({ resolveWithObject: true });
          return { lum: maskFaceLum(data, w, h), source: `${path.basename(file)} (mask)` };
        }
        const { data } = await piped
          .resize(40, 40, { fit: 'cover', position: box ? 'centre' : 'top' })
          .greyscale()
          .raw()
          .toBuffer({ resolveWithObject: true });
        return { lum: Float64Array.from(data), source: path.basename(file) };
      }
    }
    console.warn(
      'warn: profile/avatar.jpg not found -> using the deterministic procedural placeholder face'
    );
    return { lum: placeholderFace(), source: 'placeholder' };
  })();
  return FACE_PROMISE;
}

// ---------------------------------------------------------------------------
// 5x7 pixel font for the name
// ---------------------------------------------------------------------------

const PIXEL_FONT = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.###.', '#...#', '#....', '#.###', '#...#', '#...#', '.###.'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '#####'],
  J: ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#...#', '#...#', '#...#', '#...#'],
  N: ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#...#', '#.#.#', '##.##', '#...#'],
  X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
  Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  0: ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
  1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  2: ['.###.', '#...#', '....#', '..##.', '.#...', '#....', '#####'],
  3: ['#####', '...#.', '..#..', '...#.', '....#', '#...#', '.###.'],
  4: ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  6: ['..##.', '.#...', '#....', '####.', '#...#', '#...#', '.###.'],
  7: ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  9: ['.###.', '#...#', '#...#', '.####', '....#', '...#.', '.##..'],
  '-': ['.....', '.....', '.....', '#####', '.....', '.....', '.....'],
  '.': ['.....', '.....', '.....', '.....', '.....', '.....', '..#..'],
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
};

/** returns { cols, rows, bits:Set("x,y") } for a string in the 5x7 font */
function pixelText(str) {
  const glyphs = [...String(str).toUpperCase()].map((ch) => PIXEL_FONT[ch] || PIXEL_FONT[' ']);
  const bits = new Set();
  let col = 0;
  glyphs.forEach((rows, gi) => {
    if (gi > 0) col += 1; // one column of spacing between letters
    rows.forEach((line, y) => {
      for (let x = 0; x < line.length; x++) if (line[x] === '#') bits.add(`${col + x},${y}`);
    });
    col += 5;
  });
  return { cols: Math.max(1, col), rows: 7, bits };
}

// ---------------------------------------------------------------------------
// 1. header
// ---------------------------------------------------------------------------

async function cardHeader(theme, cfg) {
  const pal = PAL[theme];
  const card = newCard(1280, 420, 'Header card — face and name drawn as contribution squares');
  const face = await loadFace();

  // ---- face grid: 40x40 squares, 7 shades, ramp flipped between themes
  const CELL = 7;
  const GAP = 2;
  const FX = 40;
  const FY = 30;
  const N = 40;
  const lum = face.lum;
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < lum.length; i++) {
    if (lum[i] < lo) lo = lum[i];
    if (lum[i] > hi) hi = lum[i];
  }
  const span = hi - lo || 1;

  const colsOf = 16;
  const faceCls = addAnim(card, { prefix: 'hf', buckets: colsOf, frames: popFrames });

  const byShade = new Map();
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const v = lum[y * N + x];
      const level = Math.round(((v - lo) / span) * 6); // 0 = darkest 6 = brightest
      // both themes: brightest pixels become empty squares, darkest become full squares.
      // the ramp itself is flipped between themes, so the face reads in either one.
      const shade = 6 - level;
      const bucket = Math.floor((x / N) * colsOf);
      const key = shade;
      if (!byShade.has(key)) byShade.set(key, []);
      byShade.get(key).push([x, y, bucket]);
    }
  }
  const faceParts = [];
  for (const shade of [...byShade.keys()].sort((a, b) => a - b)) {
    for (const [x, y, bucket] of byShade.get(shade)) {
      faceParts.push(
        R(FX + x * (CELL + GAP), FY + y * (CELL + GAP), CELL, CELL, 1.6, `s${shade} pf ${faceCls(bucket)}`)
      );
    }
  }
  paint(card, `<g>${faceParts.join('')}</g>`);

  // ---- name in the 5x7 pixel font, on a random contribution graph
  const shortName = String(cfg.identity?.shortName || cfg.username || 'YOU').slice(0, 8);
  const name = pixelText(shortName);
  const NC = 9;
  const NG = 2;
  const NX = 458;
  const NY = 118;
  const nameW = name.cols * NC + (name.cols - 1) * NG;
  const nameH = name.rows * NC + (name.rows - 1) * NG;

  const rand = rng(0x5eed);
  const bgCls = addAnim(card, { prefix: 'hnb', buckets: 8, from: 0, to: 1.1, frames: popFrames });
  const litCls = addAnim(card, { prefix: 'hnl', buckets: 18, from: 1.2, to: BUILD, frames: popFrames });

  const nameParts = [];
  for (let y = 0; y < name.rows; y++) {
    for (let x = 0; x < name.cols; x++) {
      const px = NX + x * (NC + NG);
      const py = NY + y * (NC + NG);
      if (name.bits.has(`${x},${y}`)) {
        const bucket = Math.floor((x / name.cols) * 18);
        nameParts.push(R(px, py, NC, NC, 1.8, `s6 pf ${litCls(bucket)}`));
      } else {
        // random contribution-graph texture underneath
        const r = rand();
        const shade = r > 0.94 ? 1 : 0;
        nameParts.push(R(px, py, NC, NC, 1.8, `s${shade} pf ${bgCls(Math.floor((x / name.cols) * 8))}`));
      }
    }
  }

  // soft light sweeping across the lit name
  const sweepId = 'sweepGrad';
  const clipId = 'nameClip';
  paint(
    card,
    `<defs><linearGradient id="${sweepId}" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${pal.sweep}" stop-opacity="0"/><stop offset="0.5" stop-color="${pal.sweep}" stop-opacity="0.5"/><stop offset="1" stop-color="${pal.sweep}" stop-opacity="0"/></linearGradient><clipPath id="${clipId}"><rect x="${NX}" y="${NY}" width="${nameW}" height="${nameH}" rx="4"/></clipPath></defs>`
  );
  paint(card, `<g>${nameParts.join('')}</g>`);
  card.css.push(
    keyframes('sweep', [
      [0, 'opacity:0;transform:translateX(-70px)'],
      [2.6, 'opacity:0;transform:translateX(-70px)'],
      [3.2, 'opacity:.9;transform:translateX(-70px)'],
      [5.0, 'opacity:.9;transform:translateX(' + n(nameW - 20) + 'px)'],
      [5.4, 'opacity:0;transform:translateX(' + n(nameW + 20) + 'px)'],
      [DUR, 'opacity:0;transform:translateX(' + n(nameW + 20) + 'px)'],
    ]),
    `#sweepRect{animation:sweep ${DUR}s linear infinite}`
  );
  paint(
    card,
    `<g clip-path="url(#${clipId})"><rect id="sweepRect" x="${NX}" y="${NY}" width="70" height="${nameH}" fill="url(#${sweepId})" opacity="0"/></g>`
  );

  // ---- role / location / handle
  // divider of squares under the name
  const div = [];
  for (let i = 0; i < 22; i++) {
    div.push(R(NX + i * 11, 210, 6, 6, 1.5, `s${i < 15 ? 4 : 1}`));
  }
  paint(card, `<g>${div.join('')}</g>`);

  paint(card, R(NX, 235, 11, 11, 3.5, 's6'));
  paint(card, T(NX + 24, 248, 25, 'tx', text(card, cfg.identity?.role || 'Developer'), 'font-weight="700"'));
  paint(card, T(NX, 286, 15, 'sb', text(card, cfg.identity?.location || 'Earth')));
  paint(card, T(NX, 320, 14, 'ac', text(card, '@' + (cfg.username || 'your-username'))));

  return card;
}

// ---------------------------------------------------------------------------
// 2. about — git log --graph
// ---------------------------------------------------------------------------

function cardAbout(theme, cfg) {
  const pal = PAL[theme];
  const card = newCard(1280, 332, 'About card — git log --graph of the last four things I shipped');
  title(card, 'git log --graph', 'about');

  const commits = (cfg.identity?.about || []).slice(0, 4);
  const rowH = 52;
  const top = 102;
  const rows = commits.length || 1;
  const rowCls = addAnim(card, { prefix: 'gl', buckets: Math.max(rows, 6), from: 0.15, to: BUILD - 0.6, frames: rowFrames });
  const lineCls = addAnim(card, { prefix: 'gb', buckets: Math.max(rows, 6), from: 0, to: BUILD - 0.9, frames: popFrames });

  const body = [];
  commits.forEach((commit, i) => {
    const y = top + i * rowH;
    const bucket = Math.round((i / Math.max(1, rows - 1 || 1)) * (Math.max(rows, 6) - 1));
    const hash = shortHash(String(commit.message) + i);
    const isHead = i === 0;
    const cols = [];
    // graph column: node + the branch line drawn down as squares
    cols.push(R(52, y - 13, 14, 14, 4, `s${isHead ? 6 : 4} pf ${lineCls(bucket)}`));
    if (i < rows - 1) {
      let k = 0;
      for (let ly = y + 5; ly <= y + rowH - 20; ly += 7, k++) {
        cols.push(R(58.5, ly, 3, 3, 1, `s${k % 2 ? 2 : 3} pf ${lineCls(bucket)}`));
      }
    }
    const tx = 88;
    cols.push(T(tx, y, 15, 'sb', text(card, hash)));
    let cursor = tx + hash.length * 9 + 14;
    if (isHead) {
      const head = text(card, '(HEAD -> main)');
      cols.push(T(cursor, y, 15, 'ac', head, 'font-weight="700"'));
      cursor += head.length * 9 + 12;
    }
    const msg = text(card, String(commit.message));
    cols.push(T(cursor, y, 15, 'tx', msg));
    cols.push(
      T(card.w - 44, y, 12, 'sb', text(card, String(commit.date || '')), 'text-anchor="end"')
    );
    body.push(`<g class="pf ${rowCls(bucket)}">${cols.join('')}</g>`);
  });

  paint(card, `<g>${body.join('')}</g>`);
  paint(card, T(44, card.h - 24, 12, 'sb', text(card, 'short hashes derived from the message text')));
  return card;
}

// ---------------------------------------------------------------------------
// 3. stack — 8 tiles per row, logo + name, flipping in
// ---------------------------------------------------------------------------

function cardStack(theme, cfg) {
  const pal = PAL[theme];
  const card = newCard(1280, 280, 'Stack card — the tools I reach for, as flipping tiles');
  title(card, 'stack', `${Math.min(16, (cfg.identity?.stack || []).length)} tools`);

  const items = (cfg.identity?.stack || []).slice(0, 16);
  const PER = 8;
  const rows = Math.ceil(items.length / PER) || 1;
  const TW = 138;
  const TH = 78;
  const GAP = 12;
  const startX = (card.w - (PER * TW + (PER - 1) * GAP)) / 2;
  const flipCls = addAnim(card, { prefix: 'sk', buckets: 16, from: 0, to: BUILD - 0.5, frames: flipFrames });

  const parts = [];
  items.forEach((raw, i) => {
    const name = typeof raw === 'string' ? raw : raw.name;
    const iconName = typeof raw === 'string' ? raw : raw.icon || raw.name;
    const col = i % PER;
    const row = Math.floor(i / PER);
    const x = startX + col * (TW + GAP);
    const y = 84 + row * (TH + 14);
    const tile = [];
    tile.push(R(x, y, TW, TH, 12, 'tl'));
    tile.push(R(x, y, TW, TH, 12, 'bd'));
    tile.push(iconMarkup(iconName, { x: x + TW / 2 - 15, y: y + 13, size: 30, color: pal.text }));
    const label = text(card, String(name));
    const fs = label.length > 14 ? 10 : label.length > 11 ? 11 : 12;
    tile.push(T(x + TW / 2, y + TH - 15, fs, 'tx', label, 'text-anchor="middle"'));
    parts.push(`<g class="pf ${flipCls(Math.round((i / Math.max(1, items.length - 1)) * 15))}">${tile.join('')}</g>`);
  });

  paint(card, `<g>${parts.join('')}</g>`);
  return card;
}

// ---------------------------------------------------------------------------
// 4. stats — towers of stacked blocks, log scale
// ---------------------------------------------------------------------------

function cardStats(theme, data, sample) {
  const pal = PAL[theme];
  const card = newCard(630, 330, 'Stats card — commits, pull requests, issues, stars and repos as block towers');
  title(card, 'stats', 'log scale', card.w - 44 - (sample ? SAMPLE_PILL_W + 16 : 0));
  if (sample) samplePill(card, card.w - 44, 52);

  const s = data.stats;
  const items = [
    ['commits', s.commits],
    ['PRs', s.pullRequests],
    ['issues', s.issues],
    ['stars', s.stars],
    ['repos', s.repos],
  ];
  const max = Math.max(...items.map(([, v]) => Number(v) || 0), 1);
  const baseY = 264;
  const chartH = 150;
  const colW = (card.w - 88) / items.length;
  const BH = 11;
  const BGAP = 4;
  const blockCls = addAnim(card, { prefix: 'st', buckets: 22, from: 0, to: BUILD - 0.4, frames: dropFrames });
  const numCls = addAnim(card, { prefix: 'stn', buckets: 6, from: 1.4, to: BUILD, frames: rowFrames });

  const parts = [];
  items.forEach(([label, value], i) => {
    const cx = 44 + colW * (i + 0.5);
    const v = Math.max(0, Number(value) || 0);
    const ratio = Math.log10(v + 1) / Math.log10(max + 1);
    const towerH = Math.max(BH, Math.round((ratio * chartH) / (BH + BGAP)) * (BH + BGAP) - BGAP);
    const blocks = Math.max(1, Math.round((towerH + BGAP) / (BH + BGAP)));
    const bw = Math.min(colW - 18, 56);
    for (let b = 0; b < blocks; b++) {
      const y = baseY - (b + 1) * (BH + BGAP) + BGAP;
      const shade = b === blocks - 1 ? 6 : b > blocks / 2 ? 4 : 3;
      const bucket = Math.round(((i * blocks + b) / (items.length * blocks)) * 21);
      parts.push(R(cx - bw / 2, y, bw, BH, 2.5, `s${shade} pf ${blockCls(bucket)}`));
    }
    parts.push(
      T(cx, baseY + 24, 11, 'sb', text(card, label), 'text-anchor="middle"')
    );
    parts.push(
      `<g class="pf ${numCls(Math.round((i / Math.max(1, items.length - 1)) * 5))}">${T(
        cx,
        baseY - blocks * (BH + BGAP) - 6,
        16,
        'tx',
        text(card, fmt(v)),
        'text-anchor="middle" font-weight="700"'
      )}</g>`
    );
  });
  // baseline of squares
  for (let x = 44; x <= card.w - 44; x += 12) {
    parts.push(R(x, baseY + 4, 5, 5, 1.5, 's1'));
  }
  paint(card, `<g>${parts.join('')}</g>`);
  return card;
}

// ---------------------------------------------------------------------------
// 5. languages — 10x10 grid, 1% per square
// ---------------------------------------------------------------------------

function cardLanguages(theme, data, sample) {
  const pal = PAL[theme];
  const card = newCard(630, 330, 'Languages card — a 10x10 grid where each square is one percent');
  title(card, 'languages', '1 square = 1%', card.w - 44 - (sample ? SAMPLE_PILL_W + 16 : 0));
  if (sample) samplePill(card, card.w - 44, 52);

  const langs = (data.languages || []).slice(0, 7);
  const CELL = 16;
  const GAP = 4;
  const GX = 44;
  const GY = 96;
  const fillCls = addAnim(card, { prefix: 'lg', buckets: 20, from: 0, to: BUILD - 0.3, frames: popFrames });

  // map percentages onto 100 squares, rounding the remainder into the biggest language
  const shares = langs.map((l) => ({ ...l, squares: Math.round((Number(l.percent) || 0)) }));
  let used = shares.reduce((a, b) => a + b.squares, 0);
  if (shares.length && used !== 100) shares[0].squares += 100 - used;

  const shadeFor = [6, 4, 3, 2, 1, 5, 2];
  const cellShade = new Array(100).fill(0);
  let idx = 0;
  shares.forEach((lang, li) => {
    for (let k = 0; k < lang.squares && idx < 100; k++, idx++) cellShade[idx] = shadeFor[li % shadeFor.length];
  });

  const parts = [];
  for (let i = 0; i < 100; i++) {
    const col = i % 10;
    const row = Math.floor(i / 10);
    const x = GX + col * (CELL + GAP);
    const y = GY + row * (CELL + GAP);
    const shade = cellShade[i];
    const bucket = Math.round((i / 99) * 19);
    parts.push(
      R(x, y, CELL, CELL, 3, shade ? `s${shade} pf ${fillCls(bucket)}` : 's0')
    );
  }

  // legend
  const legendX = GX + 10 * (CELL + GAP) + 26;
  let ly = GY + 6;
  shares.forEach((lang, li) => {
    const shade = shadeFor[li % shadeFor.length];
    parts.push(R(legendX, ly - 9, 11, 11, 3, `s${shade}`));
    const name = text(card, String(lang.name).slice(0, 16));
    parts.push(T(legendX + 20, ly, 12.5, 'tx', name));
    parts.push(
      T(card.w - 44, ly, 12, 'sb', text(card, `${round(lang.percent, 1)}%`), 'text-anchor="end"')
    );
    ly += 26;
  });

  paint(card, `<g>${parts.join('')}</g>`);
  return card;
}

// ---------------------------------------------------------------------------
// 6. streak — the whole year, then the longest streak lights up
// ---------------------------------------------------------------------------

function cardStreak(theme, data, sample) {
  const pal = PAL[theme];
  const card = newCard(1280, 330, 'Streak card — a full year of contribution squares with totals');
  title(card, 'streak', 'last 12 months', card.w - 44 - (sample ? SAMPLE_PILL_W + 16 : 0));
  if (sample) samplePill(card, card.w - 44, 52);

  const days = data.contributions.days.slice(-371);
  const CELL = 12;
  const GAP = 2;
  const GX = 44;
  const GY = 100;

  const first = new Date(days[0].date + 'T00:00:00Z');
  const lead = first.getUTCDay(); // 0 = Sunday
  const cells = []; // {x,y,count,index}
  days.forEach((day, i) => {
    const pos = lead + i;
    const col = Math.floor(pos / 7);
    const row = pos % 7;
    cells.push({ col, row, count: day.count, date: day.date });
  });
  const cols = Math.max(...cells.map((c) => c.col)) + 1;

  const graphCls = addAnim(card, { prefix: 'sk_', buckets: 24, from: 0, to: BUILD - 0.3, frames: popFrames });
  const hiCls = addAnim(card, { prefix: 'shi', buckets: 20, from: 3.4, to: 6.4, frames: popFrames });

  const cs = data.contributions;
  const longestStart = cs.longestStart;
  const longestEnd = cs.longestEnd;

  const parts = [];
  cells.forEach((c) => {
    const x = GX + c.col * (CELL + GAP);
    const y = GY + c.row * (CELL + GAP);
    const inStreak = longestStart && longestEnd && c.date >= longestStart && c.date <= longestEnd;
    if (inStreak) {
      const order = days.findIndex((d) => d.date === c.date);
      const span = Math.max(1, days.filter((d) => d.date >= longestStart && d.date <= longestEnd).length);
      const within = days.slice(0, order + 1).filter((d) => d.date >= longestStart).length;
      const bucket = Math.round(((within - 1) / Math.max(1, span - 1)) * 19);
      parts.push(R(x, y, CELL, CELL, 3, `s6 pf ${hiCls(bucket)}`));
      return;
    }
    const v = Math.max(0, Number(c.count) || 0);
    const shade = v === 0 ? 0 : v < 3 ? 1 : v < 6 ? 2 : v < 10 ? 4 : 5;
    parts.push(R(x, y, CELL, CELL, 3, `s${shade} pf ${graphCls(Math.round((c.col / Math.max(1, cols - 1)) * 23))}`));
  });

  // month labels
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  let lastMonthCol = -10;
  days.forEach((day, i) => {
    const d = new Date(day.date + 'T00:00:00Z');
    if (d.getUTCDate() === 1) {
      const col = Math.floor((lead + i) / 7);
      if (col - lastMonthCol >= 4) {
        lastMonthCol = col;
        parts.push(
          T(GX + col * (CELL + GAP), GY - 12, 11, 'sb', text(card, months[d.getUTCMonth()]))
        );
      }
    }
  });

  paint(card, `<g>${parts.join('')}</g>`);

  // side panel
  const px = GX + cols * (CELL + GAP) + 56;
  const statRows = [
    ['total contributions', fmt(cs.total)],
    ['current streak', `${cs.current} ${cs.current === 1 ? 'day' : 'days'}`],
    ['longest streak', `${cs.longest} days`],
  ];
  const panelCls = addAnim(card, { prefix: 'sp', buckets: 3, from: 0.6, to: 2.2, frames: rowFrames });
  const panel = [];
  statRows.forEach(([label, value], i) => {
    const y = 130 + i * 58;
    panel.push(
      `<g class="pf ${panelCls(i)}">${T(px, y, 12, 'sb', text(card, label))}${T(
        px,
        y + 30,
        24,
        'tx',
        text(card, value),
        'font-weight="700"'
      )}</g>`
    );
  });
  if (longestStart && longestEnd) {
    panel.push(T(px, 300, 11, 'sb', text(card, `${longestStart}  ->  ${longestEnd}`)));
  } else {
    panel.push(T(px, 300, 11, 'sb', text(card, '')));
  }
  paint(card, `<g>${panel.join('')}</g>`);
  return card;
}

// ---------------------------------------------------------------------------
// 7. projects — heading card + one card per repo
// ---------------------------------------------------------------------------

function cardProjectsHeading(theme, cfg) {
  const pal = PAL[theme];
  const card = newCard(1280, 120, 'Projects heading card');
  const count = (cfg.projects || []).length;
  const headCls = addAnim(card, { prefix: 'phh', buckets: 2, from: 0.1, to: 0.7, frames: rowFrames });
  const barCls = addAnim(card, { prefix: 'phb', buckets: 18, from: 0.2, to: BUILD - 0.4, frames: popFrames });

  paint(
    card,
    `<g class="pf ${headCls(0)}">${T(44, 74, 28, 'tx', text(card, 'projects'), 'font-weight="700"')}${T(
      card.w - 44,
      74,
      13,
      'sb',
      text(card, count === 1 ? '1 project' : `${count} projects`),
      'text-anchor="end"'
    )}</g>`
  );
  const bar = [];
  for (let i = 0; i < 64; i++) {
    bar.push(
      R(44 + i * 11, 96, 6, 6, 1.5, `s${i < 10 ? 4 : 0} pf ${barCls(Math.round((i / 63) * 17))}`)
    );
  }
  paint(card, `<g>${bar.join('')}</g>`);
  return card;
}

function cardProject(theme, project, index) {
  const pal = PAL[theme];
  const card = newCard(630, 222, `Project card — ${project.name}`);
  const cls = addAnim(card, { prefix: 'pj', buckets: 3, from: 0.2, to: 1.6, frames: rowFrames });
  const dotCls = addAnim(card, { prefix: 'pjd', buckets: 2, from: 0.8, to: 1.4, frames: popFrames });

  const parts = [];
  // small index squares, like a contribution strip
  for (let i = 0; i < 8; i++) {
    parts.push(R(44 + i * 11, 40, 6, 6, 1.5, `s${i <= index + 1 ? 4 : 0}`));
  }
  parts.push(T(44, 84, 19, 'tx', text(card, String(project.name)), 'font-weight="700"'));
  const repoPath = String(
    project.path ??
      String(project.href || '')
        .replace(/^https?:\/\/(www\.)?github\.com\//, '')
        .replace(/\/$/, '')
  )
    .slice(0, 46);
  parts.push(T(44, 110, 11, 'sb', text(card, repoPath)));

  // description, wrapped
  const words = String(project.description || '').split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > 62) {
      lines.push(line.trim());
      line = w;
    } else {
      line = `${line} ${w}`;
    }
  }
  if (line.trim()) lines.push(line.trim());
  lines.slice(0, 3).forEach((l, i) => {
    parts.push(T(44, 142 + i * 20, 12.5, 'sb', text(card, l)));
  });

  // language
  parts.push(`<g class="pf ${dotCls(0)}">${R(44, 200, 10, 10, 5, 's6')}</g>`);
  parts.push(T(60, 209, 12, 'tx', text(card, String(project.language || '—'))));

  // tags
  let tx = 44 + 24 + String(project.language || '').length * 7.4 + 18;
  for (const tag of (project.tags || []).slice(0, 3)) {
    const label = text(card, String(tag));
    const w = label.length * 6.4 + 18;
    if (tx + w > card.w - 44) break;
    parts.push(R(tx, 192, w, 22, 7, 'tl'));
    parts.push(R(tx, 192, w, 22, 7, 'bd'));
    parts.push(T(tx + w / 2, 207, 10.5, 'sb', label, 'text-anchor="middle"'));
    tx += w + 8;
  }

  paint(card, `<g class="pf ${cls(0)}">${parts.join('')}</g>`);
  return card;
}

// ---------------------------------------------------------------------------
// 8. links — one small button card each
// ---------------------------------------------------------------------------

function cardLink(theme, link) {
  const pal = PAL[theme];
  const card = newCard(630, 150, `Link button — ${link.label}`);
  const cls = addAnim(card, { prefix: 'ln', buckets: 2, from: 0.1, to: 0.9, frames: popFrames });
  const parts = [];
  parts.push(R(2, 2, card.w - 4, card.h - 4, 16, 'tl'));
  parts.push(R(2, 2, card.w - 4, card.h - 4, 16, 'bd'));
  parts.push(iconMarkup(link.icon || link.label, { x: 44, y: 58, size: 34, color: pal.text }));
  parts.push(T(104, 84, 22, 'tx', text(card, String(link.label)), 'font-weight="700"'));
  parts.push(T(card.w - 44, 84, 13, 'sb', text(card, '→'), 'text-anchor="end"'));
  paint(card, `<g class="pf ${cls(0)}">${parts.join('')}</g>`);
  return card;
}

// ---------------------------------------------------------------------------
// 9. footer — git push origin main, then everything up-to-date
// ---------------------------------------------------------------------------

function cardFooter(theme) {
  const pal = PAL[theme];
  const card = newCard(1280, 170, 'Footer card — git push origin main, everything up-to-date');

  const barCls = addAnim(card, { prefix: 'fb', buckets: 20, from: 0.2, to: 3.8, frames: popFrames });
  const parts = [];
  const total = 60;
  for (let i = 0; i < total; i++) {
    parts.push(
      R(44 + i * 19.5, 108, 14, 14, 3, `s${i < 44 ? 5 : 0} pf ${barCls(Math.round((i / (total - 1)) * 19))}`)
    );
  }
  paint(card, `<g>${parts.join('')}</g>`);

  // two labels: the push, then the result. rest state = "Everything up-to-date"
  card.css.push(
    keyframes('pushLabel', [
      [0, 'opacity:0'],
      [0.4, 'opacity:1'],
      [5.0, 'opacity:1'],
      [5.4, 'opacity:0'],
      [DUR, 'opacity:0'],
    ]),
    keyframes('doneLabel', [
      [0, 'opacity:0'],
      [5.4, 'opacity:0'],
      [5.9, 'opacity:1'],
      [HOLD + 0.4, 'opacity:1'],
      [HOLD + 0.8, 'opacity:0'],
      [DUR, 'opacity:0'],
    ]),
    '#pushLabel{animation:pushLabel 12s linear infinite}',
    '#doneLabel{animation:doneLabel 12s linear infinite}'
  );

  paint(card, R(44, 38, 10, 10, 5, 's6'));
  paint(
    card,
    `<text id="pushLabel" x="64" y="50" font-size="19" class="tx" font-weight="700" opacity="0">${esc(
      text(card, 'git push origin main')
    )}</text>`
  );
  paint(
    card,
    `<text id="doneLabel" x="64" y="50" font-size="19" class="ac" font-weight="700" opacity="1">${esc(
      text(card, 'Everything up-to-date')
    )}</text>`
  );
  paint(card, T(44, 148, 11, 'sb', text(card, 'daily refresh via GitHub Actions, 05:10 UTC')));
  return card;
}

// ---------------------------------------------------------------------------
// sample data (deterministic) — used when profile/data/github.json is missing
// ---------------------------------------------------------------------------

function sampleData() {
  const rand = rng(0x1337);
  const end = new Date(Date.UTC(2025, 0, 5)); // fixed anchor -> byte-identical renders
  const days = [];
  for (let i = 364; i >= 0; i--) {
    const d = new Date(end.getTime() - i * 86400000);
    const wd = d.getUTCDay();
    const base = wd === 0 || wd === 6 ? 1.1 : 3.4;
    let count = Math.round(base + rand() * 6 - 1.5);
    if (rand() > 0.78) count = 0;
    days.push({ date: iso(d), count: Math.max(0, Math.min(14, count)) });
  }
  // a believable long streak, then a shorter current one
  const longestLen = 29;
  const longestEndIdx = days.length - 63;
  for (let k = 0; k < longestLen; k++) days[longestEndIdx - k].count = 2 + (k % 5);
  const currentLen = 11;
  for (let k = 0; k < currentLen; k++) days[days.length - 1 - k].count = 1 + (k % 4);

  const total = days.reduce((a, d) => a + d.count, 0);

  // streaks
  let best = 0;
  let bestEnd = 0;
  let run = 0;
  days.forEach((d, i) => {
    if (d.count > 0) {
      run++;
      if (run > best) {
        best = run;
        bestEnd = i;
      }
    } else run = 0;
  });
  let current = 0;
  for (let i = days.length - 1; i >= 0 && days[i].count > 0; i--) current++;

  return {
    source: 'sample',
    generatedAt: '2025-01-05T00:00:00.000Z',
    username: 'your-username',
    stats: {
      commits: 1284,
      pullRequests: 143,
      issues: 87,
      stars: 412,
      repos: 38,
      followers: 96,
      following: 54,
    },
    languages: [
      { name: 'TypeScript', percent: 38.4 },
      { name: 'JavaScript', percent: 21.2 },
      { name: 'Python', percent: 14.1 },
      { name: 'CSS', percent: 9.3 },
      { name: 'HTML', percent: 6.2 },
      { name: 'Shell', percent: 5.4 },
      { name: 'Dockerfile', percent: 5.4 },
    ],
    contributions: {
      total,
      current,
      longest: best,
      longestStart: days[bestEnd - best + 1].date,
      longestEnd: days[bestEnd].date,
      days,
    },
  };
}

async function loadData() {
  if (fs.existsSync(DATA_FILE)) {
    try {
      const raw = JSON.parse(await fsp.readFile(DATA_FILE, 'utf8'));
      if (raw && raw.stats && raw.contributions?.days?.length) {
        return { data: raw, sample: false };
      }
      console.warn('warn: profile/data/github.json is incomplete -> falling back to sample data');
    } catch (err) {
      console.warn(`warn: could not read profile/data/github.json (${err.message}) -> sample data`);
    }
  }
  return { data: sampleData(), sample: true };
}

// ---------------------------------------------------------------------------
// readme
// ---------------------------------------------------------------------------

function picture(name, alt, widthAttr) {
  const light = `profile/cards/${name}-light.svg`;
  const dark = `profile/cards/${name}-dark.svg`;
  return `<picture><source media="(prefers-color-scheme: dark)" srcset="${dark}"><source media="(prefers-color-scheme: light)" srcset="${light}"><img src="${light}" alt="${esc(alt)}" width="${widthAttr}"></picture>`;
}

function buildReadme(cfg, data, sample) {
  const p = cfg.projects || [];
  const links = cfg.links || [];
  const out = [];
  const who = cfg.identity?.fullName || cfg.username;

  out.push(`# ${who}`);
  out.push('');
  out.push('Everything below is an animated SVG made of contribution squares. No JavaScript, no');
  out.push('hover states, no external assets — each card carries its own CSS keyframes and its own');
  out.push('subset of JetBrains Mono as base64. Cards loop every 12s and hold the finished state');
  out.push('for most of the cycle; `prefers-reduced-motion: reduce` shows the finished card only.');
  out.push('');
  if (sample) {
    out.push('> **Sample data.** `profile/data/github.json` does not exist yet, so the stats,');
    out.push('> languages and streak cards are drawn from bundled sample numbers and labelled');
    out.push('> “Sample data”. Run `npm run fetch` with a `GITHUB_TOKEN` to replace them with real');
    out.push('> numbers, then `npm run render`.');
    out.push('');
  }
  out.push(picture('header', `${who} — face and name drawn as a grid of contribution squares`, '100%'));
  out.push('');
  out.push(picture('about', 'git log --graph of the last four things I shipped', '100%'));
  out.push('');
  out.push(picture('stack', 'The tools I reach for, one flipping tile each', '100%'));
  out.push('');
  out.push(
    `${picture('stats', 'Commits, pull requests, issues, stars and repos as block towers, log scale', '49%')} ${picture(
      'languages',
      'Language breakdown as a 10x10 grid where each square is one percent',
      '49%'
    )}`
  );
  out.push('');
  out.push(picture('streak', 'A year of contribution squares, the longest streak lit up day by day', '100%'));
  out.push('');
  out.push(picture('projects-heading', 'projects', '100%'));
  out.push('');
  for (let row = 0; row * 2 < p.length; row++) {
    out.push(
      p
        .slice(row * 2, row * 2 + 2)
        .map((proj, i) => {
          const pic = picture(`project-${row * 2 + i + 1}`, `${proj.name} — ${proj.description}`, '49%');
          return proj.href ? `<a href="${proj.href}">${pic}</a>` : pic;
        })
        .join(' ')
    );
    out.push('');
  }
  out.push(
    links
      .slice(0, 4)
      .map((link, i) => `<a href="${link.href}">${picture(`link-${i + 1}`, `${link.label}`, '23%')}</a>`)
      .join(' ')
  );
  out.push('');
  out.push(picture('footer', 'git push origin main — everything up-to-date', '100%'));
  out.push('');
  out.push('---');
  out.push('');
  out.push(
    `<sub>Built from \`profile/config.json\`${
      sample ? ' and bundled sample data' : ' and fetched GitHub data'
    } — edit that file, run \`npm run render\`, commit. Cards refresh daily in CI.</sub>`
  );
  out.push('');
  return out.join('\n');
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

async function main() {
  const cfg = JSON.parse(await fsp.readFile(CONFIG_FILE, 'utf8'));
  const { data, sample } = await loadData();
  const face = await loadFace();
  console.log(`render: face source = ${face.source}`);
  console.log(`render: data source = ${sample ? 'sample data (labelled on cards)' : 'profile/data/github.json'}`);

  await fsp.mkdir(CARDS_DIR, { recursive: true });
  // stale cards from an older config must not survive a render
  for (const f of await fsp.readdir(CARDS_DIR)) {
    if (f.endsWith('.svg')) await fsp.unlink(path.join(CARDS_DIR, f));
  }

  const specs = [];
  specs.push(['header', await cardHeader('light', cfg), await cardHeader('dark', cfg)]);
  specs.push(['about', cardAbout('light', cfg), cardAbout('dark', cfg)]);
  specs.push(['stack', cardStack('light', cfg), cardStack('dark', cfg)]);
  specs.push(['stats', cardStats('light', data, sample), cardStats('dark', data, sample)]);
  specs.push(['languages', cardLanguages('light', data, sample), cardLanguages('dark', data, sample)]);
  specs.push(['streak', cardStreak('light', data, sample), cardStreak('dark', data, sample)]);
  specs.push([
    'projects-heading',
    cardProjectsHeading('light', cfg),
    cardProjectsHeading('dark', cfg),
  ]);
  (cfg.projects || []).slice(0, 4).forEach((proj, i) => {
    specs.push([`project-${i + 1}`, cardProject('light', proj, i), cardProject('dark', proj, i)]);
  });
  (cfg.links || []).slice(0, 4).forEach((link, i) => {
    specs.push([`link-${i + 1}`, cardLink('light', link), cardLink('dark', link)]);
  });
  specs.push(['footer', cardFooter('light'), cardFooter('dark')]);

  // drop cards a previous run wrote that this run no longer produces
  const keep = new Set(specs.flatMap(([name]) => [`${name}-light.svg`, `${name}-dark.svg`]));
  for (const f of await fsp.readdir(CARDS_DIR)) {
    if (f.endsWith('.svg') && !keep.has(f)) await fsp.unlink(path.join(CARDS_DIR, f));
  }

  let written = 0;
  let bytes = 0;
  for (const [name, light, dark] of specs) {
    for (const [theme, card] of [
      ['light', light],
      ['dark', dark],
    ]) {
      card.fontB64 = await fontFace(card.texts.length ? card.texts : ['0123456789']);
      const svg = svgDoc(card, theme);
      assertPlacementSafe(name, theme, svg);
      const file = path.join(CARDS_DIR, `${name}-${theme}.svg`);
      await fsp.writeFile(file, svg);
      written++;
      bytes += Buffer.byteLength(svg);
    }
  }

  const readme = buildReadme(cfg, data, sample);
  await fsp.writeFile(README_FILE, readme);

  console.log(`render: wrote ${written} SVG cards to profile/cards (${(bytes / 1024).toFixed(0)} KiB)`);
  console.log(`render: wrote README.md (${Buffer.byteLength(readme)} bytes)`);
}

main().catch((err) => {
  console.error('render failed:', err);
  process.exit(1);
});
