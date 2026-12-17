// Public types, constants, and state helpers for Clownfish.

import type { Vec3 } from '../math/vec3';
import type { ClownState } from './clownSteer';

export type { Vec3 };

/** What the fish need to know of the world each frame. */
export interface ReefFishEnv {
  /** The globe's orientation (column-major 3x3, globe frame to sim frame). */
  rotation: ArrayLike<number>;
  /** Effective gravity in the sim frame (gravity minus the globe's acceleration). */
  gravity: readonly [number, number, number];
  /** The water's density at the surface level (probes in the water read above it). */
  iso: number;
  /** The globe is being handled (held, or moved along the stage): startling. */
  handled: boolean;
  /** The water flowing round the crown (sim frame), or null. */
  flow: readonly number[] | null;
}

/** Probes of the water per fish (they follow the koi's 16 in FluidSim's list). */
export const CLOWN_PROBES = 16;
export const CLOWN_IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const CLOWN_RUSH = 0.22;
export const CLOWN_PEEK = 0.03;

export interface ClownSpot {
  rho: number;
  theta: number;
  yaw: number;
  pitch: number;
}

export interface ClownSimState {
  head: Vec3;
  vel: Vec3;
  facing: Vec3;
  turnRate: number;
  up: Vec3;
  roll: number;
  state: ClownState;
  timer: number;
  spot: ClownSpot;
  path: Vec3[];
  calmFor: number;
  time: number;
  phase: number;
  freq: number;
  amp: number;
  finPhase: number;
  look: number;
  lookTarget: number;
  dip: number;
  dipping: boolean;
  eye: number[];
  eyeTo: number[];
  eyeHold: number;
  breath: number;
  mouth: number;
  spine: Vec3[];
  lateral: number[];
  trail: Vec3[];
  bodyDir: Vec3[];
  bodySpin: Vec3[];
  swing: Vec3;
  lastHead: Vec3;
  gape: number;
  followIn: number;
}
