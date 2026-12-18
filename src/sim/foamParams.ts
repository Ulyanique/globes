// Pure uniform packing, kernel binding table, and stats parser for Foam.

export const FOAM_KERNEL_ENTRIES: [string, number[]][] = [
  ['foamSurface', [0, 4, 17, 18, 19, 20]],
  ['wwSpawn', [0, 1, 4, 6, 7, 9, 11, 12, 18, 19, 20]],
  ['wwBubbles', [0, 2, 3, 4, 6, 7, 9, 10, 11, 12, 17, 18, 19, 20]],
  ['wwBubbleSplat', [0, 5, 6, 10, 20]],
  ['wwAeration', [5, 20, 22]],
  ['wwPoolCommit', [6, 20]],
  ['wwBoils', [0, 2, 6, 11, 12, 17, 18, 19, 20]],
  ['wwBoilGrid', [6, 12, 13, 20]],
  ['wwFoamMove', [0, 2, 6, 7, 8, 10, 11, 12, 13, 14, 17, 18, 19, 20]],
  ['wwFoamCount', [6, 8, 15, 20]],
  ['wwFoamScan', [14, 15, 20]],
  ['wwFoamScatter', [6, 7, 8, 14, 16, 20]],
  ['wwFoamCommit', [6, 14, 20]],
  ['wwFoamMap', [0, 7, 14, 20, 21]],
  ['wwFoamExport', [7, 14, 20, 24, 25]],
];

export interface FoamUniformInput {
  dt: number;
  time: number;
  frame: number;
  cur: number;
  radius: number;
  m: number;
  binSize: number;
  binN: number;
  boilCell: number;
  boilN: number;
  mapN: number;
  surfN: number;
  aerationN: number;
  foamCap: number;
  bubbleCap: number;
  boilCap: number;
  foamQueue: number;
  gravity: number;
  boilChance: number;
  knobs: readonly number[];
}

export function writeFoamUniform(buf: ArrayBuffer, p: FoamUniformInput): void {
  const f = new Float32Array(buf);
  const u = new Uint32Array(buf);
  const r = p.radius;
  const bin = p.binSize * p.m;
  const boil = p.boilCell * p.m;
  f[0] = p.dt;
  f[1] = p.time % 4096;
  u[2] = p.frame;
  u[3] = p.cur;
  f[4] = -r;
  f[5] = -r;
  f[6] = bin;
  f[7] = 1 / bin;
  u[8] = p.binN;
  u[9] = p.binN;
  u[10] = p.binN * p.binN + 1;
  u[11] = p.binN * p.binN;
  u[12] = p.mapN;
  f[13] = (2 * r) / p.mapN;
  f[14] = p.mapN / (2 * r);
  u[15] = p.surfN;
  u[16] = p.foamCap;
  u[17] = p.bubbleCap;
  u[18] = p.boilCap;
  f[19] = p.m;
  u[20] = p.boilN;
  u[21] = p.boilN;
  f[22] = boil;
  f[23] = 1 / boil;
  f.set(p.knobs, 24);
  u[32] = p.aerationN;
  f[33] = (2 * r) / p.surfN;
  f[34] = p.surfN / (2 * r);
  f[35] = p.gravity;
  f[36] = (2 * r) / p.aerationN;
  u[37] = p.foamQueue;
  f[38] = p.boilChance;
}

export function parseFoamStats(c: Uint32Array, next: number): Record<string, number> {
  return {
    foam: c[7],
    bubbles: c[1 + next],
    boils: c[5 + next],
    queued: c[20],
    droppedFoam: c[8],
    droppedBubbles: c[9],
    droppedBoils: c[11],
    bubblesToFoam: c[12],
    foamToBubbles: c[14],
    boilsMade: c[15],
    foamSpilled: c[16],
    bubblesBurst: c[17],
    foamFaded: c[18],
    bubblesInAir: c[19],
  };
}

/** Dispatches the foam map base pass followed by its mip pyramid downsamples. */
export function encodeFoamMap(
  pass: GPUComputePassEncoder,
  mapN: number,
  mips: number,
  run: (pass: GPUComputePassEncoder, name: string, groups: [number, number, number], set?: number) => void,
): void {
  const mg = Math.ceil(mapN / 8);
  run(pass, 'wwFoamMap', [mg, mg, 1], 0);
  for (let l = 1; l < mips; l++) {
    const w = Math.max(1, mapN >> l);
    run(pass, 'wwFoamMip', [Math.ceil(w / 8), Math.ceil(w / 8), 1], l - 1);
  }
}

export interface FoamPassDims {
  surfN: number;
  foamQueue: number;
  bubbleCap: number;
  aerationN: number;
  boilCap: number;
  foamCap: number;
  mapN: number;
  mips: number;
}

/** Encodes the bubbles, foam, and foam-map passes for one frame of white water. */
export function encodeFoamPasses(
  enc: GPUCommandEncoder,
  buffers: Record<string, GPUBuffer>,
  d: FoamPassDims,
  beginPass: (enc: GPUCommandEncoder, label: string) => GPUComputePassEncoder,
  run: (pass: GPUComputePassEncoder, name: string, groups: [number, number, number], set?: number) => void,
): void {
  const g = (n: number, w = 256): [number, number, number] => [Math.ceil(n / w), 1, 1];
  enc.clearBuffer(buffers.aerAcc);
  enc.clearBuffer(buffers.boilGrid);
  enc.clearBuffer(buffers.binCount);
  enc.clearBuffer(buffers.binFill);
  let pass = beginPass(enc, 'foam: bubbles');
  const sg = Math.ceil(d.surfN / 8);
  run(pass, 'foamSurface', [sg, sg, 1]);
  run(pass, 'wwSpawn', g(d.foamQueue, 64));
  run(pass, 'wwBubbles', g(d.bubbleCap));
  run(pass, 'wwBubbleSplat', g(d.bubbleCap));
  const ag = Math.ceil(d.aerationN / 4);
  run(pass, 'wwAeration', [ag, ag, ag]);
  run(pass, 'wwPoolCommit', [1, 1, 1]);
  pass.end();
  pass = beginPass(enc, 'foam: foam');
  run(pass, 'wwBoils', g(d.boilCap));
  run(pass, 'wwBoilGrid', g(d.boilCap));
  run(pass, 'wwFoamMove', g(d.foamCap));
  run(pass, 'wwFoamCount', g(d.foamCap));
  run(pass, 'wwFoamScan', [1, 1, 1]);
  run(pass, 'wwFoamScatter', g(d.foamCap));
  run(pass, 'wwFoamCommit', [1, 1, 1]);
  run(pass, 'wwFoamExport', g(d.foamCap));
  pass.end();
  pass = beginPass(enc, 'foam: map');
  encodeFoamMap(pass, d.mapN, d.mips, run);
  pass.end();
}
