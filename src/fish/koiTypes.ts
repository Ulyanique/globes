// Public types and constants for Koi.

import type { Vec3 } from '../math/vec3';

export type { Vec3 };

export interface KoiConfig {
  /** Snout to tail-fin tip, world units (the globe's glass radius is 1). */
  length: number;
  seed: number;
}

/** The water around the fish, sampled on the GPU at the points from probePoints(). */
export interface KoiSense {
  /** Per probe: water velocity (xyz) and smoothed density (w; ~1 in water, 0 in air). */
  probes: Float32Array;
  /** Per probe: height of the sand surface under it. */
  sand: Float32Array;
  /** Mean position of the water. */
  centroid: Vec3;
  /** The water's simulated time (s) when this was read. */
  time: number;
}

export interface KoiEnv {
  radius: number;
  level: number;
  sandLevel: number;
  gravity: readonly [number, number, number];
  iso: number;
}

export const KOI_PROBES = 16;
