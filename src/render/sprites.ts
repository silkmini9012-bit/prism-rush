import { BLOCK_TYPES, BlockType } from '../core/types';
import { rgba, SPECTRUM, TYPE_RGB } from './palette';

// Everything glowy is baked once here (init / resize). The frame loop only blits these with
// globalCompositeOperation = 'lighter'. shadowBlur is allowed ONLY in this file, at bake time.

export type Sprite = HTMLCanvasElement;

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

/** Soft radial glow, white→transparent, optionally tinted. */
export function bakeGlow(size: number, rgb: readonly [number, number, number] = [255, 255, 255], core = 0.0): Sprite {
  const c = canvas(size, size);
  const g = c.getContext('2d')!;
  const r = size / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, rgba(rgb, 1));
  grad.addColorStop(Math.max(0.01, core), rgba(rgb, 0.55));
  grad.addColorStop(0.45, rgba(rgb, 0.16));
  grad.addColorStop(1, rgba(rgb, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

export function bakeGrain(size = 160): CanvasPattern | null {
  const c = canvas(size, size);
  const g = c.getContext('2d')!;
  const img = g.createImageData(size, size);
  let s = 1337;
  for (let i = 0; i < img.data.length; i += 4) {
    s = (s * 1103515245 + 12345) >>> 0;
    const v = (s >>> 24) & 255;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return g.createPattern(c, 'repeat');
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

export interface BlockSprites {
  /** keyed by type; Tough has an extra cracked variant */
  normal: Sprite[];
  cracked: Sprite;
  white: Sprite;
  /** gold rim: block is protected by an adjacent SHIELD */
  guard: Sprite;
  /** world size of the block body inside the sprite, and the margin in px */
  pad: number;
}

/**
 * Bakes neon-glass block sprites at the current device scale (px per world unit).
 * Sprite = block body + baked outer glow. Drawn centred on the block.
 */
export function bakeBlocks(blockWorld: number, scale: number): BlockSprites {
  const body = blockWorld * scale;
  const pad = Math.ceil(14 * scale);
  const size = body + pad * 2;
  const rad = 13 * scale;
  const lw = Math.max(1.5, 3 * scale);

  const make = (type: BlockType, cracked: boolean): Sprite => {
    const c = canvas(size, size);
    const g = c.getContext('2d')!;
    const rgb = TYPE_RGB[type];
    const x = pad, y = pad;
    // outer glow (bake-time shadowBlur only)
    g.save();
    g.shadowColor = rgba(rgb, 0.85);
    g.shadowBlur = 12 * scale;
    roundRect(g, x, y, body, body, rad);
    g.strokeStyle = rgba(rgb, 0.9);
    g.lineWidth = lw;
    g.stroke();
    g.restore();
    // glass body
    const fill = g.createLinearGradient(x, y, x + body, y + body);
    fill.addColorStop(0, rgba(rgb, 0.34));
    fill.addColorStop(0.5, rgba(rgb, 0.12));
    fill.addColorStop(1, rgba(rgb, 0.22));
    roundRect(g, x, y, body, body, rad);
    g.fillStyle = 'rgba(8,12,34,0.72)';
    g.fill();
    g.fillStyle = fill;
    g.fill();
    // crisp rim
    g.lineWidth = lw;
    g.strokeStyle = rgba(rgb, 1);
    g.stroke();
    // glass facet: diagonal sheen + top edge highlight
    g.save();
    roundRect(g, x, y, body, body, rad);
    g.clip();
    g.globalCompositeOperation = 'lighter';
    const sheen = g.createLinearGradient(x, y, x + body * 0.6, y + body * 0.6);
    sheen.addColorStop(0, 'rgba(255,255,255,0.28)');
    sheen.addColorStop(0.5, 'rgba(255,255,255,0.04)');
    sheen.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = sheen;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + body * 0.78, y);
    g.lineTo(x, y + body * 0.78);
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.55)';
    g.lineWidth = Math.max(1, 1.5 * scale);
    g.beginPath();
    g.moveTo(x + rad, y + lw * 1.3);
    g.lineTo(x + body - rad, y + lw * 1.3);
    g.stroke();
    g.restore();

    const cx = x + body / 2, cy = y + body / 2;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    if (type === BlockType.Tough) {
      // double rim = armoured
      roundRect(g, x + 8 * scale, y + 8 * scale, body - 16 * scale, body - 16 * scale, rad * 0.6);
      g.strokeStyle = rgba(rgb, 0.7);
      g.lineWidth = Math.max(1, 2 * scale);
      g.stroke();
      if (cracked) {
        g.strokeStyle = 'rgba(255,255,255,0.85)';
        g.lineWidth = Math.max(1, 2 * scale);
        g.beginPath();
        g.moveTo(x + body * 0.18, y + body * 0.1);
        g.lineTo(x + body * 0.42, y + body * 0.38);
        g.lineTo(x + body * 0.36, y + body * 0.56);
        g.lineTo(x + body * 0.62, y + body * 0.86);
        g.moveTo(x + body * 0.42, y + body * 0.38);
        g.lineTo(x + body * 0.7, y + body * 0.3);
        g.lineTo(x + body * 0.9, y + body * 0.42);
        g.moveTo(x + body * 0.36, y + body * 0.56);
        g.lineTo(x + body * 0.12, y + body * 0.7);
        g.stroke();
      }
    } else if (type === BlockType.Bomb) {
      g.save();
      g.shadowColor = rgba(rgb, 1);
      g.shadowBlur = 10 * scale;
      g.fillStyle = rgba(rgb, 0.95);
      g.beginPath();
      g.arc(cx, cy + 4 * scale, body * 0.2, 0, Math.PI * 2);
      g.fill();
      g.restore();
      g.strokeStyle = rgba(rgb, 1);
      g.lineWidth = Math.max(1, 3 * scale);
      g.beginPath();
      g.moveTo(cx + body * 0.12, cy - body * 0.12);
      g.quadraticCurveTo(cx + body * 0.22, cy - body * 0.3, cx + body * 0.3, cy - body * 0.26);
      g.stroke();
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(cx + body * 0.31, cy - body * 0.27, 3.5 * scale, 0, Math.PI * 2);
      g.fill();
    } else if (type === BlockType.Split) {
      g.fillStyle = rgba(rgb, 1);
      g.save();
      g.shadowColor = rgba(rgb, 1);
      g.shadowBlur = 8 * scale;
      g.beginPath();
      g.arc(cx - body * 0.13, cy, body * 0.1, 0, Math.PI * 2);
      g.arc(cx + body * 0.13, cy, body * 0.1, 0, Math.PI * 2);
      g.fill();
      g.restore();
      g.strokeStyle = rgba(rgb, 1);
      g.lineWidth = Math.max(1, 3 * scale);
      g.beginPath();
      g.moveTo(cx + body * 0.24, cy - body * 0.3);
      g.lineTo(cx + body * 0.24, cy - body * 0.14);
      g.moveTo(cx + body * 0.16, cy - body * 0.22);
      g.lineTo(cx + body * 0.32, cy - body * 0.22);
      g.stroke();
    } else if (type === BlockType.Prism) {
      // inner triangle with a spectral edge — the signature block
      const tr = body * 0.3;
      g.save();
      g.shadowColor = 'rgba(160,220,255,1)';
      g.shadowBlur = 10 * scale;
      const grad = g.createLinearGradient(cx - tr, cy - tr, cx + tr, cy + tr);
      SPECTRUM.forEach((col, i) => grad.addColorStop(i / (SPECTRUM.length - 1), col));
      g.strokeStyle = grad;
      g.lineWidth = Math.max(1.5, 3.5 * scale);
      g.beginPath();
      for (let i = 0; i < 3; i++) {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / 3;
        const px = cx + Math.cos(a) * tr, py = cy + 3 * scale + Math.sin(a) * tr;
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.closePath();
      g.stroke();
      g.restore();
    } else if (type === BlockType.Mirror) {
      // MIRROR: polished face — two diagonal light bands + a bright inner bevel, no glyph
      g.save();
      roundRect(g, x, y, body, body, rad);
      g.clip();
      g.globalCompositeOperation = 'lighter';
      const face = g.createLinearGradient(x, y + body, x + body, y);
      face.addColorStop(0, rgba(rgb, 0.05));
      face.addColorStop(0.38, rgba(rgb, 0.08));
      face.addColorStop(0.44, 'rgba(255,255,255,0.42)');
      face.addColorStop(0.5, rgba(rgb, 0.1));
      face.addColorStop(0.62, 'rgba(255,255,255,0.22)');
      face.addColorStop(0.66, rgba(rgb, 0.06));
      face.addColorStop(1, rgba(rgb, 0.16));
      g.fillStyle = face;
      g.fillRect(x, y, body, body);
      g.restore();
      roundRect(g, x + 7 * scale, y + 7 * scale, body - 14 * scale, body - 14 * scale, rad * 0.55);
      g.strokeStyle = 'rgba(255,255,255,0.7)';
      g.lineWidth = Math.max(1, 1.5 * scale);
      g.stroke();
    } else if (type === BlockType.Shield) {
      // SHIELD: heater-shield emblem
      const w = body * 0.24, h = body * 0.3;
      g.save();
      g.shadowColor = rgba(rgb, 1);
      g.shadowBlur = 10 * scale;
      g.beginPath();
      g.moveTo(cx - w, cy - h * 0.8);
      g.lineTo(cx + w, cy - h * 0.8);
      g.lineTo(cx + w, cy - h * 0.05);
      g.quadraticCurveTo(cx + w, cy + h * 0.7, cx, cy + h);
      g.quadraticCurveTo(cx - w, cy + h * 0.7, cx - w, cy - h * 0.05);
      g.closePath();
      g.strokeStyle = rgba(rgb, 1);
      g.lineWidth = Math.max(1.5, 3.5 * scale);
      g.stroke();
      g.restore();
    }
    return c;
  };

  const normal: Sprite[] = [];
  for (let t = 0; t < BLOCK_TYPES; t++) normal.push(make(t as BlockType, false));
  const cracked = make(BlockType.Tough, true);

  // gold aura rim for blocks a SHIELD protects (drawn additively over the block)
  const guard = canvas(size, size);
  const gg = guard.getContext('2d')!;
  gg.save();
  gg.shadowColor = 'rgba(255,210,90,1)';
  gg.shadowBlur = 9 * scale;
  roundRect(gg, pad - 2 * scale, pad - 2 * scale, body + 4 * scale, body + 4 * scale, rad + 2 * scale);
  gg.strokeStyle = 'rgba(255,214,100,0.95)';
  gg.lineWidth = Math.max(1.5, 3 * scale);
  gg.stroke();
  gg.restore();

  const white = canvas(size, size);
  const wg = white.getContext('2d')!;
  roundRect(wg, pad, pad, body, body, rad);
  wg.fillStyle = '#ffffff';
  wg.fill();
  return { normal, cracked, white, guard, pad };
}

/** Fever vignette: transparent centre → dark edges (drawn stretched over the viewport). */
export function bakeVignette(size = 256): Sprite {
  const c = canvas(size, size);
  const g = c.getContext('2d')!;
  const r = size / 2;
  const grad = g.createRadialGradient(r, r, r * 0.45, r, r, r * 1.05);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(0.7, 'rgba(10,0,30,0.35)');
  grad.addColorStop(1, 'rgba(6,0,20,0.8)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

/** Big logo prism for title/background (baked; rotated at draw time). */
export function bakeLogoPrism(size: number): Sprite {
  const c = canvas(size, size);
  const g = c.getContext('2d')!;
  const cx = size / 2, cy = size / 2 + size * 0.04;
  const r = size * 0.36;
  const pts: [number, number][] = [];
  for (let i = 0; i < 3; i++) {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / 3;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  g.save();
  g.shadowColor = 'rgba(120,220,255,0.9)';
  g.shadowBlur = size * 0.06;
  const fill = g.createLinearGradient(pts[0]![0], pts[0]![1], cx, cy + r);
  fill.addColorStop(0, 'rgba(120,220,255,0.30)');
  fill.addColorStop(1, 'rgba(150,90,255,0.10)');
  g.fillStyle = fill;
  g.beginPath();
  g.moveTo(...pts[0]!);
  g.lineTo(...pts[1]!);
  g.lineTo(...pts[2]!);
  g.closePath();
  g.fill();
  const edge = g.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  SPECTRUM.forEach((col, i) => edge.addColorStop(i / (SPECTRUM.length - 1), col));
  g.strokeStyle = edge;
  g.lineWidth = size * 0.018;
  g.lineJoin = 'round';
  g.stroke();
  g.restore();
  // inner facet lines
  g.strokeStyle = 'rgba(255,255,255,0.35)';
  g.lineWidth = size * 0.006;
  g.beginPath();
  g.moveTo(...pts[0]!);
  g.lineTo(cx, cy + r * 0.15);
  g.lineTo(...pts[1]!);
  g.moveTo(cx, cy + r * 0.15);
  g.lineTo(...pts[2]!);
  g.stroke();
  return c;
}

/** BOSS CORE (2×2 block): hot magenta armoured glass + hexagon emblem, baked at device scale. */
export function bakeCore(sizeWorld: number, scale: number): Sprite {
  const body = sizeWorld * scale;
  const pad = Math.ceil(22 * scale);
  const c = canvas(body + pad * 2, body + pad * 2);
  const g = c.getContext('2d')!;
  const rgb = TYPE_RGB[BlockType.Core];
  const x = pad, y = pad, rad = 22 * scale, lw = Math.max(2, 4 * scale);
  g.save();
  g.shadowColor = rgba(rgb, 1);
  g.shadowBlur = 22 * scale;
  roundRect(g, x, y, body, body, rad);
  g.strokeStyle = rgba(rgb, 1);
  g.lineWidth = lw * 1.4;
  g.stroke();
  g.restore();
  const fill = g.createRadialGradient(x + body / 2, y + body / 2, body * 0.05, x + body / 2, y + body / 2, body * 0.7);
  fill.addColorStop(0, rgba(rgb, 0.55));
  fill.addColorStop(0.6, 'rgba(30,6,40,0.85)');
  fill.addColorStop(1, rgba(rgb, 0.25));
  roundRect(g, x, y, body, body, rad);
  g.fillStyle = fill;
  g.fill();
  // armour: inner rim + corner rivets
  roundRect(g, x + 12 * scale, y + 12 * scale, body - 24 * scale, body - 24 * scale, rad * 0.6);
  g.strokeStyle = rgba(rgb, 0.65);
  g.lineWidth = Math.max(1, 2.5 * scale);
  g.stroke();
  g.fillStyle = '#ffffff';
  for (const [px, py] of [[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]] as const) {
    g.beginPath();
    g.arc(x + body * px, y + body * py, 4 * scale, 0, Math.PI * 2);
    g.fill();
  }
  // hexagon emblem
  const cx = x + body / 2, cy = y + body / 2, hr = body * 0.42;
  g.save();
  g.shadowColor = 'rgba(255,255,255,0.9)';
  g.shadowBlur = 10 * scale;
  g.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 6 + (i * Math.PI) / 3;
    const px = cx + Math.cos(a) * hr, py = cy + Math.sin(a) * hr;
    if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  g.closePath();
  g.strokeStyle = 'rgba(255,220,250,0.9)';
  g.lineWidth = Math.max(1.5, 3 * scale);
  g.stroke();
  g.restore();
  return c;
}

/** STAR skin head: 4-point sparkle star, white core with a pale-gold glow. */
export function bakeStarHead(size: number): Sprite {
  const c = canvas(size, size);
  const g = c.getContext('2d')!;
  const r = size / 2;
  g.save();
  g.shadowColor = 'rgba(255,240,160,1)';
  g.shadowBlur = size * 0.12;
  g.fillStyle = '#ffffff';
  g.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 4;
    const rr = i % 2 === 0 ? r * 0.92 : r * 0.26;
    const px = r + Math.cos(a) * rr, py = r + Math.sin(a) * rr;
    if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  g.closePath();
  g.fill();
  g.restore();
  return c;
}

/** SHARD skin head: a prism triangle with a spectral edge (points along the flight path). */
export function bakeShardHead(size: number): Sprite {
  const c = canvas(size, size);
  const g = c.getContext('2d')!;
  const r = size * 0.42, cx = size / 2, cy = size / 2 + size * 0.04;
  const grad = g.createLinearGradient(0, 0, size, size);
  SPECTRUM.forEach((col, i) => grad.addColorStop(i / (SPECTRUM.length - 1), col));
  g.save();
  g.shadowColor = 'rgba(200,180,255,1)';
  g.shadowBlur = size * 0.1;
  g.beginPath();
  for (let i = 0; i < 3; i++) {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / 3;
    const px = cx + Math.cos(a) * r, py = cy + Math.sin(a) * r;
    if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  g.closePath();
  g.fillStyle = 'rgba(255,255,255,0.92)';
  g.fill();
  g.strokeStyle = grad;
  g.lineWidth = size * 0.08;
  g.lineJoin = 'round';
  g.stroke();
  g.restore();
  return c;
}
