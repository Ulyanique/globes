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

export interface GlobePassMeshes {
  group: THREE.Group;
  mainMesh: THREE.Mesh;
  koiMesh: THREE.Mesh;
  kelpMesh: THREE.Mesh;
  kelpAAMesh: THREE.Mesh;
  reefMesh: THREE.Mesh;
  reefAAMesh: THREE.Mesh;
  foamMesh: THREE.Mesh;
  passes: [THREE.Mesh, GlobePass][];
}

/** Builds all seven pass meshes over a slightly oversized sphere so the analytic globe never clips. */
export function buildGlobePassMeshes(
  outerRadius: number,
  makeMaterial: (pass: GlobePass, hardware?: boolean) => THREE.MeshBasicNodeMaterial,
): GlobePassMeshes {
  const geometry = new THREE.SphereGeometry(outerRadius * 1.012, 128, 96);
  const group = new THREE.Group();
  const mainMesh = new THREE.Mesh(geometry, makeMaterial('main'));
  const koiMesh = new THREE.Mesh(geometry, makeMaterial('koi'));
  const kelpMesh = new THREE.Mesh(geometry, makeMaterial('kelp'));
  const kelpAAMesh = new THREE.Mesh(geometry, makeMaterial('kelpAA'));
  const reefMesh = new THREE.Mesh(geometry, makeMaterial('reef'));
  const reefAAMesh = new THREE.Mesh(geometry, makeMaterial('reefAA'));
  const foamMesh = new THREE.Mesh(geometry, makeMaterial('foam'));
  const passes: [THREE.Mesh, GlobePass][] = [
    [mainMesh, 'main'],
    [koiMesh, 'koi'],
    [kelpMesh, 'kelp'],
    [kelpAAMesh, 'kelpAA'],
    [reefMesh, 'reef'],
    [reefAAMesh, 'reefAA'],
    [foamMesh, 'foam'],
  ];
  for (const [m] of passes) m.frustumCulled = false;
  koiMesh.renderOrder = 1;
  kelpAAMesh.renderOrder = 1;
  reefAAMesh.renderOrder = 1;
  group.add(mainMesh, koiMesh, kelpMesh, kelpAAMesh, reefMesh, reefAAMesh, foamMesh);
  return { group, mainMesh, koiMesh, kelpMesh, kelpAAMesh, reefMesh, reefAAMesh, foamMesh, passes };
}
