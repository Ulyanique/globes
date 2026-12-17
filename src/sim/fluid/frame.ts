// Substep loop orchestration for FluidSim.step.

import type { KelpForest } from '../../kelp/KelpForest';
import type { Reef } from '../../reef/Reef';
import type { RtScene } from '../../rt/RtScene';
import type { Foam } from '../Foam';
import type { Splash } from '../Splash';
import {
  encodeFlipSubstep,
  encodeFrameTail,
  encodeSandAndContainer,
  type SubstepContext,
} from './substep';

export interface SubstepLoopInput {
  device: GPUDevice;
  buffers: Record<string, GPUBuffer>;
  back: Float32Array;
  steps: number;
  sdt: number;
  dt: number;
  speed: number;
  prevDt: number;
  cur: number;
  sorted: boolean;
  drift: number;
  sandSubsteps: number;
  pressureIterations: number;
  particleShift: number;
  time: number;
  frameIndex: number;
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
  writeParams: (warmScale: number, left: number) => void;
  context: () => SubstepContext;
  encodeReadback: (enc: GPUCommandEncoder) => void;
}

export interface SubstepLoopState {
  prevDt: number;
  cur: number;
  sorted: boolean;
  drift: number;
}

/** Encodes and submits every substep of one FluidSim frame. */
export function runFluidSubsteps(s: SubstepLoopInput): SubstepLoopState {
  const b = s.buffers;
  let { prevDt, cur, sorted, drift } = s;
  for (let i = 0; i < s.steps; i++) {
    s.writeParams(prevDt > 0 ? s.sdt / prevDt : 1, (s.steps - 1 - i) * s.sdt);
    prevDt = s.sdt;

    const enc = s.device.createCommandEncoder({ label: 'sim substep' });
    enc.clearBuffer(b.accum);
    enc.clearBuffer(b.cellCount);
    const ctx = s.context();
    if (i === 0) {
      enc.clearBuffer(b.stats);
      const turned =
        Math.abs(s.back[0] - 1) + Math.abs(s.back[4] - 1) + Math.abs(s.back[8] - 1) > 1e-9;
      encodeSandAndContainer(ctx, enc, turned, s.sandSubsteps);
    }

    const next = encodeFlipSubstep(ctx, enc, {
      pressureIterations: s.pressureIterations,
      speed: s.speed,
      sdt: s.sdt,
      drift,
      shed: s.foaming || s.splashing,
      kelp: s.kelp,
      reef: s.reef,
    });
    cur = next.cur;
    sorted = next.sorted;
    drift = next.drift;

    encodeFrameTail(ctx, enc, i === s.steps - 1, {
      frameDt: s.dt,
      time: s.time,
      frameIndex: s.frameIndex,
      particleShift: s.particleShift,
      koiVisible: s.koiVisible,
      hasClownPose: s.hasClownPose,
      foaming: s.foaming,
      splashing: s.splashing,
      devSkip: s.devSkip,
      whitewater: s.whitewater,
      splash: s.splash,
      kelp: s.kelp,
      reef: s.reef,
      rt: s.rt,
      encodeReadback: () => s.encodeReadback(enc),
    });
    s.device.queue.submit([enc.finish()]);
  }
  return { prevDt, cur, sorted, drift };
}
