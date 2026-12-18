// Compute-pass encoders for density splat/blur, fish bakes, kelp/reef builds, RT regions, and photons.

import { CLOWN_FIELD, CLOWN_FISH } from '../../fish/clownWGSL';
import { KOI_FIELD } from '../../fish/koiWGSL';
import type { KelpForest } from '../../kelp/KelpForest';
import { KELP_GRID, KELP_SHADE_GRID } from '../../kelp/kelpShared';
import type { Reef } from '../../reef/Reef';
import { BODY_VERTS } from '../../reef/anemone';
import { FISH_POINTS, MAX_FISH, REEF_GRID } from '../../reef/reefShared';
import type { RtScene } from '../../rt/RtScene';
import { BLUR_RUN } from './blur';
import { particleGroups, type Dispatch } from './dispatch';
import { SORT_BLOCK } from './params';
import type { GpuProfiler } from './profiler';

export interface PassRunner {
  buffers: Record<string, GPUBuffer>;
  profiler: GpuProfiler;
  cur: number;
  sorted: boolean;
  n: number;
  renderN: number;
  renderScale: number;
  particleCount: number;
  causticRays: number;
  causticN: number;
  lightN: number;
  run(pass: GPUComputePassEncoder, name: string, groups: Dispatch, set?: number): void;
}

/** Density splat + separable blur (and optionally writes the 3D render texture). */
export function encodeDensityPass(ctx: PassRunner, enc: GPUCommandEncoder, texture = true): void {
  enc.clearBuffer(ctx.buffers.dens);
  let pass = ctx.profiler.beginPass(enc, 'density field');
  // (By blocks once the particles are sorted: splat.wgsl's arrays are sized for renderScale 2.)
  if (ctx.sorted && ctx.renderScale === 2) {
    const nb = Math.ceil(ctx.n / SORT_BLOCK);
    ctx.run(pass, 'splatBlock', [nb, nb, nb], ctx.cur);
  } else {
    ctx.run(pass, 'splat', particleGroups(ctx.particleCount), ctx.cur);
  }
  if (ctx.profiler.fine) {
    pass.end();
    pass = ctx.profiler.beginPass(enc, 'density blur');
  }
  const m = ctx.renderN;
  ctx.run(pass, texture ? 'blurTex' : 'blur', [Math.ceil(m / 16), Math.ceil(m / 16), Math.ceil(m / BLUR_RUN)]);
  pass.end();
}

/** Bakes the koi's signed-distance field from its pose texture. */
export function encodeKoiBakePass(ctx: PassRunner, enc: GPUCommandEncoder): void {
  const pass = ctx.profiler.beginPass(enc, 'koi bake');
  ctx.run(pass, 'koiBake', [KOI_FIELD[0] / 4, KOI_FIELD[1] / 4, KOI_FIELD[2] / 4]);
  pass.end();
}

/** Bakes the clownfish pair's signed-distance fields from their pose texture. */
export function encodeClownBakePass(ctx: PassRunner, enc: GPUCommandEncoder): void {
  const pass = ctx.profiler.beginPass(enc, 'clownfish bake');
  ctx.run(pass, 'clownBake', [CLOWN_FIELD[0] / 4, CLOWN_FIELD[1] / 4, (CLOWN_FIELD[2] * CLOWN_FISH) / 4]);
  pass.end();
}

/** Builds kelp primitive grid and shadow field for rendering and photon tracing. */
export function encodeKelpBuildPass(ctx: PassRunner, enc: GPUCommandEncoder, kelp: KelpForest): void {
  const kb = kelp.buffers;
  enc.clearBuffer(kb.cellCount);
  enc.clearBuffer(kb.refTotal);
  enc.clearBuffer(kb.shadeAcc);
  const pass = ctx.profiler.beginPass(enc, 'kelp build');
  const pg: Dispatch = [Math.ceil(kelp.data.primCount / 64), 1, 1];
  ctx.run(pass, 'kelpPrims', pg);
  const cg = KELP_GRID / 4;
  ctx.run(pass, 'kelpAlloc', [cg, cg, cg]);
  ctx.run(pass, 'kelpFill', pg);
  const sg = KELP_SHADE_GRID / 4;
  ctx.run(pass, 'kelpShade', [sg, sg, sg]);
  pass.end();
}

/** Builds anemone primitive grid and reef/clownfish shadow field. */
export function encodeReefBuildPass(ctx: PassRunner, enc: GPUCommandEncoder, reef: Reef): void {
  const rb = reef.buffers;
  enc.clearBuffer(rb.cellCount);
  enc.clearBuffer(rb.refTotal);
  enc.clearBuffer(rb.shadeAcc);
  const pass = ctx.profiler.beginPass(enc, 'reef build');
  ctx.run(pass, 'reefVerts', [Math.ceil((BODY_VERTS + MAX_FISH * (FISH_POINTS - 1)) / 64), 1, 1]);
  const pg: Dispatch = [Math.ceil(reef.data.primCount / 64), 1, 1];
  ctx.run(pass, 'reefPrims', pg);
  const cg = REEF_GRID / 4;
  ctx.run(pass, 'reefAlloc', [cg, cg, cg]);
  ctx.run(pass, 'reefFill', pg);
  const sg = reef.shadeTexture.width / 4;
  ctx.run(pass, 'reefShade', [sg, sg, sg]);
  pass.end();
}

/** Updates hardware ray-tracing region faces and acceleration structures. */
export function encodeRtPass(ctx: PassRunner, enc: GPUCommandEncoder, rt: RtScene, edges: boolean): void {
  rt.writeParams(edges);
  const pass = ctx.profiler.beginPass(enc, 'rt regions');
  const nb = ctx.renderN / rt.brick;
  ctx.run(pass, 'rtColumns', [Math.ceil(nb / 8), Math.ceil(nb / 8), 1]);
  const g = Math.ceil(nb / 4);
  ctx.run(pass, 'rtFlags', [g, g, g]);
  ctx.run(pass, 'rtFaces', [g, g, g]);
  ctx.run(pass, 'rtFacesTail', [Math.ceil(rt.regions.capacity / 64), 1, 1]);
  ctx.run(pass, 'rtFacesEnd', [1, 1, 1]);
  pass.end();
  rt.encodeBuilds(enc);
}

/** Traces sun photons onto the sand and resolves caustics and volumetric light. */
export function encodeCausticsPass(ctx: PassRunner, enc: GPUCommandEncoder): void {
  enc.clearBuffer(ctx.buffers.causticAcc);
  enc.clearBuffer(ctx.buffers.lightAcc);
  const pass = ctx.profiler.beginPass(enc, 'photons');
  const rays = Math.ceil(ctx.causticRays / 16);
  ctx.run(pass, 'caustics', [rays, rays, 1]);
  const cg = Math.ceil(ctx.causticN / 16);
  ctx.run(pass, 'causticResolve', [cg, cg, 1]);
  const lg = Math.ceil(ctx.lightN / 4);
  ctx.run(pass, 'lightResolve', [lg, lg, lg]);
  pass.end();
}
