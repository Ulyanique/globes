// Kelp, reef anemone, and hardware ray-tracing region kernel definitions for FluidSim.

import { kelpSharedWGSL } from '../../kelp/kelpShared';
import { reefSharedWGSL } from '../../reef/reefShared';
import { meniscusConstsWGSL } from '../../render/meniscus';
import kelpBuildWGSL from '../shaders/kelp_build.wgsl?raw';
import kelpSimWGSL from '../shaders/kelp_sim.wgsl?raw';
import reefBuildWGSL from '../shaders/reef_build.wgsl?raw';
import reefSimWGSL from '../shaders/reef_sim.wgsl?raw';
import rtRegionsWGSL from '../shaders/rt_regions.wgsl?raw';
import type { KernelBuildContext, Resource } from './kernels';

export type KernelDef = [string, string, string, Resource[][], Record<string, number>?];

/** The kelp's kernels (none without a forest). */
export function kelpKernels(ctx: KernelBuildContext): KernelDef[] {
  const k = ctx.kelp;
  if (!k) return [];
  const b = ctx.buffers;
  const kb = k.buffers;
  const sim: Resource[] = [kb.pos, kb.vel, kb.side, kb.pred, kb.info, kb.link, kb.chain, kb.aux, kb.aux2, k.paramsBuffer, b.velTmp, b.field, ctx.sandTexture.createView(), ctx.sandSampler];
  const build: Resource[] = [
    kb.pos, kb.side, kb.info, kb.link, kb.aux, kb.aux2, kb.prim, kb.box, kb.cellCount, kb.cellFill, kb.cellRange, kb.refTotal, kb.shadeAcc, k.paramsBuffer,
    k.primTexture.createView(), k.cellTexture.createView(), k.refTexture.createView(), k.shadeTexture.createView(),
  ];
  const simWGSL = `${kelpSharedWGSL()}\n${kelpSimWGSL}`;
  const buildWGSL = `${kelpSharedWGSL()}\n${kelpBuildWGSL}`;
  return [
    ['kelpPredict', simWGSL, 'kelpPredict', [sim]],
    ['kelpStipes', simWGSL, 'kelpStipes', [sim]],
    ['kelpBlades', simWGSL, 'kelpBlades', [sim]],
    ['kelpPrims', buildWGSL, 'kelpPrims', [build]],
    ['kelpAlloc', buildWGSL, 'kelpAlloc', [build]],
    ['kelpFill', buildWGSL, 'kelpFill', [build]],
    ['kelpShade', buildWGSL, 'kelpShade', [build]],
  ];
}

/** The reef's kernels (none without an anemone). */
export function reefKernels(ctx: KernelBuildContext): KernelDef[] {
  const r = ctx.reef;
  if (!r) return [];
  const b = ctx.buffers;
  const rb = r.buffers;
  const sim: Resource[] = [rb.pos, rb.vel, rb.pred, rb.info, rb.rest, rb.tent, r.paramsBuffer, b.velTmp, b.field, rb.fish, ctx.sandTexture.createView(), ctx.sandSampler, rb.flow];
  const build: Resource[] = [
    rb.pos, rb.info, rb.look, rb.prim, rb.vert, rb.box, rb.cellCount, rb.cellFill, rb.cellRange, rb.refTotal, rb.shadeAcc, r.paramsBuffer, rb.fish,
    r.primTexture.createView(), r.cellTexture.createView(), r.refTexture.createView(), r.shadeTexture.createView(), rb.coral, rb.coralInfo,
  ];
  const simWGSL = `${reefSharedWGSL()}\n${reefSimWGSL}`;
  const buildWGSL = `${reefSharedWGSL()}\n${reefBuildWGSL}`;
  return [
    ['reefPredict', simWGSL, 'reefPredict', [sim]],
    ['reefTentacles', simWGSL, 'reefTentacles', [sim]],
    ['reefVerts', buildWGSL, 'reefVerts', [build]],
    ['reefPrims', buildWGSL, 'reefPrims', [build]],
    ['reefAlloc', buildWGSL, 'reefAlloc', [build]],
    ['reefFill', buildWGSL, 'reefFill', [build]],
    ['reefShade', buildWGSL, 'reefShade', [build]],
  ];
}

/** What the ray tracing hardware is given (none without it). */
export function rtKernels(ctx: KernelBuildContext, sandView: GPUTextureView): KernelDef[] {
  const rt = ctx.rt;
  if (!rt) return [];
  const code = `${meniscusConstsWGSL(ctx.glass!)}\n${rtRegionsWGSL}`;
  const set = [[rt.params, sandView, ctx.buffers.field, rt.columns, rt.flags, rt.regions.verts, rt.regions.counts]];
  const constants = { BRICK: rt.brick, CAPACITY: rt.regions.capacity };
  return ['rtColumns', 'rtFlags', 'rtFaces', 'rtFacesTail', 'rtFacesEnd'].map((entry) => [entry, code, entry, set, constants]);
}
