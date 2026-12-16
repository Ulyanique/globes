// Pure CPU state initialization, simulation step, and scatter helpers for Ocean Specks.

import { Currents } from './Currents';
import { splatFootprint } from './specksMath';

export const SPECK_Z_NEAR = -1.3;
export const SPECK_Z_FAR = -12;

const FOLLOW_SECONDS = 0.35;
const WANDER = 0.006;
const WANDER_SECONDS = 4;
const TUMBLE_SECONDS = 1.8;
const TUMBLE_STIR = 30;
const PIXEL_SIGMA = 0.5;
const DEFOCUS = 0.7;
const SHUTTER = 0.5;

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

export interface SpeckStepInput {
  count: number;
  h: number;
  clock: number;
  tileX: number;
  tileY: number;
  cx: number; cy: number; cz: number;
  rx: number; ry: number; rz: number;
  ux: number; uy: number; uz: number;
  fx: number; fy: number; fz: number;
  tanHalf: number;
  aspect: number;
  heightPx: number;
  kPx: number;
  refSpan: number;
  scale: number;
  focus: number;
  sun: readonly [number, number, number];
  currents: Currents;
  flow: { u: number; v: number };
  pos: Float32Array;
  vel: Float32Array;
  wander: Float32Array;
  rot: Float32Array;
  spin: Float32Array;
  stageX: Float32Array;
  stageY: Float32Array;
  depth: Float32Array;
  traits: SpeckTraits;
  gauss: () => number;
  aPos: Float32Array;
  aShape: Float32Array;
  aLight: Float32Array;
}

