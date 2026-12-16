// Pure water-sensing and obstacle-avoidance steering helpers for Koi.

import { add, clamp, len, mul, norm, sub, type Vec3 } from '../math/vec3';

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
