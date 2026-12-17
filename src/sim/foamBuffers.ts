// GPU buffer and render-texture allocation helpers for the Foam simulation.

export interface FoamResourceSizes {
  foamCap: number;
  bubbleCap: number;
  boilCap: number;
  foamQueue: number;
  ctrlWords: number;
  wWords: number;
  nBins: number;
  boilN: number;
  surfN: number;
  aerationN: number;
  foamMapN: number;
  mips: number;
  foamPartW: number;
  foamBinW: number;
}

export interface FoamResources {
  queue: GPUBuffer;
  ctrl: GPUBuffer;
  buffers: Record<string, GPUBuffer>;
  bubbles: GPUBuffer[];
  boils: GPUBuffer[];
  uniform: GPUBuffer;
  map: GPUTexture;
  aeration: GPUTexture;
  particles: GPUTexture;
  binTex: GPUTexture;
}

export function createFoamResources(device: GPUDevice, sz: FoamResourceSizes): FoamResources {
  const STORAGE = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
  const make = (label: string, size: number) =>
    device.createBuffer({ label, size: Math.max(16, size), usage: STORAGE });
  return {
    queue: make('foam queue', sz.foamQueue * 32),
    ctrl: make('foam counts', sz.ctrlWords * 4),
    buffers: {
      foamS: make('foam (sorted)', sz.foamCap * 16),
      foamA: make('foam (moved)', sz.foamCap * 16),
      binCount: make('foam bin counts', sz.nBins * 4),
      binStart: make('foam bin starts', sz.nBins * 4),
      binFill: make('foam bin fill', sz.nBins * 4),
      boilGrid: make('boil grid', sz.boilN * sz.boilN * 16 * 4),
      surf: make('water top', sz.surfN * sz.surfN * 4),
      aerAcc: make('aeration', sz.aerationN ** 3 * 4),
    },
    bubbles: [0, 1].map((i) => make(`bubbles ${i}`, sz.bubbleCap * 32)),
    boils: [0, 1].map((i) => make(`boils ${i}`, sz.boilCap * 32)),
    uniform: device.createBuffer({
      label: 'foam params',
      size: sz.wWords * 4,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    }),
    map: device.createTexture({
      label: 'foam map',
      size: [sz.foamMapN, sz.foamMapN],
      mipLevelCount: sz.mips,
      format: 'rgba8unorm',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    }),
    aeration: device.createTexture({
      label: 'aeration',
      dimension: '3d',
      size: [sz.aerationN, sz.aerationN, sz.aerationN],
      format: 'rgba16float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    }),
    particles: device.createTexture({
      label: 'foam particles (render)',
      size: [sz.foamPartW, sz.foamCap / sz.foamPartW],
      format: 'rgba32float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
    }),
    binTex: device.createTexture({
      label: 'foam bins (render)',
      size: [sz.foamBinW, Math.ceil(sz.nBins / sz.foamBinW)],
      format: 'r32float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
    }),
  };
}

export type FoamResource = GPUBuffer | GPUTextureView | GPUSampler;
export interface FoamKernel {
  pipeline: GPUComputePipeline;
  groups: GPUBindGroup[];
}

/** Compiles the foam WGSL module and builds every compute pipeline and parity/mip bind group. */
export async function buildFoamKernels(
  device: GPUDevice,
  code: string,
  entries: readonly [string, number[], Record<number, FoamResource>[]?][],
  sets: Record<number, FoamResource>[],
): Promise<Record<string, FoamKernel>> {
  const module = device.createShaderModule({ label: 'foam', code });
  const info = await module.getCompilationInfo();
  const errors = info.messages.filter((m) => m.type === 'error');
  if (errors.length) {
    throw new Error(`WGSL error in the foam:\n${errors.map((m) => `  line ${m.lineNum}:${m.linePos} ${m.message}`).join('\n')}`);
  }
  const make = async (name: string, used: number[], groupSets: Record<number, FoamResource>[] = sets): Promise<FoamKernel> => {
    const pipeline = await device.createComputePipelineAsync({ label: name, layout: 'auto', compute: { module, entryPoint: name } });
    const layout = pipeline.getBindGroupLayout(0);
    const groups = groupSets.map((set, i) =>
      device.createBindGroup({
        label: `${name} #${i}`,
        layout,
        entries: used.map((n) => {
          const r = set[n];
          return { binding: n, resource: r instanceof GPUBuffer ? { buffer: r } : (r as GPUTextureView | GPUSampler) };
        }),
      }),
    );
    return { pipeline, groups };
  };
  const built = await Promise.all(entries.map(([name, used, groupSets]) => make(name, used, groupSets)));
  return Object.fromEntries(entries.map(([name], i) => [name, built[i]]));
}

/** Builds the two parity-indexed binding maps for foam compute kernels. */
export function buildFoamResourceSets(
  params: GPUBuffer,
  queue: GPUBuffer,
  gridVel: GPUBuffer,
  gridVelOld: GPUBuffer,
  field: GPUBuffer,
  ctrl: GPUBuffer,
  b: Record<string, GPUBuffer>,
  bubbles: GPUBuffer[],
  boils: GPUBuffer[],
  sand: GPUTextureView,
  sandSampler: GPUSampler,
  uniform: GPUBuffer,
  mip0: GPUTextureView,
  aeration: GPUTexture,
  particles: GPUTexture,
  binTex: GPUTexture,
): Record<number, FoamResource>[] {
  const res = (p: number): Record<number, FoamResource> => ({
    0: params,
    1: queue,
    2: gridVel,
    3: gridVelOld,
    4: field,
    5: b.aerAcc,
    6: ctrl,
    7: b.foamS,
    8: b.foamA,
    9: bubbles[p],
    10: bubbles[1 - p],
    11: boils[p],
    12: boils[1 - p],
    13: b.boilGrid,
    14: b.binStart,
    15: b.binCount,
    16: b.binFill,
    17: b.surf,
    18: sand,
    19: sandSampler,
    20: uniform,
    21: mip0,
    22: aeration.createView(),
    24: particles.createView(),
    25: binTex.createView(),
  });
  return [res(0), res(1)];
}
