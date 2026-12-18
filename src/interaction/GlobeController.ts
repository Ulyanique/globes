// Pointer input and the globe's rigid motion.
// See globeRig.ts, globeGlide.ts, globeScreen.ts, globeStage.ts, and globeInput.ts for helpers.

import * as THREE from 'three/webgpu';
import type { GlobeConfig } from '../config';
import { advanceGlobeGlide, type Glide } from './globeGlide';
import { attachGlobeInput, type GlobeInputBindings, type GlobeInputState } from './globeInput';
import { placeGlobeCamera, updateFrameAccel, updateGlobeKinematics } from './globeRig';
import { computeGlobeScreenRadius, projectGlobeOutline, projectWorldToScreen } from './globeScreen';
import {
  CAMERA_ELEVATION,
  CAMERA_TARGET,
  MAX_FRAME_ACCEL_G,
  SPIN_LEAD,
  ZOOM_MAX,
  ZOOM_MIN,
  advanceGlobeSprings,
  computeGlobeCrossing,
  computeRestCircle,
  createGlideTo,
  createGlobeSprings,
  createSwipeGlide,
} from './globeStage';
import type { Vec3 } from '../sim/FluidSim';

export class GlobeController {
  readonly center = new THREE.Vector3();
  readonly rotation = new THREE.Matrix3();
  readonly omega: [number, number, number] = [0, 0, 0];

  private readonly springs = createGlobeSprings();
  private readonly centerVel = new THREE.Vector3();
  private readonly centerAccel = new THREE.Vector3();
  private readonly pivot: THREE.Vector3;

  private readonly inputState: GlobeInputState = {
    grabbing: false,
    spinning: false,
    grabPointer: -1,
    pinchDistance: 0,
    last: new THREE.Vector2(),
    touches: new Map<number, THREE.Vector2>(),
  };
  private readonly input: GlobeInputBindings;
  private get grabbing(): boolean { return this.inputState.grabbing; }
  private get spinning(): boolean { return this.inputState.spinning; }

  private distance = 6.6;
  private targetDistance = 6.6;
  zoomEnabled = true;

  private stageX = 0;
  private stageVel = 0;
  private pan = 0;
  private jumps = 0;
  private glide: Glide | null = null;

  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly prevVel = new THREE.Vector3();
  private readonly rot4 = new THREE.Matrix4();
  private readonly turn4 = new THREE.Matrix4();

