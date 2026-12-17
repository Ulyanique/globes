// Pure damped-spring and kinematics helpers for GlobeController.

import * as THREE from 'three/webgpu';

export interface GlobeSpringState {
  theta: number;
  thetaVel: number;
  targetTheta: number;
  lean: number;
  leanVel: number;
  targetLean: number;
  twist: number;
  twistVel: number;
  targetTwist: number;
}

export interface GlobeSpringParams {
  dt: number;
  tilting: boolean;
  turning: boolean;
  maxTilt: number;
  grabStiffness: number;
  grabDamping: number;
  settleStiffness: number;
  settleDamping: number;
  spinFriction: number;
  maxSpin: number;
}

/** Integrates tilt, lean, and spin springs at >=480 Hz with hard tilt stops and twist wrapping. */
export function stepGlobeSprings(s: GlobeSpringState, p: GlobeSpringParams): void {
  const steps = Math.max(1, Math.ceil(p.dt * 480));
  const h = p.dt / steps;
  const friction = Math.exp(-p.spinFriction * h);
  for (let i = 0; i < steps; i++) {
    let acc = p.tilting
      ? p.grabStiffness * (s.targetTheta - s.theta) - p.grabDamping * s.thetaVel
      : -p.settleStiffness * s.theta - p.settleDamping * s.thetaVel;
    s.thetaVel += acc * h;
    s.theta += s.thetaVel * h;
    if (Math.abs(s.theta) > p.maxTilt) {
      s.theta = Math.sign(s.theta) * p.maxTilt;
      if (s.thetaVel * s.theta > 0) s.thetaVel = 0;
    }

    acc = p.turning
      ? p.grabStiffness * (s.targetLean - s.lean) - p.grabDamping * s.leanVel
      : -p.settleStiffness * s.lean - p.settleDamping * s.leanVel;
    s.leanVel = THREE.MathUtils.clamp(s.leanVel + acc * h, -p.maxSpin, p.maxSpin);
    s.lean += s.leanVel * h;
    if (Math.abs(s.lean) > p.maxTilt) {
      s.lean = Math.sign(s.lean) * p.maxTilt;
      if (s.leanVel * s.lean > 0) s.leanVel = 0;
    }

    if (p.turning) {
      s.twistVel += (p.grabStiffness * (s.targetTwist - s.twist) - p.grabDamping * s.twistVel) * h;
    } else {
      s.twistVel *= friction;
    }
    s.twistVel = THREE.MathUtils.clamp(s.twistVel, -p.maxSpin, p.maxSpin);
    s.twist += s.twistVel * h;
  }
  if (!p.tilting) s.targetTheta = s.theta;
  if (!p.turning) {
    s.targetLean = s.lean;
    s.targetTwist = s.twist;
  }
  const turns = Math.round(s.twist / (2 * Math.PI));
  if (turns !== 0) {
    s.twist -= turns * 2 * Math.PI;
    s.targetTwist -= turns * 2 * Math.PI;
  }
}

/** Updates globe pivot/center/velocity, 3x3 orientation Rz(theta)*Rx(lean)*Ry(twist), and omega. */
export function updateGlobeKinematics(
  s: Pick<GlobeSpringState, 'theta' | 'thetaVel' | 'lean' | 'leanVel' | 'twist' | 'twistVel'>,
  pivotDepth: number,
  stageX: number,
  stageVel: number,
  dt: number,
  out: {
    pivot: THREE.Vector3;
    center: THREE.Vector3;
    centerVel: THREE.Vector3;
    rot4: THREE.Matrix4;
    turn4: THREE.Matrix4;
    rotation: THREE.Matrix3;
    omega: [number, number, number];
  },
): void {
  const sn = Math.sin(s.theta);
  const c = Math.cos(s.theta);
  out.pivot.x = stageX;
  out.center.set(out.pivot.x - pivotDepth * sn, out.pivot.y + pivotDepth * c, 0);
  if (dt > 0) out.centerVel.set(-pivotDepth * c * s.thetaVel + stageVel, -pivotDepth * sn * s.thetaVel, 0);
  out.rot4.makeRotationZ(s.theta);
  out.rot4.multiply(out.turn4.makeRotationX(s.lean));
  out.rot4.multiply(out.turn4.makeRotationY(s.twist));
  out.rotation.setFromMatrix4(out.rot4);
  const wx = s.leanVel;
  const wy = s.twistVel * Math.cos(s.lean);
  out.omega[0] = c * wx - sn * wy;
  out.omega[1] = sn * wx + c * wy;
  out.omega[2] = s.thetaVel + s.twistVel * Math.sin(s.lean);
}

/** Places the orbit camera looking at target shifted by pan. */
export function placeGlobeCamera(
  camera: THREE.PerspectiveCamera,
  targetBase: THREE.Vector3,
  pan: number,
  distance: number,
  elevation: number,
  tmp: THREE.Vector3,
): void {
  const target = tmp.copy(targetBase);
  target.x += pan;
  camera.position.set(
    target.x,
    target.y + distance * Math.sin(elevation),
    target.z + distance * Math.cos(elevation),
  );
  camera.lookAt(target);
  camera.updateMatrixWorld();
}

/** Computes clamped linear acceleration from frame-to-frame velocity change. */
export function updateFrameAccel(
  prevVel: THREE.Vector3,
  vel: THREE.Vector3,
  out: THREE.Vector3,
  dt: number,
  maxAccelG: number,
  gravity: number,
): void {
  out.subVectors(vel, prevVel).divideScalar(dt);
  const cap = maxAccelG * gravity;
  if (out.length() > cap) out.setLength(cap);
}
