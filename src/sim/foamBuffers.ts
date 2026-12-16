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
