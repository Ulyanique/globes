// Runtime lifecycle helpers (init, restart, step, params, buffers, readback) for FluidSim.

import { hasRayTracing } from '../../rt/rt';
import { RtScene } from '../../rt/RtScene';
import { createSimBuffers } from './buffers';
import { encodeContainerBuild, encodeRestartBuffers } from './container';
import { readFluidDebugStats } from './debug';
import { computeBackRotation, computeSubsteps, redBlackGroups, type Dispatch } from './dispatch';
import { runFluidSubsteps } from './frame';
import { createSimKernels } from './kernels';
import { writeSimParams, type Rotation, type Vec3 } from './params';
import { encodeDensityPass } from './passes';
import { encodeFluidReadback, startFluidReadback } from './readback';
import { computeSeedPlan, fillHeight, type SeedDomain, type SeedPlan } from './seed';
import type { FluidSimState } from './simState';
import type { SubstepContext } from './substep';
import { createEmptyShadeTexture } from './textures';

export type { FluidSimState };

const IDENTITY: Rotation = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function runKernel(sim: FluidSimState, pass: GPUComputePassEncoder, name: string, groups: Dispatch, set = 0): void {
  const k = sim.kernels[name];
  pass.setPipeline(k.pipeline);
  pass.setBindGroup(0, k.bindGroups[set]);
  pass.dispatchWorkgroups(groups[0], groups[1], groups[2]);
}

function getSeedPlan(sim: FluidSimState, fill: number, rock: boolean): SeedPlan {
  const key = `${fill}|${rock}`;
  const known = sim.plans.get(key);
  if (known) return known;
  const domain: SeedDomain = {
    cfg: sim.cfg, n: sim.n, h: sim.h, radius: sim.radius,
    halfSize: sim.halfSize, sandN: sim.sandN, moteCount: sim.moteCount,
  };
  const plan = computeSeedPlan(domain, fill, rock);
  sim.plans.set(key, plan);
  return plan;
}

function encodeSeed(sim: FluidSimState, enc: GPUCommandEncoder, plan: SeedPlan): void {
  sim.device.queue.writeBuffer(sim.buffers.seedColumns, 0, plan.columns);
  const pass = enc.beginComputePass({ label: 'seed water' });
  runKernel(sim, pass, 'seedWater', [Math.ceil(plan.columns.length / 2 / 64), 1, 1]);
  pass.end();
}

export function buildSubstepContext(sim: FluidSimState): SubstepContext {
  return {
    buffers: sim.buffers, profiler: sim.profiler, cur: sim.cur, sorted: sim.sorted,
    n: sim.n, s: sim.s, renderN: sim.renderN, renderScale: sim.cfg.renderScale,
    sandN: sim.sandN, moteN: sim.moteN, moteCount: sim.moteCount, h: sim.h,
    particleCount: sim.particleCount, causticRays: sim.light.causticRays,
    causticN: sim.causticN, lightN: sim.lightN,
    run: (pass, name, groups, set) => runKernel(sim, pass, name, groups, set),
  };
}

export function writeFluidParams(
  sim: FluidSimState,
  dt: number, accel: Vec3, omega: Vec3, rotation: Rotation,
  warmScale: number, extraDamping = 0, frameDt = dt, left = 0,
): void {
  const ww = sim.whitewater;
  const sp = sim.splash;
  writeSimParams(
    sim.pf, sim.pu,
    {
      cfg: sim.cfg, light: sim.light, n: sim.n, s: sim.s, faceCount: sim.faceCount,
      particleCount: sim.particleCount, origin: [-sim.halfSize, -sim.halfSize, -sim.halfSize],
      h: sim.h, radius: sim.radius, outerRadius: sim.outerRadius, renderN: sim.renderN,
      renderVoxel: sim.renderVoxel, sandN: sim.sandN, causticN: sim.causticN, lightN: sim.lightN,
      moteN: sim.moteN, frameIndex: sim.frameIndex, time: sim.time, restLevel: sim.restLevel,
      currents: sim.currents, creaturesActive: !!(sim.kelp?.active || sim.reef?.active),
      rock: sim.rock, clarity: sim.clarity, waterColour: sim.waterColour,
      globeRotation: sim.globeRotation, foaming: sim.foaming, foamRate: ww.foamRate,
      bubbleRate: ww.bubbleRate, foamM: ww.m, splashing: sim.splashing,
      splashBubbleRate: sp.bubbleRate, splashSprayRate: sp.sprayRate,
    },
    dt, accel, omega, rotation, warmScale, extraDamping, frameDt, left,
  );
  sim.device.queue.writeBuffer(sim.paramsBuffer, 0, sim.paramsData);
}

