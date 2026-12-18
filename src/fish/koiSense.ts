// Pure water-sensing, probe layout, obstacle avoidance, and chain-constraint helpers for Koi.

import { add, clamp, cross, dot, len, mul, norm, sub, type Vec3 } from '../math/vec3';

export interface KoiWaterReading {
  wet: number;
  submerged: number;
  uSum: Vec3;
  sandClear: number;
  airAbove: number;
  exposed: boolean;
  air: (index: number) => number;
}

/** Summarizes submerged fraction, flow sum, sand clearance, and overhead air from GPU probes. */
export function summarizeKoiSense(
  sn: { probes: Float32Array; sand: Float32Array } | null,
  spine: Vec3[],
  bodyProbes: readonly number[],
  iso: number,
): KoiWaterReading {
  let wet = 0;
  let uSum: Vec3 = [0, 0, 0];
  let sandClear = 1;
  if (sn) {
    for (let k = 0; k < bodyProbes.length; k++) {
      if (sn.probes[4 * k + 3] > iso) {
        wet++;
        uSum = add(uSum, [sn.probes[4 * k], sn.probes[4 * k + 1], sn.probes[4 * k + 2]]);
      }
      sandClear = Math.min(sandClear, spine[bodyProbes[k]][1] - sn.sand[k]);
    }
  }
  const submerged = sn ? wet / bodyProbes.length : 1;
  const air = (k: number): number => (sn ? clamp(1 - sn.probes[4 * k + 3] / iso, 0, 1) : 0);
  const airAbove = Math.max(air(6), air(7), 0.6 * air(8));
  const exposed = submerged < 0.999 || air(6) > 0.3 || air(7) > 0.3;
  return { wet, submerged, uSum, sandClear, airAbove, exposed, air };
}

/** Computes glass, sand-bed, and surface-air avoidance steering vector for the koi. */
export function computeKoiAvoidance(opts: {
  head: Vec3;
  spine0Y: number;
  chain5: Vec3;
  heading: Vec3;
  speed: number;
  scale: number;
  radius: number;
  feeding: boolean;
  foodPosY: number | null;
  sn: { probes: Float32Array; sand: Float32Array } | null;
  reading: KoiWaterReading;
  probes: Float32Array;
}): Vec3 {
  const { head, spine0Y, chain5, heading: h, speed, scale: k, radius, feeding, foodPosY, sn, reading, probes } = opts;
  let avoid: Vec3 = [0, 0, 0];
  const lookAhead = Math.max(0.12, 0.7 * speed);
  for (const p of [head, add(head, mul(h, 0.12)), add(head, mul(h, lookAhead)), chain5]) {
    const r = len(p);
    const clear = radius - r - 0.05 * k;
    const m = (feeding ? 0.07 : 0.16) * k;
    if (clear < m) avoid = add(avoid, mul(p, (-2.6 * ((m - clear) / m) ** 2) / Math.max(r, 1e-6)));
  }
  if (sn) {
    const clearSand = Math.min(head[1] - sn.sand[0], reading.sandClear, spine0Y + 0.1 * h[1] - sn.sand[0]);
    const foodLow = feeding && foodPosY !== null && foodPosY - sn.sand[0] < 0.15 * k;
    const ms = (foodLow ? 0.025 : 0.12) * k;
    if (clearSand < ms) avoid = add(avoid, [0, 2.4 * ((ms - clearSand) / ms) ** 2, 0]);
    for (const idx of [9, 10, 11, 12, 13, 14, 15]) {
      const at: Vec3 = [probes[4 * idx], probes[4 * idx + 1], probes[4 * idx + 2]];
      const dir = norm(sub(at, head));
      const a = reading.air(idx);
      if (a > 0.3) avoid = add(avoid, add(mul(dir, -1.2 * a), [0, -0.8 * a, 0]));
      if (idx <= 13 && !foodLow && at[1] < sn.sand[idx] + 0.03) avoid = add(avoid, add(mul(dir, -0.8), [0, 0.8, 0]));
    }
    if (reading.airAbove > 0) avoid = add(avoid, [0, -3 * reading.airAbove, 0]);
    if (reading.air(8) > 0) avoid = add(avoid, [0, -1.4 * reading.air(8), 0]);
  }
  return avoid;
}

