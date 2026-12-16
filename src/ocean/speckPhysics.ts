// Pure CPU state initialization and scatter helpers for Ocean Specks.

import { splatFootprint } from './specksMath';

export const SPECK_Z_NEAR = -1.3;
export const SPECK_Z_FAR = -12;

export interface SpeckTraits {
  radius: Float32Array;
  width: Float32Array;
  sink: Float32Array;
  albedo: Float32Array;
  shine: Float32Array;
  sharp: Float32Array;
  tumble: Float32Array;
}

/** Fills random flake/fibre size, buoyancy, brightness, glint, and tumble rate arrays. */
export function initSpeckTraits(count: number, rand: () => number): SpeckTraits {
  const radius = new Float32Array(count);
  const width = new Float32Array(count);
  const sink = new Float32Array(count);
  const albedo = new Float32Array(count);
  const shine = new Float32Array(count);
  const sharp = new Float32Array(count);
  const tumble = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const fibre = rand() < 0.22;
    radius[i] = fibre ? 0.011 * Math.pow(1.9, rand()) : 0.0062 * Math.pow(2.2, rand() * rand());
    width[i] = fibre ? 0.15 + 0.2 * rand() : 0.45 + 0.55 * rand();
    sink[i] = 0.0035 + 0.0045 * (rand() + rand() - 1);
    albedo[i] = 0.55 + 0.45 * rand();
    const mirror = rand() < 0.45;
    shine[i] = mirror ? 0.7 + 0.3 * rand() : 0.08 * rand();
    sharp[i] = mirror ? 90 + 260 * rand() : 30 + 60 * rand();
    tumble[i] = 0.35 + 1.0 * rand();
  }
  return { radius, width, sink, albedo, shine, sharp, tumble };
}

/** Strews count specks uniformly inside the view-aligned tiling box with Shoemake orientations. */
export function scatterSpecks(
  count: number,
  tileX: number,
  tileY: number,
  cx: number,
  cy: number,
  cz: number,
  fx: number,
  fy: number,
  fz: number,
  pos: Float32Array,
  rot: Float32Array,
  spin: Float32Array,
  stageX: Float32Array,
  tumble: Float32Array,
  rand: () => number,
  gauss: () => number,
): void {
  for (let i = 0; i < count; i++) {
    const z = SPECK_Z_FAR + (SPECK_Z_NEAR - SPECK_Z_FAR) * rand();
    const along = (z - cz) / fz;
    pos[3 * i] = cx + fx * along + (rand() - 0.5) * tileX;
    pos[3 * i + 1] = cy + fy * along + (rand() - 0.5) * tileY;
    pos[3 * i + 2] = z;
    stageX[i] = -1;
    const u1 = rand();
    const u2 = 2 * Math.PI * rand();
    const u3 = 2 * Math.PI * rand();
    const a = Math.sqrt(1 - u1);
    const b = Math.sqrt(u1);
    rot[4 * i] = a * Math.sin(u2);
    rot[4 * i + 1] = a * Math.cos(u2);
    rot[4 * i + 2] = b * Math.sin(u3);
    rot[4 * i + 3] = b * Math.cos(u3);
    for (let c = 0; c < 3; c++) spin[3 * i + c] = tumble[i] * gauss();
  }
}

/** Projects a flake quaternion and writes its screen-space covariance ellipse and sun glint. */
export function writeSpeckSplat(
  i: number,
  px: number, py: number, pz: number,
  ox: number, oy: number, oz: number,
  d: number, xc: number, yc: number,
  qx: number, qy: number, qz: number, qw: number,
  smearX: number, smearY: number,
  rx: number, ry: number, rz: number,
  ux: number, uy: number, uz: number,
  fx: number, fy: number, fz: number,
  Lx: number, Ly: number, Lz: number,
  kPx: number, radius: number, width: number,
  albedo: number, shine: number, sharp: number,
  defocus: number, scale: number, focus: number, sigma2: number,
  aPos: Float32Array, aShape: Float32Array, aLight: Float32Array,
): void {
  const i4 = 4 * i;
  const xx = qx * qx, yy = qy * qy, zz = qz * qz;
  const xy = qx * qy, xz = qx * qz, yz = qy * qz;
  const wx2 = qw * qx, wy2 = qw * qy, wz2 = qw * qz;
  const ax = 1 - 2 * (yy + zz), ay = 2 * (xy + wz2), az = 2 * (xz - wy2);
  const bx = 2 * (xy - wz2), by = 1 - 2 * (xx + zz), bz = 2 * (yz + wx2);
  const nnx = 2 * (xz + wy2), nny = 2 * (yz - wx2), nnz = 1 - 2 * (xx + yy);

  const k = kPx / d;
  const sxp = xc / d;
  const syp = yc / d;
  const rw = radius * width;
  const aF = ax * fx + ay * fy + az * fz;
  const bF = bx * fx + by * fy + bz * fz;
  const a1x = k * radius * (ax * rx + ay * ry + az * rz - sxp * aF);
  const a1y = k * radius * (ax * ux + ay * uy + az * uz - syp * aF);
  const a2x = k * rw * (bx * rx + by * ry + bz * rz - sxp * bF);
  const a2y = k * rw * (bx * ux + by * uy + bz * uz - syp * bF);
  const blur = defocus * scale * Math.abs(1 - focus / d);
  const s2 = sigma2 + blur * blur;
  const { ixx, ixy, iyy, peak, area } = splatFootprint(a1x, a1y, a2x, a2y, smearX, smearY, s2);
  aShape[i4] = ixx;
  aShape[i4 + 1] = ixy;
  aShape[i4 + 2] = iyy;
  aShape[i4 + 3] = peak;

  const dist = Math.hypot(ox, oy, oz);
  let hx = Lx - ox / dist;
  let hy = Ly - oy / dist;
  let hz = Lz - oz / dist;
  const hl = Math.hypot(hx, hy, hz);
  hx /= hl;
  hy /= hl;
  hz /= hl;
  const facing = Math.abs(nnx * Lx + nny * Ly + nnz * Lz);
  const mirror = Math.abs(nnx * hx + nny * hy + nnz * hz);
  aLight[i4] = albedo;
  aLight[i4 + 1] = albedo * (0.35 + 0.65 * facing);
  aLight[i4 + 2] = mirror > 0.7 ? shine * Math.pow(mirror, sharp) : 0;
  aLight[i4 + 3] = area;

  aPos[i4] = px;
  aPos[i4 + 1] = py;
  aPos[i4 + 2] = pz;
  aPos[i4 + 3] = d / kPx;
}
