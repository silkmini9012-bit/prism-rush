// Fixed-size particle pool. No allocation after construction; when full, new spawns are dropped.

export const enum PK {
  Shard = 0, // rotating quad with gravity
  Spark = 1, // additive glow dot
  Ring = 2, // expanding shock ring
  Ray = 3, // light beam from a centre
}

export interface Particle {
  kind: PK;
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vr: number;
  life: number;
  max: number;
  size: number;
  color: string;
  /** rgb index into the glow-sprite cache (sparks) */
  glow: number;
}

export const MAX_PARTICLES = 600;

export class ParticlePool {
  readonly items: Particle[] = [];
  /** live particles are kept packed in [0, count) */
  count = 0;

  constructor(readonly cap = MAX_PARTICLES) {
    for (let i = 0; i < cap; i++) {
      this.items.push({ kind: PK.Spark, x: 0, y: 0, vx: 0, vy: 0, rot: 0, vr: 0, life: 0, max: 1, size: 1, color: '#fff', glow: 0 });
    }
  }

  spawn(kind: PK, x: number, y: number, vx: number, vy: number, life: number, size: number, color: string, glow = 0): Particle | null {
    if (this.count >= this.cap) return null;
    const p = this.items[this.count++]!;
    p.kind = kind;
    p.x = x;
    p.y = y;
    p.vx = vx;
    p.vy = vy;
    p.rot = Math.random() * Math.PI;
    p.vr = (Math.random() - 0.5) * 14;
    p.life = life;
    p.max = life;
    p.size = size;
    p.color = color;
    p.glow = glow;
    return p;
  }

  update(dt: number): void {
    const it = this.items;
    let i = 0;
    while (i < this.count) {
      const p = it[i]!;
      p.life -= dt;
      if (p.life <= 0) {
        // swap-remove keeps the live range packed
        const last = this.count - 1;
        it[i] = it[last]!;
        it[last] = p;
        this.count--;
        continue;
      }
      if (p.kind === PK.Shard) {
        p.vy += 1800 * dt;
        const damp = Math.exp(-2.2 * dt);
        p.vx *= damp;
        p.vy *= damp;
        p.rot += p.vr * dt;
      } else if (p.kind === PK.Spark) {
        const damp = Math.exp(-4 * dt);
        p.vx *= damp;
        p.vy *= damp;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      i++;
    }
  }

  clear(): void {
    this.count = 0;
  }
}
