#!/usr/bin/env node
// Generates PRISM RUSH brand PNGs with zero dependencies (Node zlib + a tiny SDF rasteriser).
// Output (sources for `npx @capacitor/assets generate`):
//   assets/icon-only.png         1024  full icon (navy + prism + light beams)
//   assets/icon-foreground.png   1024  transparent, prism + beams inside the adaptive-icon safe zone
//   assets/icon-background.png   1024  navy gradient
//   assets/splash.png / splash-dark.png  2732  navy + centred logo
//   public/icon.png              192   web favicon
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// ───────────── PNG encoder ─────────────
const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePNG(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ───────────── shading helpers ─────────────
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const SPECTRUM = [
  [255, 79, 123], [255, 179, 71], [255, 242, 117], [109, 255, 158], [79, 216, 255], [138, 125, 255], [255, 107, 240],
];
function spectrum(t) {
  t = ((t % 1) + 1) % 1;
  const f = t * (SPECTRUM.length - 1);
  const i = Math.floor(f), k = f - i;
  const a = SPECTRUM[i], b = SPECTRUM[Math.min(SPECTRUM.length - 1, i + 1)];
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}
function segDist(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay;
  const t = clamp(((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy));
  return Math.hypot(px - ax - vx * t, py - ay - vy * t);
}

/**
 * Renders the logo into normalised space: u,v ∈ [-1,1], prism of radius `r` centred at origin.
 * Returns premultiplied-ish additive layers: [r,g,b,a] for compositing over a background.
 */
function logoSample(u, v, r, px) {
  // triangle vertices (pointing up)
  const P = [0, 1, 2].map((i) => {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / 3;
    return [Math.cos(a) * r, Math.sin(a) * r + r * 0.1];
  });
  const e = [
    segDist(u, v, ...P[0], ...P[1]),
    segDist(u, v, ...P[1], ...P[2]),
    segDist(u, v, ...P[2], ...P[0]),
  ];
  const d = Math.min(...e);
  // inside test via edge signs
  const sign = (a, b) => (b[0] - a[0]) * (v - a[1]) - (b[1] - a[1]) * (u - a[0]);
  const s0 = sign(P[0], P[1]), s1 = sign(P[1], P[2]), s2 = sign(P[2], P[0]);
  const inside = (s0 >= 0 && s1 >= 0 && s2 >= 0) || (s0 <= 0 && s1 <= 0 && s2 <= 0);

  let R = 0, G = 0, B = 0, A = 0;
  const add = (c, a) => {
    R += c[0] * a; G += c[1] * a; B += c[2] * a; A = Math.max(A, Math.min(1, a));
  };

  // light rays: a spectral starburst radiating from behind the prism (constant-width beams)
  const cx0 = 0, cy0 = r * 0.1;
  const dist = Math.hypot(u - cx0, v - cy0);
  if (!inside && dist > r * 0.2) {
    const RAYS = 8;
    const theta = Math.atan2(v - cy0, u - cx0);
    for (let k = 0; k < RAYS; k++) {
      const a = -Math.PI / 2 + Math.PI / RAYS + (k * Math.PI * 2) / RAYS;
      let dt = theta - a;
      dt = Math.atan2(Math.sin(dt), Math.cos(dt));
      if (Math.abs(dt) > 0.5) continue;
      const perp = dist * Math.abs(Math.sin(dt));
      const w = r * (k % 2 ? 0.035 : 0.06);
      const fade = smooth(r * 2.1, r * 0.6, dist);
      const c = spectrum(k / RAYS);
      add(c, smooth(w, 0, perp) * fade * 0.8);
      add([255, 255, 255], smooth(w * 0.3, 0, perp) * fade * 0.5);
    }
    // core bloom
    add([110, 190, 255], smooth(r * 1.6, 0, dist) * 0.28);
  }
  // glass body
  if (inside) {
    const k = (v - P[0][1]) / (P[1][1] - P[0][1]);
    add([90, 200, 255], 0.22 + 0.12 * (1 - k));
    add([150, 90, 255], 0.16 * k);
    // facet lines toward the centroid
    const cy = r * 0.1 + r * 0.15;
    const f = Math.min(segDist(u, v, ...P[0], 0, cy), segDist(u, v, ...P[1], 0, cy), segDist(u, v, ...P[2], 0, cy));
    add([255, 255, 255], smooth(px * 2.5, 0, f) * 0.35);
  }
  // spectral rim + glow
  const hue = (Math.atan2(v - r * 0.1, u) / (Math.PI * 2) + 1.1) % 1;
  const rim = spectrum(hue);
  const lw = r * 0.045;
  add(rim, smooth(lw + px, lw - px, d));
  add(rim, smooth(r * 0.35, 0, d) * 0.35);
  add([255, 255, 255], smooth(lw * 0.45, 0, d) * 0.6);
  return [R, G, B, A];
}

function render(size, { bg, logoScale, transparent }) {
  const buf = Buffer.alloc(size * size * 4);
  const px = 2 / size / logoScale;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5) / size * 2 - 1, ny = (y + 0.5) / size * 2 - 1;
      let r = 0, g = 0, b = 0, a = transparent ? 0 : 1;
      if (bg) {
        // deep navy with a soft violet/blue radial lift
        const d = Math.hypot(nx * 0.9, ny + 0.1);
        r = 7 + 18 * smooth(1.2, 0, d);
        g = 11 + 16 * smooth(1.2, 0, d);
        b = 30 + 46 * smooth(1.3, 0, d);
        const vg = smooth(0.6, 1.5, Math.hypot(nx, ny));
        r *= 1 - vg * 0.5; g *= 1 - vg * 0.5; b *= 1 - vg * 0.5;
      }
      const [lr, lg, lb, la] = logoSample(nx / logoScale, ny / logoScale, 0.52, px);
      if (transparent) {
        a = la;
        if (la > 0) { r = lr / la; g = lg / la; b = lb / la; }
      } else {
        r += lr; g += lg; b += lb;
      }
      const i = (y * size + x) * 4;
      buf[i] = clamp(Math.round(r), 0, 255);
      buf[i + 1] = clamp(Math.round(g), 0, 255);
      buf[i + 2] = clamp(Math.round(b), 0, 255);
      buf[i + 3] = clamp(Math.round(a * 255), 0, 255);
    }
  }
  return encodePNG(size, size, buf);
}

