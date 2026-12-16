// Compute-pass orchestration for one FLIP substep: sand/container, solver, and per-frame effects.

import type { KelpForest } from '../../kelp/KelpForest';
import type { Reef } from '../../reef/Reef';
import type { RtScene } from '../../rt/RtScene';
import type { Foam } from '../Foam';
import { FOAM_CTRL_QUEUE } from '../Foam';
import type { Splash } from '../Splash';
import { cellGroups, faceGroups, particleGroups, redBlackGroups, sandGroups } from './dispatch';
import { SORT_BLOCK } from './params';
import {
  encodeCausticsPass,
  encodeClownBakePass,
  encodeDensityPass,
  encodeKelpBuildPass,
  encodeKoiBakePass,
  encodeReefBuildPass,
  encodeRtPass,
  type PassRunner,
} from './passes';

/** The particles are sorted again once the fastest may have gone this many cells. */
const SORT_DRIFT = 1;

export interface SubstepContext extends PassRunner {
  s: number;
  sandN: number;
  moteN: number;
  moteCount: number;
  h: number;
}

/** Once per frame: rotate/creep the sand bed and rebuild solid container faces and cells. */
export function encodeSandAndContainer(
  ctx: SubstepContext,
  enc: GPUCommandEncoder,
  turned: boolean,
  sandSubsteps: number,
): void {
  const b = ctx.buffers;
  const sg = sandGroups(ctx.sandN);
  enc.clearBuffer(b.sandSum);
  // (The rock, where the globe's turn has carried it; the sand on it goes round with it.)
  enc.copyBufferToBuffer(b.rockTop, 0, b.rockPrev, 0, b.rockTop.size);
  const geo = ctx.profiler.beginPass(enc, 'sand + container');
  ctx.run(geo, 'rockBed', sg);
  if (turned) {
    ctx.run(geo, 'sandRotate', sg);
    ctx.run(geo, 'sandScale', sg);
  }
  for (let k = 0; k < sandSubsteps; k++) {
    ctx.run(geo, 'sandFlux', sg);
    ctx.run(geo, 'sandApply', sg);
  }
  ctx.run(geo, 'sandSurface', sg);
  ctx.run(geo, 'sandExtend', sg);
  ctx.run(geo, 'solidFaces', faceGroups(ctx.s));
  ctx.run(geo, 'initCells', cellGroups(ctx.n));
  geo.end();
}

export interface FlipSubstepOptions {
  pressureIterations: number;
  speed: number;
  sdt: number;
  drift: number;
  shed: boolean;
  kelp: KelpForest | null;
  reef: Reef | null;
}

/** Encodes one FLIP solver substep (P2G, pressure, project, extrapolate, G2P, optional sort, flora). */
export function encodeFlipSubstep(
  ctx: SubstepContext,
  enc: GPUCommandEncoder,
  opts: FlipSubstepOptions,
): { cur: number; sorted: boolean; drift: number } {
  const b = ctx.buffers;
  const pg = particleGroups(ctx.particleCount);
  const fg = faceGroups(ctx.s);
  const cg = cellGroups(ctx.n);
  let cur = ctx.cur;
  let sorted = ctx.sorted;
  let drift = opts.drift;

  // (cellPrep flags the pressure solve's tiles that hold water.)
  enc.clearBuffer(b.pressureTiles);
  let pass = ctx.profiler.beginPass(enc, 'flip substep');
  const stage = (label: string): void => {
    if (!ctx.profiler.fine) return;
    pass.end();
    pass = ctx.profiler.beginPass(enc, label);
  };
  stage('p2g');
  if (sorted) {
    const nb = Math.ceil(ctx.n / SORT_BLOCK);
    ctx.run(pass, 'p2gBlock', [nb, nb, nb], cur);
  } else {
    ctx.run(pass, 'p2g', pg, cur);
  }
  stage('grid update');
  ctx.run(pass, 'gridUpdate', fg);
  stage('classify');
  ctx.run(pass, 'cellClassify', cg);
  stage('cell prep');
  ctx.run(pass, 'cellPrep', cg);
  stage('pressure');
  const rb = redBlackGroups(ctx.n);
  for (let it = 0; it < opts.pressureIterations; it++) {
    ctx.run(pass, 'pressureRed', rb);
    ctx.run(pass, 'pressureBlack', rb);
  }
  stage('project');
  ctx.run(pass, 'project', fg);
  stage('extrapolate');
  ctx.run(pass, 'extrapolate', fg);
  stage('constrain');
  ctx.run(pass, 'constrain', fg);

  drift += opts.speed * opts.sdt;
  const sortNow = !sorted || drift > SORT_DRIFT * ctx.h;
  stage('g2p');
  ctx.run(pass, (opts.shed ? 'g2pShed' : 'g2p') + (sortNow ? 'Keys' : ''), pg, cur);
  if (sortNow) {
    stage('sort scan');
    const sg = Math.ceil(Math.ceil(ctx.n / SORT_BLOCK) ** 3 / 256);
    ctx.run(pass, 'sortScanBlocks', [sg, 1, 1], cur);
    ctx.run(pass, 'sortScanGroups', [1, 1, 1], cur);
    ctx.run(pass, 'sortScanAdd', [sg, 1, 1], cur);
    stage('sort scatter');
    ctx.run(pass, 'sortScatter', pg, cur);
    cur = 1 - cur;
    sorted = true;
    drift = 0;
  }
  if (opts.kelp) {
    const d = opts.kelp.data;
    ctx.run(pass, 'kelpPredict', [Math.ceil(d.nodeCount / 64), 1, 1]);
    ctx.run(pass, 'kelpStipes', [Math.ceil(d.stipeCount / 32), 1, 1]);
    ctx.run(pass, 'kelpBlades', [Math.ceil(d.bladeCount / 64), 1, 1]);
  }
  if (opts.reef) {
    const d = opts.reef.data;
    ctx.run(pass, 'reefPredict', [Math.ceil(d.nodeCount / 64), 1, 1]);
    ctx.run(pass, 'reefTentacles', [Math.ceil(d.tentacleCount / 64), 1, 1]);
  }
  pass.end();
  return { cur, sorted, drift };
}

