// Screen-space projection and hit-test helpers for GlobeController pointer input.

import * as THREE from 'three/webgpu';

export function canvasPointerPos(
  canvas: Pick<HTMLCanvasElement, 'getBoundingClientRect'>,
  e: Pick<PointerEvent, 'clientX' | 'clientY'>,
  out: THREE.Vector2,
): THREE.Vector2 {
  const r = canvas.getBoundingClientRect();
  return out.set(e.clientX - r.left, e.clientY - r.top);
}

/** Projects a world point to canvas CSS pixels (y down). */
export function projectWorldToScreen(
  world: THREE.Vector3,
  camera: THREE.PerspectiveCamera,
  canvas: Pick<HTMLCanvasElement, 'getBoundingClientRect'>,
  tmp: THREE.Vector3,
  out: THREE.Vector2,
): THREE.Vector2 {
  const v = tmp.copy(world).project(camera);
  const r = canvas.getBoundingClientRect();
  return out.set((v.x * 0.5 + 0.5) * r.width, (0.5 - v.y * 0.5) * r.height);
}

export function computeGlobeScreenRadius(
  center: THREE.Vector3,
  centerPx: THREE.Vector2,
  outerRadius: number,
  camera: THREE.PerspectiveCamera,
  canvas: Pick<HTMLCanvasElement, 'getBoundingClientRect'>,
  tmp: THREE.Vector3,
  tmp2: THREE.Vector3,
): number {
  const right = tmp2.setFromMatrixColumn(camera.matrixWorld, 0);
  const edge = projectWorldToScreen(right.multiplyScalar(outerRadius).add(center), camera, canvas, tmp, new THREE.Vector2());
  return edge.distanceTo(centerPx);
}

export function computeTouchSpread(touches: Map<number, THREE.Vector2>): number {
  const pts = [...touches.values()];
  return pts.length >= 2 ? pts[0].distanceTo(pts[1]) : 0;
}