/** Advances all active specks by h, wraps them around the view box, and writes GPU splat attributes. */
export function stepSpecks(s: SpeckStepInput): void {
  const {
    count, h, clock: t, tileX, tileY,
    cx, cy, cz, rx, ry, rz, ux, uy, uz, fx, fy, fz,
    tanHalf, aspect, heightPx, kPx, refSpan, scale, focus,
    sun: [Lx, Ly, Lz], currents, flow,
    pos, vel, wander, rot, spin, stageX, stageY, depth, traits, gauss,
    aPos, aShape, aLight,
  } = s;
  const follow = 1 - Math.exp(-h / FOLLOW_SECONDS);
  const wanderKeep = Math.exp(-h / WANDER_SECONDS);
  const wanderKick = WANDER * Math.sqrt(1 - wanderKeep * wanderKeep);
  const spinKeep = Math.exp(-h / TUMBLE_SECONDS);
  const spinKick = Math.sqrt(1 - spinKeep * spinKeep);
  const swayX = 0.008 * Math.sin(0.05 * t);
  const swayZ = 0.004 * Math.cos(0.041 * t);
  const p1 = 0.07 * t;
  const p2 = 0.05 * t + 1.3;
  const p3 = 0.11 * t + 2.1;
  const p4 = 0.09 * t + 0.4;
  const sigma2 = PIXEL_SIGMA * PIXEL_SIGMA;
  const tile = SPECK_Z_NEAR - SPECK_Z_FAR;

  for (let i = 0; i < count; i++) {
    const i3 = 3 * i;
    const i4 = 4 * i;
    let px = pos[i3];
    let py = pos[i3 + 1];
    let pz = pos[i3 + 2];

    let wx = swayX + 0.025 * Math.sin(0.31 * px + p1) * Math.cos(0.42 * py + p2) + 0.009 * Math.cos(0.83 * px - p3) * Math.sin(0.67 * py + p4);
    let wy = -0.018 * Math.cos(0.31 * px + p1) * Math.sin(0.42 * py + p2) - 0.011 * Math.sin(0.83 * px - p3) * Math.cos(0.67 * py + p4);
    let wz = swayZ + 0.006 * Math.sin(0.37 * px + 0.29 * py + 0.05 * t);
    let stir = 0;
    if (stageX[i] >= 0) {
      currents.velocityAt(stageX[i], stageY[i], flow);
      wx += (flow.u * rx - flow.v * ux) * refSpan;
      wy += (flow.u * ry - flow.v * uy) * refSpan;
      wz += (flow.u * rz - flow.v * uz) * refSpan;
      stir = Math.hypot(flow.u, flow.v);
    }

    wander[i3] = wander[i3] * wanderKeep + wanderKick * gauss();
    wander[i3 + 1] = wander[i3 + 1] * wanderKeep + wanderKick * gauss();
    wander[i3 + 2] = wander[i3 + 2] * wanderKeep + wanderKick * gauss();
    vel[i3] += (wx + wander[i3] - vel[i3]) * follow;
    vel[i3 + 1] += (wy + wander[i3 + 1] - traits.sink[i] - vel[i3 + 1]) * follow;
    vel[i3 + 2] += (wz + wander[i3 + 2] - vel[i3 + 2]) * follow;
    px += vel[i3] * h;
    py += vel[i3 + 1] * h;
    pz += vel[i3 + 2] * h;

    const tumble = traits.tumble[i] * (1 + TUMBLE_STIR * stir) * spinKick;
    let sx = (spin[i3] = spin[i3] * spinKeep + tumble * gauss());
    let sy = (spin[i3 + 1] = spin[i3 + 1] * spinKeep + tumble * gauss());
    let sz = (spin[i3 + 2] = spin[i3 + 2] * spinKeep + tumble * gauss());
    sx *= 0.5 * h;
    sy *= 0.5 * h;
    sz *= 0.5 * h;
    let qx = rot[i4];
    let qy = rot[i4 + 1];
    let qz = rot[i4 + 2];
    let qw = rot[i4 + 3];
    const nx = qx + qw * sx + (sy * qz - sz * qy);
    const ny = qy + qw * sy + (sz * qx - sx * qz);
    const nz = qz + qw * sz + (sx * qy - sy * qx);
    const nw = qw - (sx * qx + sy * qy + sz * qz);
    const inv = 1 / Math.hypot(nx, ny, nz, nw);
    qx = rot[i4] = nx * inv;
    qy = rot[i4 + 1] = ny * inv;
    qz = rot[i4 + 2] = nz * inv;
    qw = rot[i4 + 3] = nw * inv;

    if (pz > SPECK_Z_NEAR) pz -= tile;
    else if (pz < SPECK_Z_FAR) pz += tile;
    const along = (pz - cz) / fz;
    const mx = cx + fx * along;
    const my = cy + fy * along;
    px -= tileX * Math.round((px - mx) / tileX);
    py -= tileY * Math.round((py - my) / tileY);
    pos[i3] = px;
    pos[i3 + 1] = py;
    pos[i3 + 2] = pz;

    const ox = px - cx;
    const oy = py - cy;
    const oz = pz - cz;
    const d = ox * fx + oy * fy + oz * fz;
    const xc = ox * rx + oy * ry + oz * rz;
    const yc = ox * ux + oy * uy + oz * uz;
    const halfW = d * tanHalf * aspect * 1.02;
    const halfH = d * tanHalf * 1.02;
    if (d < 0.5 || xc > halfW || xc < -halfW || yc > halfH || yc < -halfH) {
      stageX[i] = -1;
      aShape[i4 + 3] = 0;
      continue;
    }
    const nsx = (xc / (d * tanHalf * aspect) + 1) * 0.5 * aspect;
    const nsy = (1 - yc / (d * tanHalf)) * 0.5;
    let smearX = 0;
    let smearY = 0;
    if (stageX[i] >= 0) {
      smearX = (nsx - stageX[i]) * heightPx * SHUTTER;
      smearY = (stageY[i] - nsy) * heightPx * SHUTTER;
      if (smearX * smearX + smearY * smearY > 6400) smearX = smearY = 0;
    }
    stageX[i] = nsx;
    stageY[i] = nsy;
    depth[i] = d;

    writeSpeckSplat(
      i, px, py, pz, ox, oy, oz, d, xc, yc,
      qx, qy, qz, qw, smearX, smearY,
      rx, ry, rz, ux, uy, uz, fx, fy, fz,
      Lx, Ly, Lz, kPx, traits.radius[i], traits.width[i],
      traits.albedo[i], traits.shine[i], traits.sharp[i],
      DEFOCUS, scale, focus, sigma2,
      aPos, aShape, aLight,
    );
  }
}
