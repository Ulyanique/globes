// Shared solver constants and uniform buffer packing for FluidSim.

import type { LightConfig, SimConfig } from '../../config';

export type Vec3 = readonly [number, number, number];
/** 3x3 rotation, column-major (three.js Matrix3.elements): the globe's frame in the sim frame. */
export type Rotation = ArrayLike<number>;

export const PARAMS_SIZE = 416;
/** Points the water is sampled at for the creatures every frame (see probe.wgsl): the koi's
 *  first (KOI_PROBES), then the clownfish's and the anemone's (setProbes). */
export const PROBES = 64;
/** Density level of the water surface, shared by the solver and the renderer. */
export const SURFACE_ISO = 0.5;
/** The fastest the water may go, world units/s: about twice the fastest jets a hard shake
 *  throws, so it holds back only a numerical blow-up. (Not a reach per substep: that slowed the
 *  water down whenever the substeps ran short.) */
export const MAX_SPEED = 80;
/** The particles are sorted into blocks of this many cells a side (sort.wgsl; p2g.wgsl's
 *  workgroup arrays are sized for it). */
export const SORT_BLOCK = 4;
/** Floats a particle's position takes, and its velocity: three each, packed (a fourth would
 *  carry nothing, and every pass over the particles, bound by the memory's bandwidth, would read
 *  and write a third more). */
export const PARTICLE_FLOATS = 3;

export interface SimParamValues {
  cfg: SimConfig;
  light: LightConfig;
  n: number;
  s: number;
  faceCount: number;
  particleCount: number;
  origin: Vec3;
  h: number;
  radius: number;
  outerRadius: number;
  renderN: number;
  renderVoxel: number;
  sandN: number;
  causticN: number;
  lightN: number;
  moteN: number;
  frameIndex: number;
  time: number;
  restLevel: number;
  currents: readonly [number, number, number, number] | null;
  creaturesActive: boolean;
  rock: boolean;
  clarity: number;
  waterColour: readonly [number, number, number];
  globeRotation: ArrayLike<number>;
  foaming: boolean;
  foamRate: number;
  bubbleRate: number;
  foamM: number;
  splashing: boolean;
  splashBubbleRate: number;
  splashSprayRate: number;
}

export function writeSimParams(
  f: Float32Array,
  u: Uint32Array,
  p: SimParamValues,
  dt: number,
  accel: Vec3,
  omega: Vec3,
  rotation: Rotation,
  warmScale: number,
  extraDamping = 0,
  frameDt = dt,
  /** The frame's time left after this substep (s). */
  left = 0,
): void {
  const c = p.cfg;
  const o = p.origin;
  u[0] = p.n;
  u[1] = p.s;
  u[2] = p.faceCount;
  u[3] = p.particleCount;
  f[4] = o[0];
  f[5] = o[1];
  f[6] = o[2];
  f[7] = p.h;
  f[8] = accel[0];
  f[9] = accel[1];
  f[10] = accel[2];
  f[11] = 1 / p.h;
  f[12] = omega[0];
  f[13] = omega[1];
  f[14] = omega[2];
  f[15] = dt;
  f[16] = p.radius;
  f[17] = 0.25 * p.h;
  f[18] = c.flipRatio;
  f[19] = c.sor;
  f[20] = c.particlesPerCell;
  f[21] = c.driftCorrection;
  f[22] = warmScale;
  f[23] = MAX_SPEED;
  f[24] = 0;
  u[25] = p.renderN;
  f[26] = p.renderVoxel;
  f[27] = c.renderScale ** 3 / c.particlesPerCell;
  f[28] = c.affineStrength;
  f[29] = c.ghostBand * p.renderVoxel;
  f[30] = SURFACE_ISO;
  f[31] = Math.exp(-(c.damping + extraDamping) * dt);
  f[32] = c.minOpenFace;
  // Rotation from this frame back to the previous one (carries the sand round with the glass).
  const m = rotation;
  f.set([m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0], 36);
  f[48] = c.sandMaxThickness;
  f[49] = Math.sin((c.sandReposeDeg * Math.PI) / 180);
  f[50] = c.sandFlowSpeed;
  f[51] = c.sandActiveLayer;
  f[52] = p.sandN;
  f[53] = 1 / p.sandN;
  f[54] = frameDt / c.sandSubsteps;
  f[55] = c.sandCreepSpeed;
  f[64] = frameDt;
  f[65] = p.moteN;
  f[66] = p.time;
  // The scene: the water's own motion on or not, the kelp, the water level at rest and the bed's.
  const cur = p.currents;
  f[68] = cur ? 1 : 0;
  f[69] = p.creaturesActive ? 1 : 0;
  f[70] = p.restLevel;
  f[71] = c.sandLevel;
  f.set(cur ?? [0, 0, 0, 0], 72);
  // The bed: the reef rock in it or not (and the sand's resting shape round it); the globe's
  // orientation (the rock turns with it).
  f[76] = p.rock ? 1 : 0;
  f[77] = p.clarity;
  f[78] = p.rock ? 1 : 0;
  const g = p.globeRotation;
  f.set([g[0], g[1], g[2], 0, g[3], g[4], g[5], 0, g[6], g[7], g[8], 0], 80);
  // The water's colour and clarity; the sea foam globe's white water.
  const wc = p.waterColour;
  f.set([wc[0] * p.clarity, wc[1] * p.clarity, wc[2] * p.clarity, 0], 92);
  f.set([p.foaming ? p.foamRate : 0, p.foaming ? p.bubbleRate : 0, p.foamM, c.gravity], 96);
  f.set([p.splashing ? p.splashBubbleRate : 0, p.splashing ? p.splashSprayRate : 0, 0, 0], 100);
  f[67] = left;
  f[24] = p.frameIndex;
  f[35] = p.lightN;
  f[34] = 2 * c.particleShift * p.renderVoxel * p.renderVoxel;
  f[33] = p.outerRadius;
  const sun = p.light.sunDirection;
  const sl = Math.hypot(sun[0], sun[1], sun[2]);
  f.set([sun[0] / sl, sun[1] / sl, sun[2] / sl, p.light.causticRays], 56);
  f.set([...p.light.sunIrradiance, p.causticN], 60);
}
