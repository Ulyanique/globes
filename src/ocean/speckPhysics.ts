// Pure CPU state initialization, simulation step, and scatter helpers for Ocean Specks.

import { Currents } from './Currents';
import { writeSpeckSplat } from './speckSplat';
export { projectGlobeDisc, writeSpeckSplat, type SpeckDisc } from './speckSplat';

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
