// Instanced quad geometry and TSL additive material builder for Ocean Specks.

import * as THREE from 'three/webgpu';
import {
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  positionGeometry,
  uniform,
  varying,
  vec4,
  wgsl,
  wgslFn,
} from 'three/tsl';
import type { LightConfig } from '../config';
import type { OceanBackdrop } from '../render/OceanBackdrop';
import { envWGSL, oceanWGSL } from '../render/shaders';
import { SPECK_WGSL } from './specksWGSL';

export function createSpeckVisual(
  capacity: number,
  initialCount: number,
  light: LightConfig,
  time: OceanBackdrop['time'],
  haloSigma: number,
) {
  const n = 4 * capacity;
  const aPos = new THREE.InstancedBufferAttribute(new Float32Array(n), 4).setUsage(THREE.DynamicDrawUsage);
  const aShape = new THREE.InstancedBufferAttribute(new Float32Array(n), 4).setUsage(THREE.DynamicDrawUsage);
  const aLight = new THREE.InstancedBufferAttribute(new Float32Array(n), 4).setUsage(THREE.DynamicDrawUsage);
  const uRight = uniform(new THREE.Vector3(1, 0, 0));
  const uUp = uniform(new THREE.Vector3(0, 1, 0));
  const uPx = uniform(new THREE.Vector4(1080, haloSigma, 0, 0));

  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.setAttribute('speckPos', aPos);
  geometry.setAttribute('speckShape', aShape);
  geometry.setAttribute('speckLight', aLight);
  geometry.instanceCount = initialCount;

  const includes = [wgsl(envWGSL(light)), wgsl(oceanWGSL()), wgsl(SPECK_WGSL)];
  const lightFn = wgslFn('fn speck_lightOf(p: vec3f, cam: vec3f, t: f32, k: vec4f) -> vec4f { return speck_light(p, cam, t, k); }', includes);
  const cornerFn = wgslFn('fn speck_cornerOf(corner: vec2f, shape: vec4f, halo: f32, px: vec4f) -> vec2f { return speck_corner(corner, shape, halo, px); }', includes);
  const splatFn = wgslFn('fn speck_splatOf(off: vec2f, shape: vec4f, lit: vec4f, px: vec4f) -> vec4f { return speck_splat(off, shape, lit, px); }', includes);

  const p = attribute('speckPos', 'vec4');
  const shape = attribute('speckShape', 'vec4');
  const k = attribute('speckLight', 'vec4');
  const lit = (lightFn({ p: p.xyz, cam: cameraPosition, t: time, k }) as unknown as ReturnType<typeof vec4>).toVar('speckLit');
  const off = (cornerFn({ corner: positionGeometry.xy, shape, halo: lit.w, px: uPx }) as unknown as ReturnType<typeof vec4>).toVar('speckOff');
  const world = p.xyz.add(uRight.mul(off.x).add(uUp.mul(off.y)).mul(p.w));

  const material = new THREE.MeshBasicNodeMaterial();
  material.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(world, 1.0)) as unknown as typeof material.vertexNode;
  material.colorNode = splatFn({ off: varying(off.xy), shape: varying(shape), lit: varying(lit), px: uPx }) as unknown as typeof material.colorNode;
  material.blending = THREE.AdditiveBlending;
  material.depthTest = false;
  material.depthWrite = false;

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return { mesh, aPos, aShape, aLight, uRight, uUp, uPx };
}
