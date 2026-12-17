// Flake screen-space covariance splat packing and globe-disc projection for Ocean Specks.

import { splatFootprint } from './specksMath';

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

export interface SpeckDisc {
  x: number;
  y: number;
  r: number;
  u: number;
  v: number;
}

/** Projects the globe sphere onto the currents' stage plane (returns null if behind camera). */
export function projectGlobeDisc(
  gx: number, gy: number, gz: number,
  gvx: number, gvy: number, gvz: number,
  radius: number,
  cx: number, cy: number, cz: number,
  rx: number, ry: number, rz: number,
  ux: number, uy: number, uz: number,
  fx: number, fy: number, fz: number,
  tanHalf: number, aspect: number, refSpan: number,
): { gd: number; disc: SpeckDisc | null } {
  const gd = (gx - cx) * fx + (gy - cy) * fy + (gz - cz) * fz;
  if (gd <= 0.5) return { gd, disc: null };
  const px = (gx - cx) * rx + (gy - cy) * ry + (gz - cz) * rz;
  const py = (gx - cx) * ux + (gy - cy) * uy + (gz - cz) * uz;
  return {
    gd,
    disc: {
      x: (px / (gd * tanHalf * aspect) + 1) * 0.5 * aspect,
      y: (1 - py / (gd * tanHalf)) * 0.5,
      r: radius / (2 * gd * tanHalf),
      u: (gvx * rx + gvy * ry + gvz * rz) / refSpan,
      v: -(gvx * ux + gvy * uy + gvz * uz) / refSpan,
    },
  };
}

export interface PuffBasis {
  rx: number;
  ry: number;
  rz: number;
  ux: number;
  uy: number;
  uz: number;
  fx: number;
  fy: number;
  fz: number;
  tanHalf: number;
}

/** Pushes water outward around (x, y) on the stage and sets nearby specks tumbling. */
export function applySpeckPuff(
  count: number,
  x: number,
  y: number,
  radius: number,
  speed: number,
  spinAmp: number,
  vel: Float32Array,
  spin: Float32Array,
  stageX: Float32Array,
  stageY: Float32Array,
  depth: Float32Array,
  e: PuffBasis,
  gauss: () => number,
): void {
  for (let i = 0; i < count; i++) {
    if (stageX[i] < 0) continue;
    const dx = stageX[i] - x;
    const dy = stageY[i] - y;
    const r = Math.hypot(dx, dy);
    if (r >= radius) continue;
    const f = (1 - r / radius) ** 2;
    const span = 2 * depth[i] * e.tanHalf;
    const s = (f * speed * span) / Math.max(r, 1e-3);
    const i3 = 3 * i;
    vel[i3] += s * (dx * e.rx - dy * e.ux) + 0.4 * f * speed * span * e.fx;
    vel[i3 + 1] += s * (dx * e.ry - dy * e.uy) + 0.4 * f * speed * span * e.fy;
    vel[i3 + 2] += s * (dx * e.rz - dy * e.uz) + 0.4 * f * speed * span * e.fz;
    spin[i3] += f * spinAmp * gauss();
    spin[i3 + 1] += f * spinAmp * gauss();
    spin[i3 + 2] += f * spinAmp * gauss();
  }
}

