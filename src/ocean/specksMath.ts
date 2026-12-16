// Pure math helpers for marine snow tiling, deterministic RNG, and splat ellipse projection.

export const TILE_X = 26;
export const TILE_Y = 15;
export const TILE_TAN_X = (16 / 9) * Math.tan((15 * Math.PI) / 180);
export const TILE_TAN_Y = Math.tan((15 * Math.PI) / 180);
export const TILE_STEPS = 4;
export const MAX_SPREAD = 4;

export interface SpeckRng {
  /** Uniform in [0, 1) (xorshift32). */
  rand(): number;
  /** Roughly normal, mean 0 and variance 1 (sum of two uniforms). */
  gauss(): number;
}

/** Deterministic xorshift32 PRNG matching the original marine-snow distribution. */
export function createSpeckRng(initialSeed = 0x9e3779b9): SpeckRng {
  let seed = initialSeed;
  const rand = (): number => {
    let x = seed;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    seed = x >>> 0;
    return seed / 4294967296;
  };
  return {
    rand,
    gauss: () => (rand() + rand() - 1) * 2.449489743,
  };
}

/** Computes stepped tiling box dimensions and instance count for the current view shape. */
export function computeSpeckTile(
  aspect: number,
  tanHalf: number,
  base: number,
  capacity: number,
): { tileX: number; tileY: number; count: number } {
  const step = (need: number): number => Math.max(1, Math.ceil(need * TILE_STEPS - 1e-6) / TILE_STEPS);
  const sx = step((aspect * tanHalf) / TILE_TAN_X);
  const sy = step(tanHalf / TILE_TAN_Y);
  return {
    tileX: sx * TILE_X,
    tileY: sy * TILE_Y,
    count: Math.min(capacity, Math.round(base * sx * sy)),
  };
}

/** Computes the inverse covariance matrix, peak opacity, and pixel area of a flake's splat. */
export function splatFootprint(
  a1x: number,
  a1y: number,
  a2x: number,
  a2y: number,
  smearX: number,
  smearY: number,
  s2: number,
): { ixx: number; ixy: number; iyy: number; peak: number; area: number } {
  const cxx = 0.25 * (a1x * a1x + a2x * a2x) + s2 + (smearX * smearX) / 12;
  const cxy = 0.25 * (a1x * a1y + a2x * a2y) + (smearX * smearY) / 12;
  const cyy = 0.25 * (a1y * a1y + a2y * a2y) + s2 + (smearY * smearY) / 12;
  const det = cxx * cyy - cxy * cxy;
  const area = Math.PI * Math.abs(a1x * a2y - a1y * a2x);
  return {
    ixx: cyy / det,
    ixy: -cxy / det,
    iyy: cxx / det,
    peak: area / (2 * Math.PI * Math.sqrt(det)),
    area,
  };
}
