// GPU buffer and texture allocation for Splash simulation pools, drop map, and grid.

export interface SplashResourceDims {
  ctrlWords: number;
  sWords: number;
  bubbleCap: number;
  sprayCap: number;
  dropCap: number;
  wetN: number;
  dropMapN: number;
  mapK: number;
  splashGrid: number;
  splashK: number;
  dropRow: number;
}

export interface SplashResources {
  ctrl: GPUBuffer;
  buffers: Record<string, GPUBuffer>;
  uniform: GPUBuffer;
  grid: GPUTexture;
  drops: GPUTexture;
}

export function createSplashResources(device: GPUDevice, d: SplashResourceDims): SplashResources {
  const STORAGE = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
  const make = (label: string, size: number) =>
    device.createBuffer({ label, size: Math.max(16, size), usage: STORAGE });
  const ctrl = make('splash counts', d.ctrlWords * 4);
  const buffers: Record<string, GPUBuffer> = {
    bubbles: make('bubbles', 2 * d.bubbleCap * 32),
    spray: make('spray', 2 * d.sprayCap * 32),
    drops: make('drops', 2 * d.dropCap * 32),
    gain: make('drops run together', d.dropCap * 16),
    wet: make('wet glass', d.wetN * d.wetN * 4),
    dropMap: make('drop map', d.dropMapN * d.dropMapN * (1 + d.mapK) * 4),
    bins: make('splash bins', (d.splashGrid ** 3 + 12) * 4),
  };
  const uniform = device.createBuffer({
    label: 'splash params',
    size: d.sWords * 4,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const TEX = GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING;
  const grid = device.createTexture({
    label: 'splash grid',
    dimension: '3d',
    size: [d.splashGrid * (d.splashK + 1) + 4, d.splashGrid, d.splashGrid],
    format: 'rgba32float',
    usage: TEX,
  });
  const drops = device.createTexture({
    label: 'drops on the glass',
    size: [d.dropMapN, d.dropMapN + (2 * d.dropCap) / d.dropRow],
    format: 'rgba32float',
    usage: TEX,
  });
  return { ctrl, buffers, uniform, grid, drops };
}
