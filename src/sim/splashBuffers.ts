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

export type SplashResource = GPUBuffer | GPUTextureView | GPUSampler;
export interface SplashKernel {
  pipeline: GPUComputePipeline;
  group: GPUBindGroup;
}

/** Compiles the splash WGSL module and builds every compute pipeline and bind group. */
export async function buildSplashKernels(
  device: GPUDevice,
  code: string,
  entries: readonly [string, number[]][],
  res: Record<number, SplashResource>,
): Promise<Record<string, SplashKernel>> {
  const module = device.createShaderModule({ label: 'splash', code });
  const info = await module.getCompilationInfo();
  const errors = info.messages.filter((m) => m.type === 'error');
  if (errors.length) {
    throw new Error(`WGSL error in the splash:\n${errors.map((m) => `  line ${m.lineNum}:${m.linePos} ${m.message}`).join('\n')}`);
  }
  const make = async (name: string, used: number[]): Promise<SplashKernel> => {
    const pipeline = await device.createComputePipelineAsync({ label: name, layout: 'auto', compute: { module, entryPoint: name } });
    const group = device.createBindGroup({
      label: name,
      layout: pipeline.getBindGroupLayout(0),
      entries: used.map((n) => {
        const r = res[n];
        return { binding: n, resource: r instanceof GPUBuffer ? { buffer: r } : (r as GPUTextureView | GPUSampler) };
      }),
    });
    return { pipeline, group };
  };
  const built = await Promise.all(entries.map(([name, used]) => make(name, used)));
  return Object.fromEntries(entries.map(([name], i) => [name, built[i]]));
}

/** Builds the binding slot map for splash compute kernels. */
export function buildSplashResourceMap(
  params: GPUBuffer,
  queue: GPUBuffer,
  gridVel: GPUBuffer,
  gridVelOld: GPUBuffer,
  field: GPUBuffer,
  queueCount: GPUBuffer,
  ctrl: GPUBuffer,
  b: Record<string, GPUBuffer>,
  sand: GPUTextureView,
  sandSampler: GPUSampler,
  uniform: GPUBuffer,
  grid: GPUTexture,
  drops: GPUTexture,
): Record<number, SplashResource> {
  return {
    0: params,
    1: queue,
    2: gridVel,
    3: gridVelOld,
    4: field,
    5: queueCount,
    6: ctrl,
    7: b.bubbles,
    8: b.spray,
    9: b.drops,
    10: b.gain,
    11: b.wet,
    12: b.dropMap,
    13: b.bins,
    18: sand,
    19: sandSampler,
    20: uniform,
    21: grid.createView(),
    22: drops.createView(),
  };
}
