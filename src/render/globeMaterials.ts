// Material factory for each GlobeView rendering pass (plain, koi, kelp, reef, foam, and AA redraws).

import * as THREE from 'three/webgpu';
import { float, select, vec4, wgsl, wgslFn } from 'three/tsl';
import type { GlobeConfig, LightConfig } from '../config';
import { TLAS_PARAM } from '../rt/rt';
import { envWGSL, globeHelpersWGSL, globeShadeWGSL } from './shaders';

export type GlobePass = 'main' | 'koi' | 'kelp' | 'kelpAA' | 'reef' | 'reefAA' | 'foam';

export interface GlobePassMaterialContext {
  globe: GlobeConfig;
  light: LightConfig;
  perSample: boolean;
  onDesktop: boolean;
  reefClarity: number;
  foamColour: readonly number[];
  foamLook: { density: number; bubble: number; colour: readonly number[] } | { [k: string]: unknown };
  inputs: Record<string, unknown>;
  koiInputs: Record<string, unknown>;
  reefGrid: Record<string, unknown>;
  foamInputs: Record<string, unknown>;
}

/** Builds a single GlobeView pass material, selecting hardware or software ray tracing. */
export function createGlobePassMaterial(
  ctx: GlobePassMaterialContext,
  pass: GlobePass,
  hardware: boolean,
): THREE.MeshBasicNodeMaterial {
  const { globe, light, perSample, onDesktop, reefClarity, foamColour, foamLook, inputs, koiInputs, reefGrid, foamInputs } = ctx;
  const withKoi = pass === 'koi';
  const withKelp = pass === 'kelp' || pass === 'kelpAA';
  const withReef = pass === 'reef' || pass === 'reefAA';
  const withClown = pass === 'reefAA';
  const foam = pass === 'foam' ? ({ colour: foamColour, ...foamLook } as Parameters<typeof globeHelpersWGSL>[9]) : null;
  const perSampleWater = perSample && (pass === 'main' || pass === 'foam');
  const oneGather = perSampleWater || (perSample && pass === 'koi');
  const shade = wgslFn(
    globeShadeWGSL(hardware, foam !== null, oneGather),
    [wgsl(envWGSL(light)), wgsl(globeHelpersWGSL(globe, light, withKoi, onDesktop, withKelp, withReef, withReef ? reefClarity : 1, withClown, hardware, foam))],
  );
  const m = new THREE.MeshBasicNodeMaterial();
  const redraw = pass === 'koi' || pass === 'kelpAA' || pass === 'reefAA';
  const edges = pass === 'kelp' || pass === 'reef';
  let passInputs = redraw || perSampleWater ? koiInputs : inputs;
  if (withReef) passInputs = { ...passInputs, ...reefGrid };
  if (foam) passInputs = { ...passInputs, ...foamInputs };
  if (!hardware) passInputs = Object.fromEntries(Object.entries(passInputs).filter(([k]) => k !== TLAS_PARAM)) as typeof passInputs;
  const traced = (shade(passInputs as Parameters<typeof shade>[0]) as unknown as ReturnType<typeof vec4>).toVar('globesTraced');
  const marked = traced.w.greaterThan(1.5);
  const alpha = traced.w.sub(select(marked, float(2.0), float(0.0)));
  m.colorNode = vec4(traced.xyz, onDesktop ? alpha : 1.0) as unknown as typeof m.colorNode;
  if (pass === 'main' || edges) m.depthNode = select(marked, float(1.0), float(0.0)) as unknown as typeof m.depthNode;
  if (redraw) {
    m.depthFunc = THREE.LessDepth;
    m.depthWrite = false;
  }
  if (onDesktop) {
    m.transparent = true;
    m.blending = THREE.NoBlending;
  }
  return m;
}
