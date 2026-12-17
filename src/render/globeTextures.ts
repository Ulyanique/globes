// ExternalTexture wrappers and TSL input-map builders for GlobeView.

import * as THREE from 'three/webgpu';
import { texture, texture3D } from 'three/tsl';
import { CLOWN_FIELD, CLOWN_FISH } from '../fish/clownWGSL';
import { KOI_FIELD } from '../fish/koiWGSL';
import type { KelpForest } from '../kelp/KelpForest';
import type { Reef } from '../reef/Reef';
import { FluidSim } from '../sim/FluidSim';
import { AERATION_N, FOAM_MAP_N } from '../sim/Foam';

interface ExternalTextureMeta {
  image: { width: number; height: number; depth?: number };
  is3DTexture?: boolean;
  wrapR?: THREE.Wrapping;
}

function createExternalTexture(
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

/** Wraps one of the solver's 2D maps (sand thickness, caustics) for linear sampling in TSL. */
export function wrapLinear2D(gpuTexture: GPUTexture, width: number, height = width): THREE.Texture {
  const tex = createExternalTexture(gpuTexture, { width, height });
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  return tex;
}

/** Wraps a 3D GPU texture (density, light shafts, fish SDF, aeration) for linear sampling in TSL. */
export function wrapLinear3D(gpuTexture: GPUTexture, width: number, height: number, depth: number): THREE.Texture {
  const tex = createExternalTexture(gpuTexture, { width, height, depth }, { is3D: true, wrapR: THREE.ClampToEdgeWrapping });
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  return tex;
}

/** Wraps a float texture read only via textureLoad (unfilterable, no sampler bound). */
export function wrapTexelTexture(gpuTexture: GPUTexture, width = gpuTexture.width, height = gpuTexture.height, depth = 0): THREE.Texture {
  const tex = createExternalTexture(
    gpuTexture,
    { width, height, ...(depth > 0 ? { depth } : {}) },
    depth > 0 ? { is3D: true } : undefined,
  );
  tex.type = THREE.FloatType;
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  return tex;
}

/** Wraps the sea foam globe's mipmapped foam atlas. */
export function wrapFoamMap(gpuTexture: GPUTexture): THREE.Texture {
  const tex = createExternalTexture(gpuTexture, { width: FOAM_MAP_N, height: FOAM_MAP_N });
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 16;
  tex.generateMipmaps = false;
  return tex;
}

/** Builds the texture bindings shared across the globe's TSL shader variants. */
export function buildGlobeTextureBindings(sim: FluidSim, koiPose: GPUTexture, kelp: KelpForest, reef: Reef, clownPose: GPUTexture) {
  const dens = wrapLinear3D(sim.densityTexture, sim.renderN, sim.renderN, sim.renderN);
  const sand = wrapLinear2D(sim.sandTexture, sim.sandN);
  const caustics = wrapLinear2D(sim.causticTexture, sim.causticN);
  const shafts = wrapLinear3D(sim.lightTexture, sim.lightN, sim.lightN, sim.lightN);
  const motes = wrapTexelTexture(sim.moteTexture, sim.moteN * (FluidSim.MOTE_K + 1), sim.moteN, sim.moteN);
  const pose = wrapTexelTexture(koiPose, koiPose.width, 1);
  const field = wrapLinear3D(sim.koiField, KOI_FIELD[0], KOI_FIELD[1], KOI_FIELD[2]);
  const clownTex = wrapTexelTexture(clownPose, clownPose.width, CLOWN_FISH);
  const clownField = wrapLinear3D(sim.clownField, CLOWN_FIELD[0], CLOWN_FIELD[1], CLOWN_FIELD[2] * CLOWN_FISH);
  const ww = sim.whitewater;
  const foamMap = wrapFoamMap(ww.map);
  const aeration = wrapLinear3D(ww.aeration, AERATION_N, AERATION_N, AERATION_N);

  return {
    base: {
      densTex: texture3D(dens),
      densSamp: texture3D(dens),
      sandTex: texture(sand),
      sandSamp: texture(sand),
      causticTex: texture(caustics),
      causticSamp: texture(caustics),
      poseTex: texture(pose),
      lightTex: texture3D(shafts),
      lightSamp: texture3D(shafts),
      moteTex: texture3D(motes),
      fieldTex: texture3D(field),
      fieldSamp: texture3D(field),
      kelpCellTex: texture3D(wrapTexelTexture(kelp.cellTexture, kelp.cellTexture.width, kelp.cellTexture.height, kelp.cellTexture.depthOrArrayLayers)),
      kelpRefTex: texture(wrapTexelTexture(kelp.refTexture)),
      kelpPrimTex: texture(wrapTexelTexture(kelp.primTexture)),
      splashTex: texture3D(wrapTexelTexture(sim.splash.grid, sim.splash.grid.width, sim.splash.grid.height, sim.splash.grid.depthOrArrayLayers)),
      dropTex: texture(wrapTexelTexture(sim.splash.drops)),
    },
    reefOverride: {
      kelpCellTex: texture3D(wrapTexelTexture(reef.cellTexture, reef.cellTexture.width, reef.cellTexture.height, reef.cellTexture.depthOrArrayLayers)),
      kelpRefTex: texture(wrapTexelTexture(reef.refTexture)),
      kelpPrimTex: texture(wrapTexelTexture(reef.primTexture)),
      poseTex: texture(clownTex),
      fieldTex: texture3D(clownField),
      fieldSamp: texture3D(clownField),
    },
    foamOverride: {
      foamTex: texture(foamMap),
      foamSamp: texture(foamMap),
      aerTex: texture3D(aeration),
      aerSamp: texture3D(aeration),
      foamPart: texture(wrapTexelTexture(ww.particles)),
      foamBins: texture(wrapTexelTexture(ww.binTex)),
    },
  };
}
