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

/** Projects a sphere's exact perspective silhouette ellipse onto CSS pixels (y down). */
export function projectGlobeOutline(
  center: THREE.Vector3,
  outerRadius: number,
  camera: THREE.PerspectiveCamera,
  canvas: Pick<HTMLCanvasElement, 'getBoundingClientRect'>,
  fallbackCircle: () => { x: number; y: number; r: number },
): { x: number; y: number; rx: number; ry: number; angle: number } {
  const c = new THREE.Vector3().copy(center).applyMatrix4(camera.matrixWorldInverse);
  const dist = c.length();
  if (dist <= outerRadius * 1.001) {
    const o = fallbackCircle();
    return { x: o.x, y: o.y, rx: o.r, ry: o.r, angle: 0 };
  }
  const axis = c.divideScalar(dist);
  const sinA = outerRadius / dist;
  const cosA = Math.sqrt(1 - sinA * sinA);
  const e1 = new THREE.Vector3(0, 0, -1).addScaledVector(axis, axis.z);
  if (e1.lengthSq() < 1e-10) e1.set(1, 0, 0);
  e1.normalize();
  const e2 = new THREE.Vector3().crossVectors(axis, e1);
  const r = canvas.getBoundingClientRect();
  const p = camera.projectionMatrix.elements;
  const t = new THREE.Vector3();
  const project = (phi: number): THREE.Vector2 => {
    t.copy(axis).multiplyScalar(cosA).addScaledVector(e1, sinA * Math.cos(phi)).addScaledVector(e2, sinA * Math.sin(phi)).multiplyScalar(dist * cosA);
    return new THREE.Vector2((0.5 + (0.5 * p[0] * t.x) / -t.z) * r.width, (0.5 - (0.5 * p[5] * t.y) / -t.z) * r.height);
  };
  const a = project(0);
  const b = project(Math.PI);
  const mid = a.clone().add(b).multiplyScalar(0.5);
  const along = b.clone().sub(a);
  const rx = along.length() / 2;
  along.normalize();
  let ry = 0;
  for (let k = 1; k < 24; k++) {
    const q = project((k / 24) * Math.PI).sub(mid);
    ry = Math.max(ry, Math.abs(q.x * along.y - q.y * along.x));
  }
  return { x: mid.x, y: mid.y, rx, ry, angle: Math.atan2(along.y, along.x) };
}

/** Updates target twist and lean while ctrl-dragging the globe directly by its glass. */
export function computeSpinDrag(
  targetTwist: number,
  targetLean: number,
  twist: number,
  dx: number,
  dy: number,
  radiusPx: number,
  maxTilt: number,
  spinLead: number,
): { targetTwist: number; targetLean: number } {
  return {
    targetTwist: THREE.MathUtils.clamp(targetTwist + dx / radiusPx, twist - spinLead, twist + spinLead),
    targetLean: THREE.MathUtils.clamp(targetLean + dy / radiusPx, -maxTilt, maxTilt),
  };
}

/** Updates steering-wheel target tilt around the pivot, clamped by maxTilt with a minimum lever arm. */
export function computeTiltDrag(
  targetTheta: number,
  px: number,
  py: number,
  lastX: number,
  lastY: number,
  pivotX: number,
  pivotY: number,
  radiusPx: number,
  maxTilt: number,
): number {
  const rx = px - pivotX;
  const ry = -(py - pivotY);
  const dx = px - lastX;
  const dy = -(py - lastY);
  const minArm = 0.6 * radiusPx;
  const arm2 = Math.max(rx * rx + ry * ry, minArm * minArm);
  return THREE.MathUtils.clamp(targetTheta + (rx * dy - ry * dx) / arm2, -maxTilt, maxTilt);
}
