// Compute kernel shader registry, pipeline compilation, and bind group wiring for FluidSim.

import type { GlobeConfig, LightConfig, SimConfig } from '../../config';
import commonWGSL from '../shaders/common.wgsl?raw';
import sandSampleWGSL from '../shaders/sand_sample.wgsl?raw';
import sandFluxWGSL from '../shaders/sand_flux.wgsl?raw';
import sandApplyWGSL from '../shaders/sand_apply.wgsl?raw';
import sandExtendWGSL from '../shaders/sand_extend.wgsl?raw';
import sandSurfaceWGSL from '../shaders/sand_surface.wgsl?raw';
import shiftWGSL from '../shaders/shift.wgsl?raw';
import probeWGSL from '../shaders/probe.wgsl?raw';
import centroidWGSL from '../shaders/centroid.wgsl?raw';
import lightResolveWGSL from '../shaders/light_resolve.wgsl?raw';
import motesWGSL from '../shaders/motes.wgsl?raw';
import motesGridWGSL from '../shaders/motes_grid.wgsl?raw';
import { koiWGSL } from '../../fish/koiWGSL';
import koiBakeWGSL from '../shaders/koi_bake.wgsl?raw';
import clownBakeWGSL from '../shaders/clown_bake.wgsl?raw';
import { clownWGSL } from '../../fish/clownWGSL';
import sandRotateWGSL from '../shaders/sand_rotate.wgsl?raw';
import sandScaleWGSL from '../shaders/sand_scale.wgsl?raw';
import rockBedWGSL from '../shaders/rock_bed.wgsl?raw';
import solidFacesWGSL from '../shaders/init.wgsl?raw';
import initCellsWGSL from '../shaders/init_cells.wgsl?raw';
import seedWGSL from '../shaders/seed.wgsl?raw';
import p2gWGSL from '../shaders/p2g.wgsl?raw';
import gridUpdateWGSL from '../shaders/grid_update.wgsl?raw';
import cellClassifyWGSL from '../shaders/cell_classify.wgsl?raw';
import cellPrepWGSL from '../shaders/cell_prep.wgsl?raw';
import pressureWGSL from '../shaders/pressure.wgsl?raw';
import projectWGSL from '../shaders/project.wgsl?raw';
import extrapolateWGSL from '../shaders/extrapolate.wgsl?raw';
import constrainWGSL from '../shaders/constrain.wgsl?raw';
import g2pWGSL from '../shaders/g2p.wgsl?raw';
import splatWGSL from '../shaders/splat.wgsl?raw';
import sortWGSL from '../shaders/sort.wgsl?raw';
import causticsWGSL from '../shaders/caustics.wgsl?raw';
import causticResolveWGSL from '../shaders/caustic_resolve.wgsl?raw';
import { FOAM_QUEUE } from '../Foam';
import type { KelpForest } from '../../kelp/KelpForest';
import { rockWGSL } from '../../reef/rock';
import type { Reef } from '../../reef/Reef';
import type { RtScene } from '../../rt/RtScene';
import { blurWGSL } from './blur';
import { kelpKernels, reefKernels, rtKernels, type KernelDef } from './creatureKernels';
import { SORT_BLOCK } from './params';
import { seedSubdivisions } from './seed';

export type Resource = GPUBuffer | GPUTextureView | GPUSampler;

export interface Kernel {
  pipeline: GPUComputePipeline;
  bindGroups: GPUBindGroup[];
}

/** One of the two sets of particle buffers (the sort copies the particles from one to the
 *  other). */
export interface Particles {
  pos: GPUBuffer;
  vel: GPUBuffer;
  affine: GPUBuffer;
}

