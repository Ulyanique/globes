// Pure dispatch-dimension, CFL substep, and relative-rotation helpers for FluidSim.

import type { Rotation, Vec3 } from './params';

export type Dispatch = [number, number, number];

/** The pressure solve's tiles' y and z (common.wgsl: PRESSURE_TILE_Y, PRESSURE_TILE_Z). */
const PRESSURE_TILE = [8, 4] as const;

/** The pressure solve's workgroups: a tile of 16 x PRESSURE_TILE_Y x PRESSURE_TILE_Z cells each. */
export function redBlackGroups(n: number): Dispatch {
  return [Math.ceil(n / 16), Math.ceil(n / PRESSURE_TILE[0]), Math.ceil(n / PRESSURE_TILE[1])];
}

/** Splits particle workgroups across X/Y so X never exceeds the WebGPU 65535 limit. */
export function particleGroups(particleCount: number): Dispatch {
  const groups = Math.ceil(particleCount / 256);
  const x = Math.min(Math.max(1, groups), 65535);
  return [x, Math.ceil(groups / x), 1];
}

export function faceGroups(s: number): Dispatch {
  return [Math.ceil(s / 8), Math.ceil(s / 8), Math.ceil((3 * s) / 4)];
}

export function cellGroups(n: number): Dispatch {
  return [Math.ceil(n / 8), Math.ceil(n / 8), Math.ceil(n / 4)];
}

export function sandGroups(sandN: number): Dispatch {
  return [Math.ceil(sandN / 16), Math.ceil(sandN / 16), 1];
}

/** Computes the substep count from CFL speed estimate and min/max substep constraints. */
export function computeSubsteps(
  dt: number,
  maxSpeed: number,
  bodyAccel: Vec3,
  cfg: {
    minSubsteps: number;
    maxSubsteps: number;
    stepReach: number;
    maxSubstepDt: number;
    minSubstepDt: number;
  },
): { steps: number; sdt: number; speed: number } {
  const speed = maxSpeed + Math.hypot(bodyAccel[0], bodyAccel[1], bodyAccel[2]) * dt;
  const want = Math.max(cfg.minSubsteps, Math.ceil((speed * dt) / cfg.stepReach));
  const steps = Math.min(
    cfg.maxSubsteps,
    Math.max(
      Math.ceil(dt / cfg.maxSubstepDt),
      Math.min(want, Math.max(1, Math.floor(dt / cfg.minSubstepDt + 1e-6))),
    ),
  );
  return { steps, sdt: dt / steps, speed };
}

/** Computes the column-major 3x3 rotation carrying this frame back to the previous: R_prev * R_now^T. */
export function computeBackRotation(prev: Float32Array, now: Rotation, out: Float32Array): void {
  for (let c = 0; c < 3; c++) {
    for (let r = 0; r < 3; r++) {
      let v = 0;
      for (let k = 0; k < 3; k++) v += prev[k * 3 + r] * now[k * 3 + c];
      out[c * 3 + r] = v;
    }
  }
}
