// Constants and derived rate/grid sizing helpers for Foam.

export const FOAM_CAP = 1 << 16;
export const BUBBLE_CAP = 1 << 17;
export const BOIL_CAP = 1 << 12;
export const FOAM_QUEUE = 1 << 14;
export const FOAM_CTRL_QUEUE = 20;
export const BIN = 0.01;
export const BOIL_CELL = 0.16;
export const FOAM_MAP_N = 512;
export const FOAM_PART_W = 256;
export const FOAM_BIN_W = 128;
export const MIPS = 7;
export const SURF_N = 128;
export const AERATION_N = 64;
export const W_WORDS = 40;
export const CTRL_WORDS = 32;
export const FOAM_KNOBS = [0.008, 1 / 20, 0, 1.0, 4, 0.5, 0.15, 0.002];
export const FOAM_RATE = 0.04;
export const BUBBLE_RATE = 2.0;
export const BOIL_CHANCE = 0.03;
const DESIGN_VOLUME = (0.08 * 0.08 * 0.08) / 8;

export interface FoamDimensions {
  m: number;
  share: number;
  binN: number;
  boilN: number;
  nBins: number;
}

/** Computes world-to-surf scale, particle share, and spatial grid dimensions for Foam. */
export function computeFoamDimensions(
  radius: number,
  gravity: number,
  h: number,
  particlesPerCell: number,
): FoamDimensions {
  const m = gravity / 9.81;
  const share = (h / m) ** 3 / particlesPerCell / DESIGN_VOLUME;
  const binN = Math.ceil((2 * radius) / (BIN * m));
  const boilN = Math.ceil((2 * radius) / (BOIL_CELL * m));
  return { m, share, binN, boilN, nBins: binN * binN + 1 };
}
