// Stage glide builders, spring/camera constants, and rest-circle projection for GlobeController.

import * as THREE from 'three/webgpu';
import type { Glide } from './globeGlide';
import { stepGlobeSprings, type GlobeSpringState } from './globeRig';

export const GRAB_STIFFNESS = 150;
export const GRAB_DAMPING = 24.5;
export const SETTLE_STIFFNESS = 14;
export const SETTLE_DAMPING = 1.4;
export const MAX_FRAME_ACCEL_G = 3;
export const SPIN_FRICTION = 0.8;
export const MAX_SPIN = 6;
export const SPIN_LEAD = 1.5;
export const ZOOM_MIN = 2.8;
export const ZOOM_MAX = 14;
export const CAMERA_ELEVATION = (9 * Math.PI) / 180;
export const CAMERA_TARGET = new THREE.Vector3(0, -0.12, 0);

/** Creates a plain mutable spring state initialized upright at rest. */
export function createGlobeSprings(): GlobeSpringState {
  return {
    theta: 0,
    thetaVel: 0,
    targetTheta: 0,
    lean: 0,
    leanVel: 0,
    targetLean: 0,
    twist: 0,
    twistVel: 0,
    targetTwist: 0,
  };
}

/** Steps the globe tilt/lean/twist springs for one frame. */
export function advanceGlobeSprings(
  s: GlobeSpringState,
  dt: number,
  tilting: boolean,
  turning: boolean,
  maxTilt: number,
): void {
  stepGlobeSprings(s, {
    dt,
    tilting,
    turning,
    maxTilt,
    grabStiffness: GRAB_STIFFNESS,
    grabDamping: GRAB_DAMPING,
    settleStiffness: SETTLE_STIFFNESS,
    settleDamping: SETTLE_DAMPING,
    spinFriction: SPIN_FRICTION,
    maxSpin: MAX_SPIN,
  });
}

/** Creates a minimum-jerk glide moving stageX and camera pan without wrapping. */
export function createGlideTo(stageX: number, pan: number, x: number, seconds: number, onDone?: () => void, targetPan = 0): Glide {
  return {
    from: stageX,
    delta: x - stageX,
    panFrom: pan,
    panDelta: targetPan - pan,
    seconds,
    t: 0,
    wrap: 0,
    panWrap: 0,
    wrapped: false,
    ...(onDone ? { onDone } : {}),
  };
}

/** Creates a swipe glide that carries the globe off-screen, calls onSwap, and wraps back. */
export function createSwipeGlide(
  stageX: number,
  pan: number,
  dir: -1 | 1,
  distance: number,
  seconds: number,
  share: number,
  onSwap: () => void,
  onDone?: () => void,
): Glide {
  const d = dir * distance;
  return {
    from: stageX,
    delta: share * d,
    panFrom: pan,
    panDelta: -(1 - share) * d,
    seconds,
    t: 0,
    wrap: -share * d,
    panWrap: (1 - share) * d,
    wrapped: false,
    onWrap: onSwap,
    ...(onDone ? { onDone } : {}),
  };
}

/** Computes world-x distance required for a swipe to carry the globe clear past the viewport edge. */
export function computeGlobeCrossing(camera: THREE.PerspectiveCamera, targetDistance: number, outerRadius: number): number {
  const t = Math.tan((camera.fov * Math.PI) / 360) * camera.aspect;
  return 2 * (targetDistance * t + outerRadius * Math.sqrt(1 + t * t));
}

/** Computes the projected rest circle centered at (pan, 0, 0) in canvas CSS pixels. */
export function computeRestCircle(
  pan: number,
  outerRadius: number,
  camera: THREE.PerspectiveCamera,
  toScreen: (world: THREE.Vector3, out: THREE.Vector2) => THREE.Vector2,
): { x: number; y: number; r: number } {
  const rest = new THREE.Vector3(pan, 0, 0);
  const c = toScreen(rest, new THREE.Vector2());
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const edge = toScreen(right.multiplyScalar(outerRadius).add(rest), new THREE.Vector2());
  return { x: c.x, y: c.y, r: edge.distanceTo(c) };
}