export interface KernelBuildContext {
  device: GPUDevice;
  cfg: SimConfig;
  light: LightConfig;
  glass: GlobeConfig | null;
  paramsBuffer: GPUBuffer;
  buffers: Record<string, GPUBuffer>;
  densityTexture: GPUTexture;
  densitySampler: GPUSampler;
  sandTexture: GPUTexture;
  sandSampler: GPUSampler;
  lightTexture: GPUTexture;
  causticTexture: GPUTexture;
  moteTexture: GPUTexture;
  koiPose: GPUTexture;
  koiField: GPUTexture;
  clownPose: GPUTexture | null;
  clownField: GPUTexture;
  whitewater: { queue: GPUBuffer; ctrl: GPUBuffer; map: GPUTexture };
  kelp: KelpForest | null;
  reef: Reef | null;
  rt: RtScene | null;
  kelpShadeView: () => GPUTextureView;
}

/** The particle buffers of set k (0 or 1). */
export function particleBuffers(b: Record<string, GPUBuffer>, k: number): Particles {
  return k === 0 ? { pos: b.pos, vel: b.vel, affine: b.affine } : { pos: b.pos2, vel: b.vel2, affine: b.affine2 };
}

async function createKernel(
  ctx: KernelBuildContext,
  name: string,
  body: string,
  entryPoint: string,
  bindingSets: Resource[][],
  constants?: Record<string, number> | undefined,
  bindings?: number[],
): Promise<Kernel> {
  const prelude = body.includes('sandTex:') ? `${commonWGSL}\n${sandSampleWGSL}` : commonWGSL;
  const module = ctx.device.createShaderModule({ label: name, code: `${prelude}\n${body}` });
  const info = await module.getCompilationInfo();
  const errors = info.messages.filter((m) => m.type === 'error');
  if (errors.length > 0) {
    const detail = errors.map((m) => `  line ${m.lineNum}:${m.linePos} ${m.message}`).join('\n');
    throw new Error(`WGSL error in kernel "${name}":\n${detail}`);
  }
  const pipeline = await ctx.device.createComputePipelineAsync({
    label: name,
    layout: 'auto',
    compute: { module, entryPoint, ...(constants ? { constants } : {}) },
  });
  const layout = pipeline.getBindGroupLayout(0);
  const toRes = (r: Resource) => (r instanceof GPUBuffer ? { buffer: r } : (r as GPUTextureView | GPUSampler));
  const bindGroups = bindingSets.map((set, i) =>
    ctx.device.createBindGroup({
      label: `${name} #${i}`,
      layout,
      entries: bindings
        ? bindings.map((n) => ({ binding: n, resource: n === 0 ? { buffer: ctx.paramsBuffer } : toRes(set[n - 1]) }))
        : [{ binding: 0, resource: { buffer: ctx.paramsBuffer } }, ...set.map((r, j) => ({ binding: j + 1, resource: toRes(r) }))],
    }),
  );
  return { pipeline, bindGroups };
}