function out(rel, png) {
  const p = join(root, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, png);
  console.log(`wrote ${rel} (${(png.length / 1024).toFixed(0)} KB)`);
}

/** Monochrome (Android 13 themed icon) layer: white prism outline + facets on transparent. */
function renderMono(size, logoScale) {
  const buf = Buffer.alloc(size * size * 4);
  const r = 0.52, px = 2 / size / logoScale;
  const P = [0, 1, 2].map((i) => {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / 3;
    return [Math.cos(a) * r, Math.sin(a) * r + r * 0.1];
  });
  const cy = r * 0.25;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (((x + 0.5) / size) * 2 - 1) / logoScale, v = (((y + 0.5) / size) * 2 - 1) / logoScale;
      const d = Math.min(segDist(u, v, ...P[0], ...P[1]), segDist(u, v, ...P[1], ...P[2]), segDist(u, v, ...P[2], ...P[0]));
      const f = Math.min(segDist(u, v, ...P[0], 0, cy), segDist(u, v, ...P[1], 0, cy), segDist(u, v, ...P[2], 0, cy));
      const lw = r * 0.09, fw = r * 0.035;
      const a = Math.max(smooth(lw + px, lw - px, d), smooth(fw + px, fw - px, f) * 0.85);
      const i = (y * size + x) * 4;
      buf[i] = buf[i + 1] = buf[i + 2] = 255;
      buf[i + 3] = Math.round(a * 255);
    }
  }
  return encodePNG(size, size, buf);
}

const MIPMAPS = { ldpi: 81, mdpi: 108, hdpi: 162, xhdpi: 216, xxhdpi: 324, xxxhdpi: 432 };
const RES = 'android/app/src/main/res';
for (const [dpi, sz] of Object.entries(MIPMAPS)) out(`${RES}/mipmap-${dpi}/ic_launcher_monochrome.png`, renderMono(sz, 0.6));
// Android 12+ splash: icon drawn inside a 240dp circle mask → keep the prism in the centre 2/3
for (const [dpi, sz] of Object.entries({ mdpi: 288, hdpi: 432, xhdpi: 576, xxhdpi: 864, xxxhdpi: 1152 }))
  out(`${RES}/drawable-${dpi}/splash_icon.png`, render(sz, { bg: false, logoScale: 0.5, transparent: true }));
// Play Console hi-res icon (512×512, 32-bit PNG, full bleed — Play applies its own mask)
out('store/icon-512.png', render(512, { bg: true, logoScale: 0.92 }));
// sources for the feature / promo graphics (composited with text by tools/store/render-store.cjs)
out('store/src/logo-transparent.png', render(900, { bg: false, logoScale: 0.95, transparent: true }));

out('assets/icon-only.png', render(1024, { bg: true, logoScale: 0.92 }));
// adaptive icon: Android masks to the centre ~66%, so keep the logo inside it
out('assets/icon-foreground.png', render(1024, { bg: false, logoScale: 0.6, transparent: true }));
out('assets/icon-background.png', render(1024, { bg: true, logoScale: 1e-6 }));
const splash = render(2732, { bg: true, logoScale: 0.3 });
out('assets/splash.png', splash);
out('assets/splash-dark.png', splash);
out('public/icon.png', render(192, { bg: true, logoScale: 0.92 }));