  /** Tilt angle, radians, counter-clockwise as seen by the camera. */
  get theta(): number { return this.springs.theta; }
  set theta(v: number) { this.springs.theta = v; }
  /** Lean angle towards/away from the camera (Ctrl-drag). */
  get lean(): number { return this.springs.lean; }
  set lean(v: number) { this.springs.lean = v; }
  /** Spin angle about the globe's own y axis (Ctrl-drag). */
  get twist(): number { return this.springs.twist; }
  set twist(v: number) { this.springs.twist = v; }

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly cfg: GlobeConfig,
  ) {
    this.pivot = new THREE.Vector3(0, -cfg.pivotDepth, 0);
    this.updateKinematics(0);
    this.placeCamera();
    const self = this;
    this.input = attachGlobeInput(
      {
        canvas,
        camera,
        center: this.center,
        pivot: this.pivot,
        tmp: this.tmp,
        tmp2: this.tmp2,
        outerRadius: cfg.outerRadius,
        maxTilt: cfg.maxTilt,
        spinLead: SPIN_LEAD,
        get zoomEnabled() { return self.zoomEnabled; },
        getAngles: () => ({
          theta: this.springs.theta,
          lean: this.springs.lean,
          twist: this.springs.twist,
          targetTheta: this.springs.targetTheta,
          targetLean: this.springs.targetLean,
          targetTwist: this.springs.targetTwist,
        }),
        setTargets: (targetTheta, targetLean, targetTwist) => {
          this.springs.targetTheta = targetTheta;
          this.springs.targetLean = targetLean;
          this.springs.targetTwist = targetTwist;
        },
        zoomBy: (factor) => this.zoomBy(factor),
      },
      this.inputState,
    );
  }

  dispose(): void {
    this.input.dispose();
  }

  placeAt(x: number, pan = 0): void {
    this.glide = null;
    this.stageX = x;
    this.stageVel = 0;
    this.pan = pan;
    this.updateKinematics(0);
    this.placeCamera();
  }

  glideTo(x: number, seconds: number, onDone?: () => void, pan = 0): void {
    this.glide = createGlideTo(this.stageX, this.pan, x, seconds, onDone, pan);
  }

  swipe(dir: -1 | 1, distance: number, seconds: number, share: number, onSwap: () => void, onDone?: () => void): void {
    this.glide = createSwipeGlide(this.stageX, this.pan, dir, distance, seconds, share, onSwap, onDone);
  }

  get crossing(): number {
    return computeGlobeCrossing(this.camera, this.targetDistance, this.cfg.outerRadius);
  }

  get moving(): boolean { return this.glide !== null; }
  get stagePosition(): number { return this.stageX; }
  get velocity(): THREE.Vector3 { return this.centerVel; }
  get holding(): boolean { return this.grabbing; }
  get turning(): boolean { return this.grabbing && this.spinning; }
  get panJumps(): number { return this.jumps; }

  resetTurn(): void {
    this.springs.lean = this.springs.leanVel = this.springs.targetLean = 0;
    this.springs.twist = this.springs.twistVel = this.springs.targetTwist = 0;
    this.updateKinematics(0);
  }

  zoomTo(distance: number, immediate = false): void {
    this.targetDistance = THREE.MathUtils.clamp(distance, ZOOM_MIN, ZOOM_MAX);
    if (immediate) {
      this.distance = this.targetDistance;
      this.placeCamera();
    }
  }

  screenCircle(): { x: number; y: number; r: number } {
    const c = this.toScreen(this.center, new THREE.Vector2());
    return { x: c.x, y: c.y, r: this.globeScreenRadius(c) };
  }

  restCircle(): { x: number; y: number; r: number } {
    return computeRestCircle(this.pan, this.cfg.outerRadius, this.camera, (w, o) => this.toScreen(w, o));
  }

  screenOutline(): { x: number; y: number; rx: number; ry: number; angle: number } {
    return projectGlobeOutline(this.center, this.cfg.outerRadius, this.camera, this.canvas, () => this.screenCircle());
  }

  bodyAccel(gravity: number): Vec3 {
    const a = this.centerAccel;
    return [-a.x, -gravity - a.y, -a.z];
  }

  update(dt: number, gravity: number): void {
    if (dt <= 0) return;
    this.prevVel.copy(this.centerVel);
    advanceGlobeSprings(this.springs, dt, this.grabbing && !this.spinning, this.grabbing && this.spinning, this.cfg.maxTilt);
    this.advanceGlide(dt);
    this.updateKinematics(dt);
    updateFrameAccel(this.prevVel, this.centerVel, this.centerAccel, dt, MAX_FRAME_ACCEL_G, gravity);
    this.distance += (this.targetDistance - this.distance) * (1 - Math.exp(-10 * dt));
    this.placeCamera();
  }

  private advanceGlide(dt: number): void {
    const g = this.glide;
    if (!g) return;
    const next = advanceGlobeGlide(g, dt);
    this.jumps += next.wrappedDelta;
    this.stageX = next.stageX;
    this.pan = next.pan;
    this.stageVel = next.stageVel;
    if (next.done) this.glide = null;
  }

  private updateKinematics(dt: number): void {
    updateGlobeKinematics(this.springs, this.cfg.pivotDepth, this.stageX, this.stageVel, dt, {
      pivot: this.pivot,
      center: this.center,
      centerVel: this.centerVel,
      rot4: this.rot4,
      turn4: this.turn4,
      rotation: this.rotation,
      omega: this.omega,
    });
  }

  private placeCamera(): void {
    placeGlobeCamera(this.camera, CAMERA_TARGET, this.pan, this.distance, CAMERA_ELEVATION, this.tmp);
  }

  private toScreen(world: THREE.Vector3, out: THREE.Vector2): THREE.Vector2 {
    return projectWorldToScreen(world, this.camera, this.canvas, this.tmp, out);
  }

  private globeScreenRadius(centerPx: THREE.Vector2): number {
    return computeGlobeScreenRadius(this.center, centerPx, this.cfg.outerRadius, this.camera, this.canvas, this.tmp, this.tmp2);
  }

  private zoomBy(factor: number): void {
    this.targetDistance = THREE.MathUtils.clamp(this.targetDistance * factor, ZOOM_MIN, ZOOM_MAX);
  }
}
