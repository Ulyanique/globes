// Spine swimming wave, body thickness estimate, and open-water target selection for Koi.

import { KOI_SHAPE, KOI_SPINE } from './koiWGSL';
import { clamp, cross, dot, len, mul, norm, rotate, sub, add, type Vec3 } from '../math/vec3';

/** Rough half thickness of the koi body at s (0 snout .. 1 tail tip), for collisions. */
export function koiHalfThickness(s: number, lb: number): number {
  const sb = s * (1 + KOI_SHAPE.tail);
  if (sb > 1) return 0.02 * lb;
  const bump = Math.sin(Math.PI * Math.min(1, Math.max(0, sb)) ** 0.7);
  return lb * (0.03 + 0.11 * bump);
}

/** Builds the spine with the carangiform swimming wave, body frame, and rigid skull segment. */
export function buildKoiSpine(opts: {
  heading: Vec3;
  roll: number;
  chain: Vec3[];
  seg: number;
  phase: number;
  amp: number;
  freq: number;
}): { up: Vec3; spine: Vec3[]; lateral: number[] } {
  const N = KOI_SPINE;
  const h = opts.heading;
  let right = cross(h, [0, 1, 0]);
  right = len(right) < 1e-4 ? [0, 0, 1] : norm(right);
  const up0 = cross(right, h);
  const up = norm(rotate(up0, h, opts.roll));

  const lambda = 0.95;
  const spine: Vec3[] = [];
  const lateral: number[] = [];
  for (let i = 0; i < N; i++) {
    const s = i / (N - 1);
    const a = opts.chain[Math.max(0, i - 1)];
    const b = opts.chain[Math.min(N - 1, i + 1)];
    const T = norm(sub(a, b));
    const U = norm(sub(up, mul(T, dot(up, T))));
    const L = cross(T, U);
    const env = (0.02 - 0.0825 * s + 0.1625 * s * s) / 0.1;
    const arg = opts.phase - (2 * Math.PI * s) / lambda;
    const off = opts.amp * env * Math.sin(arg);
    spine.push(add(opts.chain[i], mul(L, off)));
    lateral.push(opts.amp * env * Math.cos(arg) * 2 * Math.PI * opts.freq);
  }
  const neck = 3;
  const fwd = norm(sub(spine[neck - 1], spine[neck]));
  for (let i = neck - 2; i >= 0; i--) {
    spine[i] = add(spine[neck - 1], mul(fwd, (neck - 1 - i) * opts.seg));
    lateral[i] = lateral[neck - 1];
  }
  return { up, spine, lateral };
}

/** Picks a candidate open-water target ahead of the fish around the water centroid. */
export function pickKoiTarget(opts: {
  head: Vec3;
  heading: Vec3;
  centroid: Vec3 | undefined;
  radius: number;
  sandLevel: number;
  level: number;
  scale: number;
  rand: () => number;
}): Vec3 {
  const { head, heading: h, centroid: c, radius, sandLevel, level, scale, rand } = opts;
  const yMid = c ? c[1] : 0.5 * (sandLevel + level);
  const yLo = Math.max(sandLevel + 0.15 * scale, yMid - 0.1);
  const yHi = Math.min(level - 0.19 * scale, yMid + 0.1);
  let best: Vec3 = [0, 0.5 * (yLo + yHi), 0];
  let bestScore = -1e9;
  for (let k = 0; k < 8; k++) {
    const y = yLo + (yHi - yLo) * rand();
    // Preserves existing loop-counter behavior verbatim (flagged for review separately).
    const rMax = Math.max(0.05, Math.sqrt(Math.max(radius * radius - y * y, 0)) - 0.22 * k);
    const a = rand() * Math.PI * 2;
    const rr = rMax * Math.sqrt(rand());
    const cx = c ? clamp(c[0], -0.3, 0.3) : 0;
    const cz = c ? clamp(c[2], -0.3, 0.3) : 0;
    const p: Vec3 = [cx + rr * Math.cos(a), y, cz + rr * Math.sin(a)];
    const pr = len(p);
    if (pr > radius - 0.2 * k) continue;
    const d = sub(p, head);
    const dist = len(d);
    const ahead = dot(norm(d), h);
    const central = 1 - Math.hypot(p[0], p[2]) / Math.max(rMax + 0.22, 0.1);
    const score = 0.6 * ahead + 2.0 * central + 0.6 * rand() - Math.abs(dist - 0.5) - (dist < 0.2 ? 2 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = p;
    }
  }
  return best;
}