export async function initFluidSim(
  sim: FluidSimState,
  maxFill: number,
  seeds: { fill: number; rock: boolean }[],
): Promise<void> {
  const plan = getSeedPlan(sim, sim.fill, sim.rock);
  sim.particleCount = plan.count;
  sim.capacity = Math.max(sim.particleCount, getSeedPlan(sim, Math.max(maxFill, sim.fill), false).count);
  for (const s of seeds) getSeedPlan(sim, s.fill, s.rock);
  const created = createSimBuffers(sim.device, {
    capacity: sim.capacity, n: sim.n, faceCount: sim.faceCount, cellCount: sim.cellCount,
    renderN: sim.renderN, sandN: sim.sandN, causticN: sim.causticN, lightN: sim.lightN,
    moteN: sim.moteN, moteCount: sim.moteCount, affineStrength: sim.cfg.affineStrength,
    particlesPerCell: sim.cfg.particlesPerCell, pressureTiles: redBlackGroups(sim.n).reduce((a, b) => a * b, 1),
  }, plan);
  sim.buffers = created.buffers;
  sim.staging = created.staging;
  if (hasRayTracing(sim.device) && sim.glass) sim.rt = new RtScene(sim.device, sim.renderN);

  sim.device.pushErrorScope('validation');
  sim.kernels = await createSimKernels({
    device: sim.device, cfg: sim.cfg, light: sim.light, glass: sim.glass, paramsBuffer: sim.paramsBuffer,
    buffers: sim.buffers, densityTexture: sim.densityTexture, densitySampler: sim.densitySampler,
    sandTexture: sim.sandTexture, sandSampler: sim.sandSampler, lightTexture: sim.lightTexture,
    causticTexture: sim.causticTexture, moteTexture: sim.moteTexture, koiPose: sim.koiPose!,
    koiField: sim.koiField, clownPose: sim.clownPose, clownField: sim.clownField,
    whitewater: sim.whitewater, kelp: sim.kelp, reef: sim.reef, rt: sim.rt,
    kelpShadeView: () => {
      if (sim.kelp) return sim.kelp.shadeTexture.createView();
      sim.emptyShadeTex ??= createEmptyShadeTexture(sim.device);
      return sim.emptyShadeTex.createView();
    },
  });
  await sim.whitewater.init(sim.paramsBuffer, sim.buffers.velTmp, sim.buffers.velOld, sim.buffers.field, sim.sandTexture.createView(), sim.sandSampler);
  if (sim.glass) sim.splash.capillaryLength = sim.glass.capillaryLength;
  await sim.splash.init(sim.paramsBuffer, sim.buffers.velTmp, sim.buffers.velOld, sim.buffers.field, sim.sandTexture.createView(), sim.sandSampler, sim.whitewater.queue, sim.whitewater.ctrl);

  writeFluidParams(sim, 1 / 120, [0, -sim.cfg.gravity, 0], [0, 0, 0], IDENTITY, 1);
  const enc = sim.device.createCommandEncoder({ label: 'sim init' });
  encodeSeed(sim, enc, plan);
  encodeContainerBuild(enc, sim.buffers, sim.sandN, sim.s, sim.n, (p, name, g) => runKernel(sim, p, name, g));
  encodeDensityPass(buildSubstepContext(sim), enc, true);
  sim.device.queue.submit([enc.finish()]);
  const error = await sim.device.popErrorScope();
  if (error) throw new Error(`Fluid solver setup failed: ${error.message}`);
}

export function startOverFluidSim(sim: FluidSimState, fraction: number, rock: boolean, rotation: Rotation): void {
  sim.fill = fraction;
  sim.rock = rock;
  sim.restLevel = -sim.radius + fillHeight(sim.radius, fraction);
  const m = Array.from({ length: 9 }, (_, k) => rotation[k]);
  sim.prevRotation.set(m);
  sim.globeRotation.set(m);
  sim.pf.set([m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0], 80);
  restartFluidSim(sim);
}