export async function createSimKernels(ctx: KernelBuildContext): Promise<Record<string, Kernel>> {
  const b = ctx.buffers;
  // A particle kernel's bindings for each set of particle buffers (run with this.cur); the
  // other set too, for the sort.
  const parts = (f: (q: Particles, other: Particles) => Resource[]): Resource[][] => [
    f(particleBuffers(b, 0), particleBuffers(b, 1)),
    f(particleBuffers(b, 1), particleBuffers(b, 0)),
  ];
  const AFFINE = ctx.cfg.affineStrength > 0 ? 1 : 0;
  // Omit the unused affine storage buffer when affineStrength is 0 so g2p fits within the
  // 10-storage-buffer-per-stage cap exposed by SwiftShader and some mobile/integrated GPUs.
  const g2pSource = AFFINE
    ? g2pWGSL
    : g2pWGSL
        .replace(/^@group\(0\) @binding\(3\) var<storage, read_write> affine: array<vec4f>;\r?\n/m, '')
        .replace(/\r?\n  if \(AFFINE\) \{\r?\n[\s\S]*?\r?\n  \}/, '')
        .replace(/@binding\((\d+)\)/g, (_m, n: string) => {
          const idx = Number(n);
          return `@binding(${idx > 3 ? idx - 1 : idx})`;
        });
  const seedSub = seedSubdivisions(ctx.cfg.particlesPerCell);
  const sort = parts((q, o) => [q.pos, q.vel, q.affine, o.pos, o.vel, o.affine, b.sortSlot, b.blockCount, b.blockStart]);
  const ww = ctx.whitewater;
  const densityView = ctx.densityTexture.createView();
  const sandView = ctx.sandTexture.createView();
  const sand = [sandView, ctx.sandSampler];
  // (g2p binds the white water's queue in every globe: only its SHED variant writes it.)
  const g2pSets = parts((q) => [
    q.pos, q.vel, ...(AFFINE ? [q.affine] : []), b.velTmp, b.velOld, b.stats, ...sand, ww.queue, ww.ctrl, b.field, b.sortSlot, b.blockCount,
  ]);
  const g2pConst = (extra?: Record<string, number>): Record<string, number> => ({
    ...(AFFINE ? { AFFINE } : {}),
    SORT_BLOCK,
    ...extra,
  });
  const defs: KernelDef[] = [
    ['rockBed', `${rockWGSL()}\n${rockBedWGSL}`, 'rockBed', [[b.rockTop, b.sandRest]]],
    ['sandRotate', sandRotateWGSL, 'sandRotate', [[b.sandT, b.sandT2, b.sandSum, b.rockTop, b.rockPrev]]],
    ['sandScale', sandScaleWGSL, 'sandScale', [[b.sandT2, b.sandT, b.sandSum]]],
    ['sandFlux', sandFluxWGSL, 'sandFlux', [[b.sandT, b.sandOut, b.rockTop, b.sandRest]]],
    ['sandApply', sandApplyWGSL, 'sandApply', [[b.sandT, b.sandOut]]],
    ['sandSurface', sandSurfaceWGSL, 'sandSurface', [[b.sandT, b.sandS, b.rockTop]]],
    ['sandExtend', sandExtendWGSL, 'sandExtend', [[b.sandS, sandView, b.rockTop, b.sandT]]],
    ['solidFaces', solidFacesWGSL, 'solidFaces', [[b.faceW, ...sand]]],
    ['initCells', initCellsWGSL, 'initCells', [[b.faceW, b.cellFaceW, ...sand]]],
    ['seedWater', seedWGSL, 'seedWater', [[b.pos, b.seedColumns]], { SUB: seedSub, JITTER: ctx.cfg.seedJitter }],
    ['p2g', p2gWGSL, 'p2g', parts((q) => [q.pos, q.vel, q.affine, b.accum, b.cellCount]), { AFFINE }],
    ['p2gBlock', p2gWGSL, 'p2gBlock', parts((q) => [q.pos, q.vel, q.affine, b.accum, b.cellCount, b.blockStart]), { AFFINE }],
    ['gridUpdate', gridUpdateWGSL, 'gridUpdate', [[b.accum, b.velNew, b.velOld]]],
    [
      'cellClassify',
      cellClassifyWGSL,
      'cellClassify',
      [[b.field, b.cellFaceW, b.cellType, b.cellRho, b.cellCount]],
    ],
    ['cellPrep', cellPrepWGSL, 'cellPrep', [[b.cellType, b.cellRho, b.cellFaceW, b.velNew, b.psi, b.rhs, b.pressureTiles]]],
    ['pressureRed', pressureWGSL, 'pressure', [[b.cellFaceW, b.rhs, b.psi, b.pressureTiles]], { COLOR: 0 }],
    ['pressureBlack', pressureWGSL, 'pressure', [[b.cellFaceW, b.rhs, b.psi, b.pressureTiles]], { COLOR: 1 }],
    ['project', projectWGSL, 'project', [[b.faceW, b.cellType, b.psi, b.cellRho, b.velNew, b.valid]]],
    [
      'extrapolate',
      extrapolateWGSL,
      'extrapolate',
      [[b.valid, b.velNew]],
    ],
    ['constrain', constrainWGSL, 'constrain', [[b.faceW, b.velNew, b.velTmp]]],
    ['g2p', g2pSource, 'g2p', g2pSets, g2pConst()],
    ['g2pShed', g2pSource, 'g2p', g2pSets, g2pConst({ SHED: 1, FOAM_QUEUE })],
    ['g2pKeys', g2pSource, 'g2p', g2pSets, g2pConst({ KEYS: 1 })],
    ['g2pShedKeys', g2pSource, 'g2p', g2pSets, g2pConst({ SHED: 1, FOAM_QUEUE, KEYS: 1 })],
    ['sortScanBlocks', sortWGSL, 'sortScanBlocks', sort, { SORT_BLOCK, AFFINE }],
    ['sortScanGroups', sortWGSL, 'sortScanGroups', sort, { SORT_BLOCK, AFFINE }],
    ['sortScanAdd', sortWGSL, 'sortScanAdd', sort, { SORT_BLOCK, AFFINE }],
    ['sortScatter', sortWGSL, 'sortScatter', sort, { SORT_BLOCK, AFFINE }],
    ['splat', splatWGSL, 'splat', parts((q) => [q.pos, b.dens, ...sand])],
    ['splatBlock', splatWGSL, 'splatBlock', parts((q) => [q.pos, b.dens, ...sand, b.blockStart])],
    ['shift', shiftWGSL, 'shift', parts((q) => [q.pos, densityView, ctx.densitySampler, ...sand])],
    ['probe', probeWGSL, 'probe', [[b.probePos, b.probeOut, b.velTmp, b.field, ...sand]]],
    ['centroid', centroidWGSL, 'centroid', parts((q) => [q.pos, b.centroidAcc])],
    [
      'caustics',
      `${koiWGSL()}\n${causticsWGSL.replace(/const WATER_EXT: vec3f = [^;]*;/, `const WATER_EXT: vec3f = vec3f(${ctx.light.waterAbsorption.join(', ')});`)}`,
      'caustics',
      [[densityView, ctx.densitySampler, ...sand, b.causticAcc, b.lightAcc, ctx.koiPose.createView(), ctx.koiField.createView(), ctx.kelpShadeView(), ww.map.createView(), ctx.sandSampler]],
    ],
    ['koiBake', `${koiWGSL()}\n${koiBakeWGSL}`, 'koiBake', [[ctx.koiPose.createView(), ctx.koiField.createView()]]],
    ...(ctx.clownPose
      ? [['clownBake', `${koiWGSL()}\n${clownWGSL()}\n${clownBakeWGSL}`, 'clownBake', [[ctx.clownPose.createView(), ctx.clownField.createView()]]] as KernelDef]
      : []),
    ['lightResolve', lightResolveWGSL, 'lightResolve', [[b.lightAcc, b.lightPrev, ctx.lightTexture.createView()]]],
    ['motesUpdate', `${koiWGSL()}\n${motesWGSL}`, 'motesUpdate', [[b.motes, b.velTmp, b.field, ...sand, ctx.koiPose.createView()]]],
    ['motesGrid', motesGridWGSL, 'motesGrid', [[b.motes, b.moteCount, ctx.moteTexture.createView()]]],
    ['motesCount', motesGridWGSL, 'motesCount', [[b.motes, b.moteCount, ctx.moteTexture.createView()]]],
    [
      'causticResolve',
      causticResolveWGSL,
      'causticResolve',
      [[b.causticAcc, b.causticPrev, ctx.causticTexture.createView(), ...sand]],
    ],
    ...kelpKernels(ctx),
    ...reefKernels(ctx),
    ...rtKernels(ctx, sandView),
    ['blur', blurWGSL(null), 'blur', [[b.dens, b.field]]],
    ['blurTex', blurWGSL(ctx.densityTexture.format), 'blur', [[b.dens, b.field, densityView]]],
  ];
  const entries = await Promise.all(defs.map(async (def) => [def[0], await createKernel(ctx, ...def)] as const));
  return Object.fromEntries(entries);
}
