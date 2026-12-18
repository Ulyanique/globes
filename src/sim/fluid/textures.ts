// GPU texture and sampler creation helpers for FluidSim.

import { CLOWN_FIELD, CLOWN_FISH } from '../../fish/clownWGSL';
import { KOI_FIELD } from '../../fish/koiWGSL';

export interface SimTextures {
  densityTexture: GPUTexture;
  sandTexture: GPUTexture;
  causticTexture: GPUTexture;
  lightTexture: GPUTexture;
  koiField: GPUTexture;
  clownField: GPUTexture;
  moteTexture: GPUTexture;
  densitySampler: GPUSampler;
  sandSampler: GPUSampler;
}

export function createSimTextures(
  device: GPUDevice,
  dims: {
    renderN: number;
    sandN: number;
    causticN: number;
    lightN: number;
    moteN: number;
    moteK: number;
  },
): SimTextures {
  const densityTexture = device.createTexture({
    label: 'water density',
    dimension: '3d',
    size: [dims.renderN, dims.renderN, dims.renderN],
    format: device.features.has('texture-formats-tier1') ? 'r16float' : 'rgba16float',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
  });
  const sandTexture = device.createTexture({
    label: 'sand thickness',
    size: [dims.sandN, dims.sandN],
    format: 'rgba16float',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
  });
  const causticTexture = device.createTexture({
    label: 'sand caustics',
    size: [dims.causticN, dims.causticN],
    format: 'rgba16float',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
  });
  const lightTexture = device.createTexture({
    label: 'light shafts',
    dimension: '3d',
    size: [dims.lightN, dims.lightN, dims.lightN],
    format: 'rgba16float',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
  });
  const koiField = device.createTexture({
    label: 'koi shape',
    dimension: '3d',
    size: [...KOI_FIELD],
    format: 'rgba16float',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
  });
  const clownField = device.createTexture({
    label: 'clownfish shapes',
    dimension: '3d',
    size: [CLOWN_FIELD[0], CLOWN_FIELD[1], CLOWN_FIELD[2] * CLOWN_FISH],
    format: 'rgba16float',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
  });
  const moteTexture = device.createTexture({
    label: 'motes',
    dimension: '3d',
    size: [dims.moteN * (dims.moteK + 1), dims.moteN, dims.moteN],
    format: 'rgba32float',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
  });
  const densitySampler = device.createSampler({
    label: 'density',
    magFilter: 'linear',
    minFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
    addressModeW: 'clamp-to-edge',
  });
  const sandSampler = device.createSampler({
    label: 'sand',
    magFilter: 'linear',
    minFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
  });
  return {
    densityTexture,
    sandTexture,
    causticTexture,
    lightTexture,
    koiField,
    clownField,
    moteTexture,
    densitySampler,
    sandSampler,
  };
}

/** Creates the 1x1x1 rgba16float stand-in texture used when no kelp forest is bound. */
export function createEmptyShadeTexture(device: GPUDevice): GPUTexture {
  return device.createTexture({
    label: 'no kelp',
    dimension: '3d',
    size: [1, 1, 1],
    format: 'rgba16float',
    usage: GPUTextureUsage.TEXTURE_BINDING,
  });
}
