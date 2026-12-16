// Shared 3D vector and scalar math helpers used across fish, kelp, and reef modules.

export type Vec3 = [number, number, number];

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);

/** Normalizes a vector, returning `fallback` when its length is <= 1e-9. */
export const norm = (a: Vec3, fallback: Vec3 = [0, 1, 0]): Vec3 => {
  const l = len(a);
  return l > 1e-9 ? mul(a, 1 / l) : fallback;
};

/** Normalizes a vector by clamping its divisor below at 1e-9 (no direction fallback). */
export const unit = (a: Vec3): Vec3 => mul(a, 1 / Math.max(len(a), 1e-9));

export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/** Exponential smoothing step toward `target` with time constant `tau`. */
export const approach = (x: number, target: number, dt: number, tau: number): number =>
  x + (target - x) * (1 - Math.exp(-dt / tau));

/** Wraps an angle in radians into (-pi, pi]. */
export const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** Cubic smoothstep over [0, 1]. */
export const smooth01 = (x: number): number => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};

/** Rodrigues rotation of `v` about unit axis `k` by angle `a` (radians). */
export const rotate = (v: Vec3, k: Vec3, a: number): Vec3 => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)));
};
