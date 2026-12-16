// Clownfish body profile and anemone crown height envelope (CPU mirror of clownWGSL.ts).

import type { AnemoneData } from '../reef/anemone';
import { clamp, type Vec3 } from '../math/vec3';

/** The body's profile (as clown_prof in clownWGSL.ts): value at s (0 snout .. 1 tail base). */
export function clownProf(s: number, m: number, p: number, e: number, blunt: number): number {
  if (s <= 0) return 0;
  if (s < p) {
    const x = s / p;
    return m * Math.max(x * (2 - x), 1e-5) ** blunt;
  }
  if (s < 1) return e + (m - e) * 0.5 * (1 + Math.cos((Math.PI * (s - p)) / (1 - p)));
  return e;
}

/** Half width, half height and centre height of the body at s (body lengths; as clown_section). */
export function clownSection(s: number): [number, number, number] {
  const top = clownProf(s, 0.235, 0.37, 0.085, 0.36);
  const bot = clownProf(s, 0.205, 0.43, 0.08, 0.4);
  return [clownProf(s, 0.098, 0.3, 0.033, 0.42), 0.5 * (top + bot), 0.5 * (top - bot)];
}

/** Where the crown of tentacles ends, round the anemone: the height of the tentacles' tips above
 *  the foot by their distance from its axis, and the foot (globe frame). */
export class Crown {
  readonly foot: Vec3;
  private readonly top: number[] = [];
  private static readonly BINS = 24;
  private static readonly REACH = 0.48;

  constructor(anemone: AnemoneData) {
    this.foot = [...anemone.foot];
    const sums = Array.from({ length: Crown.BINS }, () => [] as number[]);
    const T = anemone.tentacleCount;
    const nodes = anemone.nodeCount / T;
    for (let t = 0; t < T; t++) {
      const k = (t + 1) * nodes - 1;
      const x = anemone.pos[4 * k] - this.foot[0];
      const y = anemone.pos[4 * k + 1] - this.foot[1];
      const z = anemone.pos[4 * k + 2] - this.foot[2];
      const b = Math.min(Crown.BINS - 1, Math.floor((Math.hypot(x, z) / Crown.REACH) * Crown.BINS));
      sums[b].push(y);
    }
    // (Most of the tips, not the tallest stray: three quarters of the way up.)
    let last = 0.2;
    for (let b = 0; b < Crown.BINS; b++) {
      const v = sums[b].sort((a, c) => a - c);
      if (v.length > 0) last = v[Math.floor(v.length * 0.75)];
      this.top.push(last);
    }
  }

  /** Height of the crown above the foot at distance rho from the axis. */
  height(rho: number): number {
    const g = clamp((rho / Crown.REACH) * Crown.BINS - 0.5, 0, Crown.BINS - 1.001);
    const i = Math.floor(g);
    return this.top[i] + (this.top[i + 1] - this.top[i]) * (g - i);
  }
}