export interface FrameEffectsOptions {
  frameDt: number;
  time: number;
  frameIndex: number;
  particleShift: number;
  koiVisible: boolean;
  hasClownPose: boolean;
  foaming: boolean;
  splashing: boolean;
  devSkip: readonly string[];
  whitewater: Foam;
  splash: Splash;
  kelp: KelpForest | null;
  reef: Reef | null;
  rt: RtScene | null;
  encodeReadback: () => void;
}

/** Encodes the final-substep density texture, fish bakes, probes, motes, foam/splash, flora, RT, and photons. */
export function encodeFrameTail(
  ctx: SubstepContext,
  enc: GPUCommandEncoder,
  lastSubstep: boolean,
  opts: FrameEffectsOptions,
): void {
  encodeDensityPass(ctx, enc, lastSubstep);
  if (!lastSubstep) return;
  if (opts.koiVisible) encodeKoiBakePass(ctx, enc);
  if (opts.reef && opts.hasClownPose) encodeClownBakePass(ctx, enc);
  if (opts.devSkip.includes('frame')) return;

  const b = ctx.buffers;
  const pg = particleGroups(ctx.particleCount);
  enc.clearBuffer(b.centroidAcc);
  const sp = ctx.profiler.beginPass(enc, 'shift + probes');
  // (Every other frame, at twice the strength: it is a slow regulariser.)
  if (opts.particleShift > 0 && opts.frameIndex % 2 === 0) ctx.run(sp, 'shift', pg, ctx.cur);
  ctx.run(sp, 'probe', [1, 1, 1]);
  ctx.run(sp, 'centroid', pg, ctx.cur);
  sp.end();

  enc.clearBuffer(b.moteCount);
  const mp = ctx.profiler.beginPass(enc, 'motes');
  const mg = Math.ceil(ctx.moteCount / 64);
  ctx.run(mp, 'motesUpdate', [mg, 1, 1]);
  ctx.run(mp, 'motesGrid', [mg, 1, 1]);
  const cg4 = Math.ceil(ctx.moteN / 4);
  ctx.run(mp, 'motesCount', [cg4, cg4, cg4]);
  mp.end();

  const passFn = (e: GPUCommandEncoder, label: string) => ctx.profiler.beginPass(e, label);
  if (opts.foaming) opts.whitewater.encode(enc, opts.frameDt, opts.time, passFn);
  if (opts.splashing) opts.splash.encode(enc, opts.frameDt, opts.time, passFn);
  enc.clearBuffer(opts.whitewater.ctrl, FOAM_CTRL_QUEUE * 4, 4);
  if (opts.kelp) encodeKelpBuildPass(ctx, enc, opts.kelp);
  if (opts.reef) encodeReefBuildPass(ctx, enc, opts.reef);
  if (opts.rt && !opts.devSkip.includes('rt')) {
    if (opts.rt.tracing || opts.frameIndex % 8 === 0) encodeRtPass(ctx, enc, opts.rt, !!(opts.kelp || opts.reef));
    else opts.rt.current = false;
  }
  if (!opts.devSkip.includes('caustics')) encodeCausticsPass(ctx, enc);
  opts.encodeReadback();
  ctx.profiler.encode(enc);
}
