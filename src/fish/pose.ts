// Shared spine kinematics and GPU pose-texture packing helpers for Koi and Clownfish.

import { KOI_SPINE, KOI_TEXEL } from './koiWGSL';
import { add, clamp, cross, dot, len, mul, norm, sub, type Vec3 } from '../math/vec3';

export interface PairedFinPose {
  origin: Vec3;
  length: number;
  span: Vec3;
  flex: number;
  chord: Vec3;
  phase: number;
}

/** Body frame at arc length `a` from the snout: position, tangent (towards tail), up, right. */
export function spineFrameAt(
  spine: readonly Vec3[],
  up: Vec3,
  seg: number,
  a: number,
  fallback: Vec3,
): { p: Vec3; t: Vec3; u: Vec3; r: Vec3 } {
  const f = clamp(a / seg, 0, KOI_SPINE - 1.001);
  const i = Math.floor(f);
  const w = f - i;
  const p = add(mul(spine[i], 1 - w), mul(spine[i + 1], w));
  const t = norm(sub(spine[i + 1], spine[i]), fallback);
  const u = norm(sub(up, mul(t, dot(up, t))), fallback);
  return { p, t, u, r: cross(u, t) };
}

/** Writes the spine points, root, up vector, and bounding sphere into a pose row; returns `root`. */
export function writeSpineCore(
  d: Float32Array,
  o: number,
  spine: readonly Vec3[],
  lateral: readonly number[],
  up: Vec3,
  TL: number,
  LB: number,
  boundPad: number,
): Vec3 {
  const T = KOI_TEXEL;
  const root = spine[6];
  let c: Vec3 = [0, 0, 0];
  for (const p of spine) c = add(c, p);
  c = mul(c, 1 / KOI_SPINE);
  let r = 0;
  for (const p of spine) r = Math.max(r, len(sub(p, c)));
  for (let i = 0; i < KOI_SPINE; i++) {
    const p = sub(spine[i], root);
    d.set([p[0], p[1], p[2], lateral[i]], o + 4 * i);
  }
  d.set([root[0], root[1], root[2], TL], o + 4 * T.root);
  d.set([up[0], up[1], up[2], LB], o + 4 * T.up);
  const cb = sub(c, root);
  d.set([cb[0], cb[1], cb[2], r + boundPad * LB], o + 4 * T.bound);
  return root;
}

/** Writes paired fin texels (origin, span, chord) into a pose row relative to `root`. */
export function writePairedFins(
  d: Float32Array,
  o: number,
  root: Vec3,
  LB: number,
  fins: readonly PairedFinPose[],
): void {
  const T = KOI_TEXEL;
  fins.forEach((f, k) => {
    const fo = sub(f.origin, root);
    d.set([fo[0], fo[1], fo[2], f.length * LB], o + 4 * (T.fins + 3 * k));
    d.set([f.span[0], f.span[1], f.span[2], f.flex], o + 4 * (T.fins + 3 * k + 1));
    d.set([f.chord[0], f.chord[1], f.chord[2], f.phase], o + 4 * (T.fins + 3 * k + 2));
  });
}

/** Orthonormal bake-box axes along the chord from tail to snout, fish up, and right. */
export function fishBoxAxes(spine: readonly Vec3[], up: Vec3, fallback: Vec3): [Vec3, Vec3, Vec3] {
  const X = norm(sub(spine[0], spine[KOI_SPINE - 1]), fallback);
  let Y = sub(up, mul(X, dot(up, X)));
  if (len(Y) < 1e-4) Y = cross(X, Math.abs(X[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1]);
  Y = norm(Y, fallback);
  return [X, Y, cross(X, Y)];
}

/** Writes the bake box centre, voxel size, axes, and half-extents into a pose row. */
export function writeBoxFromAxes(
  d: Float32Array,
  o: number,
  axes: readonly [Vec3, Vec3, Vec3],
  lo: readonly number[],
  hi: readonly number[],
  fieldDims: readonly number[],
): void {
  let centre: Vec3 = [0, 0, 0];
  let voxel = 0;
  for (let a = 0; a < 3; a++) {
    centre = add(centre, mul(axes[a], 0.5 * (lo[a] + hi[a])));
    voxel = Math.max(voxel, (hi[a] - lo[a]) / fieldDims[a]);
  }
  const T = KOI_TEXEL;
  d.set([centre[0], centre[1], centre[2], voxel], o + 4 * T.box);
  for (let a = 0; a < 3; a++) {
    d.set([axes[a][0], axes[a][1], axes[a][2], 0.5 * (hi[a] - lo[a])], o + 4 * (T.box + 1 + a));
  }
}
