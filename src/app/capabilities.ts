import type { GlobeEntry } from './catalog';

/** Explains why a globe cannot run on this device; null means all of its features fit. */
export function unavailableGlobe(
  globe: GlobeEntry,
  maxStorageBuffers: number,
  maxSampledTextures: number,
): string | null {
  if (globe.kelp && maxStorageBuffers < 11) return 'Kelp Forest needs a GPU with at least 11 compute storage buffers.';
  if (globe.foam && maxSampledTextures < 17) return 'Sea Foam needs a GPU with at least 17 sampled textures per shader stage.';
  return null;
}
