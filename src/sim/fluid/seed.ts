// CPU seeding geometry for water particles, resting sand bed, and suspended motes.

import type { SimConfig } from '../../config';
import { rockHeight, sandRestHeight } from '../../reef/rock';

/** How a globe's water is seeded (computeSeedPlan): per column of the particle lattice (x
 *  fastest, then z), its first particle's place in the list, and its lowest point (low 16 bits)
 *  and how many (high 16); how many particles in all; the sand's thickness at rest, per column
 *  of the bed; and the motes. */
export interface SeedPlan {
  columns: Uint32Array;
  count: number;
  sand: Float32Array;
  motes: Float32Array;
}

export interface SeedDomain {
  cfg: SimConfig;
  n: number;
  h: number;
  radius: number;
  halfSize: number;
  sandN: number;
  moteCount: number;
}

/** Height (from the bottom) of the water line that fills `fraction` of a sphere. */
export function fillHeight(radius: number, fraction: number): number {
  const target = fraction * (4 / 3) * Math.PI * radius ** 3;
  let lo = 0;
  let hi = 2 * radius;
  for (let i = 0; i < 60; i++) {
    const h = 0.5 * (lo + hi);
    const v = (Math.PI * h * h * (3 * radius - h)) / 3;
    if (v < target) lo = h;
    else hi = h;
  }
  return 0.5 * (lo + hi);
}

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The particle lattice's points a cell, each way. */
export function seedSubdivisions(particlesPerCell: number): number {
  return Math.max(1, Math.round(Math.cbrt(particlesPerCell)));
}

/** The bed at rest under the floor point (x, z): the sand's level (cfg.sandLevel), or in the
 *  reef the sand's resting shape or the rock, whichever is higher. */
export function bedAt(cfg: SimConfig, x: number, z: number, rock: boolean): number {
  return rock ? Math.max(sandRestHeight(x, z), rockHeight(x, z)) : cfg.sandLevel;
}

/** The sand at rest: a level bed at cfg.sandLevel (in the reef, its resting shape): thickness
 *  of each column above its floor (the glass, or the reef rock where that is higher: the rock
 *  rises out of the sand). */
function seedSand(domain: SeedDomain, rock: boolean): Float32Array {
  const { sandN: N, radius: R, cfg } = domain;
  const thickness = new Float32Array(N * N);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = (((i + 0.5) / N) * 2 - 1) * R;
      const z = (((j + 0.5) / N) * 2 - 1) * R;
      const r2 = x * x + z * z;
      if (r2 >= R * R) continue;
      const bottom = Math.max(-Math.sqrt(R * R - r2), rock ? rockHeight(x, z) : -10);
      const top = rock ? sandRestHeight(x, z) : cfg.sandLevel;
      thickness[i + N * j] = Math.min(Math.max(top - bottom, 0), cfg.sandMaxThickness);
    }
  }
  return thickness;
}

/** Motes scattered through the initial water, up to just under its line (w: size, mostly
 *  small, a few larger flakes). */
function seedMotes(domain: SeedDomain, level: number, rock: boolean): Float32Array {
  const { moteCount, radius, cfg } = domain;
  const out = new Float32Array(moteCount * 4);
  const rand = mulberry32(0x51ed27);
  const lo = cfg.sandLevel + 0.02;
  const hi = level - 0.02;
  const r = radius - 0.02;
  for (let i = 0; i < moteCount; ) {
    const x = (rand() * 2 - 1) * r;
    const y = lo + (hi - lo) * rand();
    const z = (rand() * 2 - 1) * r;
    if (x * x + y * y + z * z > r * r || y < bedAt(cfg, x, z, rock) + 0.02) continue;
    out.set([x, y, z, 0.35 + 1.4 * rand() ** 3], 4 * i);
    i++;
  }
  return out;
}

/** How the water is seeded for this fill and bed (with the reef's rock or not): every point of
 *  the particle lattice inside the glass (0.3 cells in), over the bed (0.3 cells up) and under
 *  the water line, as the runs of them up each column (the points between two heights: no need
 *  to test each one). seed.wgsl puts them in place. */
export function computeSeedPlan(domain: SeedDomain, fill: number, rock: boolean): SeedPlan {
  const { n, h, radius, cfg, halfSize } = domain;
  const sub = seedSubdivisions(cfg.particlesPerCell);
  const L = n * sub;
  const step = h / sub;
  const o = -halfSize;
  const waterLine = -radius + fillHeight(radius, fill);
  const rMax = radius - 0.3 * h;
  // (A lattice point's height.)
  const at = (y: number): number => o + (y + 0.5) * step;
  const columns = new Uint32Array(2 * L * L);
  let count = 0;
  for (let Z = 0; Z < L; Z++) {
    const z = at(Z);
    for (let X = 0; X < L; X++) {
      const x = at(X);
      const c = 2 * (X + L * Z);
      columns[c] = count;
      const r2 = rMax * rMax - x * x - z * z;
      if (r2 <= 0) continue;
      // (Its points strictly between the bed and the water line, and inside the glass.)
      const lo = Math.max(bedAt(cfg, x, z, rock) + 0.3 * h, -Math.sqrt(r2));
      const hi = Math.min(waterLine, Math.sqrt(r2));
      let y0 = Math.max(0, Math.floor((lo - o) / step - 0.5));
      while (y0 < L && at(y0) <= lo) y0++;
      let y1 = Math.min(L - 1, Math.ceil((hi - o) / step - 0.5));
      while (y1 >= y0 && at(y1) >= hi) y1--;
      if (y1 < y0) continue;
      columns[c + 1] = y0 | ((y1 - y0 + 1) << 16);
      count += y1 - y0 + 1;
    }
  }
  return { columns, count, sand: seedSand(domain, rock), motes: seedMotes(domain, waterLine, rock) };
}
