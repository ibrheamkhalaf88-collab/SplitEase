#!/usr/bin/env node
/**
 * Generates every SplitEase app icon (PNG + SVG) from one geometric mark.
 *
 * The mark: an iOS-style squircle in a mint-to-teal gradient, holding a white
 * coin split diagonally into two halves that are pulled slightly apart —
 * "one bill, shared".
 *
 * Zero dependencies on purpose — a signed-distance rasteriser plus a
 * hand-rolled RGBA PNG encoder, so `node scripts/generate-icons.mjs` runs on
 * any machine with Node 18+.
 *
 * Variants:
 *   - "any"       squircle with transparent corners (Android, desktop, tabs)
 *   - "full"      full-bleed square; iOS applies its own mask (apple-touch-icon)
 *   - "maskable"  full-bleed with the glyph inside the 80% safe zone
 */

import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = join(ROOT, 'icons');

/* Palette */
const TOP = [0x3c, 0xd6, 0xb2];      // mint
const BOTTOM = [0x06, 0x7f, 0x69];   // deep teal
const WHITE = [0xff, 0xff, 0xff];
const TINT = [0xd8, 0xf7, 0xee];     // second half of the coin
const SHADOW = [0x03, 0x4a, 0x3d];
const RIM = [0x1f, 0xb5, 0x93];      // inner rim of the coin

/* Geometry, in units where the icon spans -1..1 */
const COIN_R = 0.50;
const GAP = 0.05;          // how far each half is pulled from the centre
const EDGE_ROUND = 0.035;  // rounding of the cut edges
const RIM_R = 0.38;        // radius of the coin's inner rim
const RIM_W = 0.018;       // half its stroke width
const SQUIRCLE_N = 5;      // superellipse exponent (iOS-like)
const SQUIRCLE_SCALE = 0.96;

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const lerp = (a, b, t) => a + (b - a) * t;
const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** Signed distance to a half coin: circle ∩ half-plane (x + y <= 0), rounded. */
function sdHalfCoin(px, py) {
  const dc = Math.hypot(px, py) - (COIN_R - EDGE_ROUND);
  const dp = (px + py) / Math.SQRT2 + EDGE_ROUND;
  const outside = Math.hypot(Math.max(dc, 0), Math.max(dp, 0));
  const inside = Math.min(Math.max(dc, dp), 0);
  return outside + inside - EDGE_ROUND;
}

/** Approximate signed distance to the superellipse |x|^n + |y|^n = 1. */
function sdSquircle(px, py) {
  const x = Math.abs(px) / SQUIRCLE_SCALE, y = Math.abs(py) / SQUIRCLE_SCALE;
  const f = Math.pow(Math.pow(x, SQUIRCLE_N) + Math.pow(y, SQUIRCLE_N), 1 / SQUIRCLE_N) - 1;
  return f * SQUIRCLE_SCALE;
}

function render(size, variant) {
  const data = new Float32Array(size * size * 4);
  const px1 = 2 / size;                         // one pixel in icon units
  const glyphScale = variant === 'maskable' ? 0.78 : 1;
  const gpx = px1 / glyphScale;
  const SS = 3;                                 // supersampling per axis

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const u = ((x + (sx + 0.5) / SS) / size) * 2 - 1;
          const v = ((y + (sy + 0.5) / SS) / size) * 2 - 1;

          let cov = 1;
          if (variant === 'any') cov = clamp01(0.5 - sdSquircle(u, v) / px1);
          if (cov <= 0) continue;

          // vertical gradient + soft highlight near the top-leading corner
          let col = mix(TOP, BOTTOM, clamp01((v + 1) / 2));
          col = mix(col, WHITE, clamp01(1 - Math.hypot(u + 0.55, v + 0.75) / 1.1) * 0.22);

          const gu = u / glyphScale, gv = v / glyphScale;

          // soft shadow under the coin
          const sd = Math.hypot(gu, gv - 0.05) - COIN_R - 0.02;
          col = mix(col, SHADOW, clamp01(1 - (sd + 0.06) / 0.14) * 0.28);

          // upper half, pulled up-left
          col = mix(col, WHITE, clamp01(0.5 - sdHalfCoin(gu + GAP, gv + GAP) / gpx));
          // lower half, pulled down-right (mirror of the upper one)
          col = mix(col, TINT, clamp01(0.5 - sdHalfCoin(GAP - gu, GAP - gv) / gpx));

          // coin rim: a thin inner ring on both halves, so it reads as money
          const inA = sdHalfCoin(gu + GAP, gv + GAP) < 0, inB = sdHalfCoin(GAP - gu, GAP - gv) < 0;
          if (inA || inB) {
            const cu = inA ? gu + GAP : gu - GAP, cv = inA ? gv + GAP : gv - GAP;
            const ring = Math.abs(Math.hypot(cu, cv) - RIM_R) - RIM_W;
            col = mix(col, RIM, clamp01(0.5 - ring / gpx) * 0.55);
          }

          r += col[0] * cov; g += col[1] * cov; b += col[2] * cov; a += cov;
        }
      }
      const i = (y * size + x) * 4;
      data[i] = a ? r / a : 0;
      data[i + 1] = a ? g / a : 0;
      data[i + 2] = a ? b / a : 0;
      data[i + 3] = (a / (SS * SS)) * 255;
    }
  }
  return { size, data };
}