export function restartFluidSim(sim: FluidSimState): void {
  const plan = getSeedPlan(sim, sim.fill, sim.rock);
  sim.particleCount = Math.min(plan.count, sim.capacity);
  sim.cur = 0; sim.sorted = false; sim.drift = 0;
  sim.device.queue.writeBuffer(sim.buffers.sandT, 0, plan.sand);
  sim.device.queue.writeBuffer(sim.buffers.motes, 0, plan.motes);
  sim.pu[3] = sim.particleCount;
  sim.pf[76] = sim.rock ? 1 : 0;
  sim.pf[78] = sim.rock ? 1 : 0;
  sim.device.queue.writeBuffer(sim.paramsBuffer, 0, sim.paramsData);
  const enc = sim.device.createCommandEncoder({ label: 'sim restart' });
  encodeSeed(sim, enc, plan);
  encodeRestartBuffers(enc, sim.buffers, sim.sandN, sim.s, sim.n, () => {
    sim.whitewater.clear(enc);
    sim.splash.clear(enc);
  }, () => encodeDensityPass(buildSubstepContext(sim), enc, true), (p, name, g) => runKernel(sim, p, name, g));
  sim.device.queue.submit([enc.finish()]);
  sim.prevDt = 0; sim.maxSpeed = 0;
}

export function stepFluidSim(sim: FluidSimState, frameDt: number, bodyAccel: Vec3, omega: Vec3, rotation: Rotation, extraDamping = 0): void {
  if (!(frameDt > 0)) return;
  const { steps, sdt, speed } = computeSubsteps(frameDt, sim.maxSpeed, bodyAccel, sim.cfg);
  sim.lastSubsteps = steps;
  sim.frameIndex = (sim.frameIndex + 1) % 16777216;
  sim.time = (sim.time + frameDt) % 10000;
  sim.simulated += frameDt;
  computeBackRotation(sim.prevRotation, rotation, sim.back);
  const rotArr = Array.from({ length: 9 }, (_, k) => rotation[k]);
  sim.prevRotation.set(rotArr);
  sim.globeRotation.set(rotArr);
  const kelp = sim.kelp?.active && sim.kernels.kelpPredict ? sim.kelp : null;
  if (kelp) kelp.update(frameDt, rotation);
  const reef = sim.reef?.active ? sim.reef : null;
  const next = runFluidSubsteps({
    device: sim.device, buffers: sim.buffers, back: sim.back, steps, sdt, dt: frameDt, speed,
    prevDt: sim.prevDt, cur: sim.cur, sorted: sim.sorted, drift: sim.drift,
    sandSubsteps: sim.cfg.sandSubsteps, pressureIterations: sim.cfg.pressureIterations,
    particleShift: sim.cfg.particleShift, time: sim.time, frameIndex: sim.frameIndex,
    koiVisible: sim.koiVisible, hasClownPose: !!sim.clownPose, foaming: sim.foaming,
    splashing: sim.splashing, devSkip: sim.devSkip, whitewater: sim.whitewater, splash: sim.splash,
    kelp, reef, rt: sim.rt,
    writeParams: (warmScale, left) => writeFluidParams(sim, sdt, bodyAccel, omega, sim.back, warmScale, extraDamping, frameDt, left),
    context: () => buildSubstepContext(sim),
    encodeReadback: (enc) => {
      const slot = encodeFluidReadback(enc, sim.staging, sim.buffers, sim.rt ? sim.rt.regions.counts : null, sim.simulated);
      if (slot) sim.pendingReadback = slot;
    },
  });
  sim.prevDt = next.prevDt; sim.cur = next.cur; sim.sorted = next.sorted; sim.drift = next.drift;
  const slot = sim.pendingReadback;
  if (slot) {
    sim.pendingReadback = null;
    const done = startFluidReadback(slot, ({ maxSpeed, sense, rtCount }) => {
      if (!sim.koiSense || sense.time >= sim.koiSense.time) {
        sim.maxSpeed = maxSpeed; sim.koiSense = sense; sim.rt?.observe(rtCount);
      }
    });
    sim.readbackDone = Promise.all([sim.readbackDone, done]).then(() => undefined);
  }
  sim.profiler.startReadback();
}

export async function debugFluidSimStats(sim: FluidSimState): Promise<Record<string, number | string>> {
  return readFluidDebugStats({
    device: sim.device, buffers: sim.buffers, cur: sim.cur, n: sim.n, s: sim.s,
    faceCount: sim.faceCount, cellCount: sim.cellCount, particleCount: sim.particleCount,
    radius: sim.radius, h: sim.h, lastSubsteps: sim.lastSubsteps, maxSpeed: sim.maxSpeed,
  });
}
