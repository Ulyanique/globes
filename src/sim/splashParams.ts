// Pure uniform packing, kernel binding table, and stats parser for Splash.

export const SPLASH_KERNEL_ENTRIES: [string, number[]][] = [
  ['spSpawn', [0, 1, 4, 5, 6, 7, 8, 18, 19, 20]],
  ['spBubbles', [0, 2, 3, 4, 6, 7, 8, 18, 19, 20]],
  ['spSpray', [0, 4, 6, 7, 8, 9, 18, 19, 20, 22]],
  ['spWet', [0, 4, 6, 9, 11, 18, 19, 20, 22]],
  ['spDrops', [0, 4, 6, 8, 9, 10, 20, 22]],
  ['spDropMap', [0, 6, 9, 12, 20]],
  ['spDropMerge', [0, 6, 9, 10, 12, 20, 22]],
  ['spMapResolve', [12, 20, 22]],
  ['spBin', [0, 6, 7, 8, 13, 20, 21]],
  ['spBinCount', [13, 20, 21]],
  ['spCommit', [6, 20]],
];

export interface SplashUniformInput {
  dt: number;
  time: number;
  frame: number;
  cur: number;
  bubbleCap: number;
  sprayCap: number;
  dropCap: number;
  foamQueue: number;
  splashGrid: number;
  radius: number;
  dropMapN: number;
  wetN: number;
  dropRow: number;
  gravity: number;
  capillaryLength: number;
  bubbleK: readonly number[];
  wetK: readonly number[];
  dropK: readonly number[];
}

export function writeSplashUniform(buf: ArrayBuffer, p: SplashUniformInput): void {
  const f = new Float32Array(buf);
  const u = new Uint32Array(buf);
  f[0] = p.dt;
  f[1] = p.time % 4096;
  u[2] = p.frame;
  u[3] = p.cur;
  u[4] = p.bubbleCap;
  u[5] = p.sprayCap;
  u[6] = p.dropCap;
  u[7] = p.foamQueue;
  u[8] = p.splashGrid;
  f[9] = (2 * p.radius) / p.splashGrid;
  u[10] = p.dropMapN;
  u[11] = p.wetN;
  u[12] = p.dropRow;
  f[13] = p.gravity;
  f[14] = p.capillaryLength;
  f.set(p.bubbleK, 16);
  f.set(p.wetK, 20);
  f.set(p.dropK, 24);
}

export function parseSplashStats(c: Uint32Array, next: number): Record<string, number> {
  return {
    bubbles: c[0 + next],
    spray: c[2 + next],
    drops: c[4 + next],
    droppedBubbles: c[8],
    droppedSpray: c[9],
    droppedDrops: c[10],
    bubblesBurst: c[11],
    bubblesInAir: c[12],
    sprayIntoWater: c[13],
    sprayOntoGlass: c[14],
    dropsLeftByWater: c[15],
    dropsIntoWater: c[16],
    dropsRunTogether: c[17],
    trailLines: c[18],
    dropsFallen: c[19],
    dropsDried: c[20],
    linesBeaded: c[21],
  };
}

export interface SplashPassDims {
  foamQueue: number;
  bubbleCap: number;
  sprayCap: number;
  dropCap: number;
  wetN: number;
  dropMapN: number;
  splashGrid: number;
}

/** Encodes the splash bubble, spray, wet-glass, drop, and binning compute pass. */
export function encodeSplashPasses(
  pass: GPUComputePassEncoder,
  d: SplashPassDims,
  run: (pass: GPUComputePassEncoder, name: string, groups: [number, number, number]) => void,
): void {
  const g = (n: number, w = 256): [number, number, number] => [Math.ceil(n / w), 1, 1];
  run(pass, 'spSpawn', g(d.foamQueue, 64));
  run(pass, 'spBubbles', g(d.bubbleCap));
  run(pass, 'spSpray', g(d.sprayCap));
  const wg = Math.ceil(d.wetN / 8);
  run(pass, 'spWet', [wg, wg, 1]);
  run(pass, 'spDrops', g(d.dropCap));
  run(pass, 'spDropMap', g(d.dropCap, 64));
  run(pass, 'spDropMerge', g(d.dropCap, 64));
  const mg = Math.ceil(d.dropMapN / 8);
  run(pass, 'spMapResolve', [mg, mg, 1]);
  run(pass, 'spBin', g(d.bubbleCap + d.sprayCap));
  const cg = Math.ceil(d.splashGrid / 4);
  run(pass, 'spBinCount', [cg, cg, cg]);
  run(pass, 'spCommit', [1, 1, 1]);
}

/** Encodes the splash clear pass that empties the drop map and binning grid. */
export function encodeSplashClear(
  pass: GPUComputePassEncoder,
  dropMapN: number,
  splashGrid: number,
  run: (pass: GPUComputePassEncoder, name: string, groups: [number, number, number]) => void,
): void {
  const mg = Math.ceil(dropMapN / 8);
  run(pass, 'spMapResolve', [mg, mg, 1]);
  const cg = Math.ceil(splashGrid / 4);
  run(pass, 'spBinCount', [cg, cg, cg]);
}
