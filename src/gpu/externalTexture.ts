// Typed helper for annotating three.js ExternalTexture metadata expected by TSL.

import * as THREE from 'three/webgpu';

export interface ExternalTextureMeta {
  image: { width: number; height: number; depth?: number };
  is3DTexture?: boolean;
  wrapR?: THREE.Wrapping;
}

/** Wraps a GPUTexture as a three.js ExternalTexture with runtime image/3D metadata attached. */
export function createExternalTexture(
  gpuTexture: GPUTexture,
  image: ExternalTextureMeta['image'],
  opts?: { is3D?: boolean; wrapR?: THREE.Wrapping },
): THREE.ExternalTexture {
  const tex = new THREE.ExternalTexture(gpuTexture);
  // three's ExternalTexture extends Texture<null>; annotate runtime metadata expected by TSL.
  const meta = tex as unknown as ExternalTextureMeta;
  if (opts?.is3D) meta.is3DTexture = true;
  meta.image = image;
  if (opts?.wrapR !== undefined) meta.wrapR = opts.wrapR;
  return tex;
}