/** Packs KOI_PROBES water-sampling points around the spine, back, snout, and flanks. */
export function buildKoiProbePoints(
  probeCount: number,
  spine: Vec3[],
  bodyProbes: readonly number[],
  heading: Vec3,
  scale: number,
): Float32Array {
  const out = new Float32Array(probeCount * 4);
  const head = spine[0];
  const right = norm(cross(heading, [0, 1, 0]));
  const pts: Vec3[] = [
    ...bodyProbes.map((i) => spine[i]),
    add(spine[2], [0, 0.06 * scale, 0]),
    add(spine[6], [0, 0.07 * scale, 0]),
    add(spine[6], [0, 0.13 * scale, 0]),
    add(head, mul(heading, 0.1 * scale)),
    add(head, mul(heading, 0.2 * scale)),
    add(add(head, mul(heading, 0.15 * scale)), [0, 0.08 * scale, 0]),
    add(add(head, mul(heading, 0.15 * scale)), [0, -0.08 * scale, 0]),
    add(head, mul(heading, 0.3 * scale)),
    add(head, mul(right, 0.12 * scale)),
    add(head, mul(right, -0.12 * scale)),
  ];
  pts.forEach((p, i) => out.set([p[0], p[1], p[2], 0], 4 * i));
  return out;
}

/** Ray distance from p along unit direction d before hitting the glass, water surface, or sand. */
export function koiFreeDistance(
  p: Vec3,
  d: Vec3,
  radius: number,
  sandLevel: number,
  level: number,
  scale: number,
): number {
  const R = radius - 0.14 * scale;
  const b = dot(p, d);
  const c = dot(p, p) - R * R;
  const disc = b * b - c;
  let t = disc > 0 ? Math.max(0, -b + Math.sqrt(disc)) : 0;
  if (d[1] > 1e-4) t = Math.min(t, Math.max(0, (level - 0.12 * scale - p[1]) / d[1]));
  if (d[1] < -1e-4) t = Math.min(t, Math.max(0, (sandLevel + 0.12 * scale - p[1]) / d[1]));
  return t;
}

/** Advances the follow-the-leader backbone chain and pushes it clear of glass and sand. */
export function advanceKoiChain(
  chain: Vec3[],
  drift: Vec3,
  heading: Vec3,
  speed: number,
  seg: number,
  dt: number,
  radius: number,
  bodyProbes: readonly number[],
  sand: Float32Array | null,
  halfThickness: (s: number) => number,
): { chain: Vec3[]; drift: Vec3 } {
  const n = chain.length;
  let nextChain = chain.slice();
  let nextDrift = drift;
  nextChain[0] = add(nextChain[0], mul(add(mul(heading, speed), nextDrift), dt));
  for (let i = 1; i < n; i++) {
    const carried = add(nextChain[i], mul(nextDrift, dt));
    nextChain[i] = add(nextChain[i - 1], mul(norm(sub(carried, nextChain[i - 1])), seg));
  }
  for (let pass = 0; pass < 2; pass++) {
    let worst = 0;
    let dir: Vec3 = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      const p = nextChain[i];
      const r = len(p);
      const excess = r + halfThickness(i / (n - 1)) + 0.006 - radius;
      if (excess > worst) {
        worst = excess;
        dir = mul(p, -1 / Math.max(r, 1e-6));
      }
    }
    if (worst > 0) {
      nextChain = nextChain.map((p) => add(p, mul(dir, worst)));
      const out = -dot(nextDrift, dir);
      if (out > 0) nextDrift = add(nextDrift, mul(dir, out));
    }
  }
  if (sand) {
    let worst = 0;
    for (let k = 0; k < bodyProbes.length; k++) {
      const i = bodyProbes[k];
      const excess = sand[k] + halfThickness(i / (n - 1)) + 0.004 - nextChain[i][1];
      worst = Math.max(worst, excess);
    }
    if (worst > 0) {
      nextChain = nextChain.map((p) => add(p, [0, worst, 0]));
      if (nextDrift[1] < 0) nextDrift = [nextDrift[0], 0, nextDrift[2]];
    }
  }
  return { chain: nextChain, drift: nextDrift };
}