/* ── PNG encoder (RGBA, 8-bit) ───────────────────────────────────────────── */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng({ size, data }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // colour type: RGBA (4 bytes per pixel)
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

  const stride = size * 4 + 1;
  const raw = Buffer.alloc(size * stride);
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0; // filter: none
    for (let x = 0; x < size * 4; x++) {
      raw[y * stride + 1 + x] = Math.max(0, Math.min(255, Math.round(data[y * size * 4 + x])));
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ── SVG version (favicon, in-app logo) ─────────────────────────────────── */

function squirclePath(cx, cy, half) {
  const pts = [];
  const N = 96;
  for (let i = 0; i < N; i++) {
    const t = (i / N) * Math.PI * 2;
    const c = Math.cos(t), s = Math.sin(t);
    const x = Math.sign(c) * Math.pow(Math.abs(c), 2 / SQUIRCLE_N);
    const y = Math.sign(s) * Math.pow(Math.abs(s), 2 / SQUIRCLE_N);
    pts.push(`${(cx + x * half).toFixed(1)} ${(cy + y * half).toFixed(1)}`);
  }
  return `M${pts.join('L')}Z`;
}

function halfCoinPath(cx, cy, r, upper) {
  const d = r * Math.SQRT1_2;
  const sweep = upper ? 0 : 1;
  return `M${(cx + d).toFixed(1)} ${(cy - d).toFixed(1)}A${r} ${r} 0 0 ${sweep} ${(cx - d).toFixed(1)} ${(cy + d).toFixed(1)}Z`;
}

function rimArc(cx, cy, r, upper) {
  // stop the rim short of the cut so it never crosses the gap
  const a0 = upper ? Math.PI * 3 / 4 + 0.32 : -Math.PI / 4 + 0.32;
  const a1 = a0 + Math.PI - 0.64;
  const p = (a) => `${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)}`;
  return `M${p(a0)}A${r} ${r} 0 0 1 ${p(a1)}`;
}

function svg() {
  const s = 512, c = 256, R = COIN_R * c - 4, g = GAP * c;
  const hex = (rgb) => '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('');
  const shape = squirclePath(c, c, c * SQUIRCLE_SCALE);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}" role="img" aria-label="SplitEase">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${hex(TOP)}"/>
      <stop offset="1" stop-color="${hex(BOTTOM)}"/>
    </linearGradient>
    <radialGradient id="hl" cx="0.22" cy="0.12" r="0.6">
      <stop offset="0" stop-color="#fff" stop-opacity="0.22"/>
      <stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </radialGradient>
    <filter id="sh" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="10"/>
    </filter>
  </defs>
  <path d="${shape}" fill="url(#bg)"/>
  <path d="${shape}" fill="url(#hl)"/>
  <circle cx="${c}" cy="${c + 13}" r="${R + 8}" fill="${hex(SHADOW)}" opacity="0.28" filter="url(#sh)"/>
  <path d="${halfCoinPath(c - g, c - g, R, true)}" fill="#fff" stroke="#fff" stroke-width="${(EDGE_ROUND * c * 2).toFixed(1)}" stroke-linejoin="round"/>
  <path d="${halfCoinPath(c + g, c + g, R, false)}" fill="${hex(TINT)}" stroke="${hex(TINT)}" stroke-width="${(EDGE_ROUND * c * 2).toFixed(1)}" stroke-linejoin="round"/>
  <g fill="none" stroke="${hex(RIM)}" stroke-opacity="0.55" stroke-width="${(RIM_W * c * 2).toFixed(1)}">
    <path d="${rimArc(c - g, c - g, RIM_R * c, true)}"/>
    <path d="${rimArc(c + g, c + g, RIM_R * c, false)}"/>
  </g>
</svg>
`;
}

/* ── main ─────────────────────────────────────────────────────────────────── */

const TARGETS = [
  { file: 'icon-72.png', size: 72, variant: 'any' },
  { file: 'icon-96.png', size: 96, variant: 'any' },
  { file: 'icon-128.png', size: 128, variant: 'any' },
  { file: 'icon-144.png', size: 144, variant: 'any' },
  { file: 'icon-152.png', size: 152, variant: 'full' },   // older iPad touch icon
  { file: 'icon-180.png', size: 180, variant: 'full' },   // apple-touch-icon: iOS masks it
  { file: 'icon-192.png', size: 192, variant: 'any' },
  { file: 'icon-384.png', size: 384, variant: 'any' },
  { file: 'icon-512.png', size: 512, variant: 'any' },
  { file: 'maskable-192.png', size: 192, variant: 'maskable' },
  { file: 'maskable-512.png', size: 512, variant: 'maskable' },
];

mkdirSync(OUT_DIR, { recursive: true });

for (const { file, size, variant } of TARGETS) {
  const png = encodePng(render(size, variant));
  writeFileSync(join(OUT_DIR, file), png);
  console.log(`  ${file.padEnd(20)} ${size}×${size}  ${variant.padEnd(8)} ${(png.length / 1024).toFixed(1)} KB`);
}
writeFileSync(join(OUT_DIR, 'icon.svg'), svg());
console.log('  icon.svg');
console.log(`\n✓ ${TARGETS.length + 1} icons written to icons/`);
