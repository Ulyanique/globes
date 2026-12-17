// Pointer input and the globe's rigid motion.
//
// The globe tilts about the world z axis through a pivot below its centre, as if held
// from underneath. Tilting therefore swings the centre along an arc, and that
// acceleration is what makes the water slosh. Dragging works like a steering wheel
// around the pivot; on release a damped spring rocks the globe back upright.
//
// With Ctrl held, a drag turns the globe about its own centre instead, as if by its glass:
// across, it spins about its own axis (and keeps spinning when let go, slowing as it goes); up
// and down, it leans towards or away from the camera, and rocks back upright when let go, as
// its weighted bed swings under it.
//
// The app also moves the whole globe along the stage (world x): it glides between the
// interface's layouts and slides out and back in when switching globes. Those moves are
// smooth (minimum-jerk), and the water feels their acceleration like any other. A move can
// share the way with the camera (which pans the other way): the globe crosses the screen just
// the same, but only its own share of the motion pushes the water.

import * as THREE from 'three/webgpu';
import type { GlobeConfig } from '../config';
import { advanceGlobeGlide, type Glide } from './globeGlide';
import { attachGlobeInput, type GlobeInputBindings, type GlobeInputState } from './globeInput';
import { placeGlobeCamera, stepGlobeSprings, updateFrameAccel, updateGlobeKinematics } from './globeRig';
import {
  computeGlobeScreenRadius,
  projectGlobeOutline,
  projectWorldToScreen,
} from './globeScreen';
import type { Vec3 } from '../sim/FluidSim';

// While held, the globe follows the hand through a critically damped spring (~0.1 s): tilts
// ease in and out smoothly instead of snapping to the pointer.
const GRAB_STIFFNESS = 150; // rad/s^2 per rad
const GRAB_DAMPING = 24.5; // 2 * sqrt(stiffness)
const SETTLE_STIFFNESS = 14; // weighted-base restoring spring after release
const SETTLE_DAMPING = 1.4;
const MAX_FRAME_ACCEL_G = 3; // cap on the container acceleration, in g
// Spinning about its own axis, once let go: how quickly it slows (1/s), and the fastest it
// turns (rad/s; the bed and whatever stands on it sweep through the water).
const SPIN_FRICTION = 0.8;
const MAX_SPIN = 6;
/** How far a spin may run ahead of the globe while held (rad): a fast drag turns it no faster. */
const SPIN_LEAD = 1.5;

const ZOOM_MIN = 2.8;
const ZOOM_MAX = 14;
const CAMERA_ELEVATION = (9 * Math.PI) / 180;
const CAMERA_TARGET = new THREE.Vector3(0, -0.12, 0);

export class GlobeController {
  /** Tilt angle, radians, counter-clockwise as seen by the camera. */
  theta = 0;
  /** The globe turned about its own centre (Ctrl-drag): leaning towards the camera (radians,
   *  about x: its top comes forward), and spun about its own axis (radians, about its y). */
  lean = 0;
  twist = 0;
  readonly center = new THREE.Vector3();
  readonly rotation = new THREE.Matrix3();
  readonly omega: [number, number, number] = [0, 0, 0];

  private thetaVel = 0;
  private targetTheta = 0;
  private leanVel = 0;
  private targetLean = 0;
  private twistVel = 0;
  private targetTwist = 0;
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
  /** Wheel and pinch zoom (off while the interface frames the globe itself). */
  zoomEnabled = true;

  /** The globe's place along the stage (world x) and how fast it is moving there. */
  private stageX = 0;
  private stageVel = 0;
  /** The camera's pan along the stage (world x). */
  private pan = 0;
  /** The camera's jumps so far (a swipe's wrap, made while the globe is out of sight). */
  private jumps = 0;
  private glide: Glide | null = null;

  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly prevVel = new THREE.Vector3();
  private readonly rot4 = new THREE.Matrix4();
  private readonly turn4 = new THREE.Matrix4();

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
          theta: this.theta, lean: this.lean, twist: this.twist,
          targetTheta: this.targetTheta, targetLean: this.targetLean, targetTwist: this.targetTwist,
        }),
        setTargets: (targetTheta, targetLean, targetTwist) => {
          this.targetTheta = targetTheta;
          this.targetLean = targetLean;
          this.targetTwist = targetTwist;
        },
        zoomBy: (factor) => this.zoomBy(factor),
      },
      this.inputState,
    );
  }

  dispose(): void {
    this.input.dispose();
  }

  /** Puts the globe at stage position x, and the camera at pan, at once (no motion felt). */
  placeAt(x: number, pan = 0): void {
    this.glide = null;
    this.stageX = x;
    this.stageVel = 0;
    this.pan = pan;
    this.updateKinematics(0);
    this.placeCamera();
  }

  /** Glides the globe to stage position x (and the camera to pan), easing in and out. */
  glideTo(x: number, seconds: number, onDone?: () => void, pan = 0): void {
    this.glide = {
      from: this.stageX, delta: x - this.stageX, panFrom: this.pan, panDelta: pan - this.pan,
      seconds, t: 0, wrap: 0, panWrap: 0, wrapped: false, onDone,
    };
  }

  /** Slides the globe across the screen, out of one side (dir -1: to the left) and back in
   *  from the other, to where it started; halfway, out of sight, onSwap runs (the app changes
   *  globe there). The globe itself covers `share` of the way, the camera the rest. */
  swipe(dir: -1 | 1, distance: number, seconds: number, share: number, onSwap: () => void, onDone?: () => void): void {
    const d = dir * distance;
    this.glide = {
      from: this.stageX, delta: share * d, panFrom: this.pan, panDelta: -(1 - share) * d,
      seconds, t: 0, wrap: -share * d, panWrap: (1 - share) * d, wrapped: false, onWrap: onSwap, onDone,
    };
  }

  /** How far a swipe must carry the globe across the screen (world units) to take it out of
   *  sight halfway, past the edge of the view however wide that is. */
  get crossing(): number {
    const t = Math.tan((this.camera.fov * Math.PI) / 360) * this.camera.aspect;
    // (Clear of the view's side: its centre beyond the edge by a radius, measured square to it.)
    return 2 * (this.targetDistance * t + this.cfg.outerRadius * Math.sqrt(1 + t * t));
  }

  /** True while a glide or swipe is under way. */
  get moving(): boolean {
    return this.glide !== null;
  }

  get stagePosition(): number {
    return this.stageX;
  }

  /** How fast the globe's centre is moving (world units per second). */
  get velocity(): THREE.Vector3 {
    return this.centerVel;
  }

  /** The globe is being held (dragged to tilt or turn it). */
  get holding(): boolean {
    return this.grabbing;
  }

  /** The hold turns the globe about its centre (Ctrl-drag). */
  get turning(): boolean {
    return this.grabbing && this.spinning;
  }

  /** Stands the globe straight, facing the camera, at once (a new globe, out of sight). */
  resetTurn(): void {
    this.lean = this.leanVel = this.targetLean = 0;
    this.twist = this.twistVel = this.targetTwist = 0;
    this.updateKinematics(0);
  }

  /** The total of the camera's jumps along x so far (each swipe makes one halfway, while the globe
   *  is out of sight): whatever floats in the water around the globe must jump with it. */
  get panJumps(): number {
    return this.jumps;
  }

  /** Eases the camera to this distance from the globe (or puts it there at once). */
  zoomTo(distance: number, immediate = false): void {
    this.targetDistance = THREE.MathUtils.clamp(distance, ZOOM_MIN, ZOOM_MAX);
    if (immediate) {
      this.distance = this.targetDistance;
      this.placeCamera();
    }
  }

  /** The globe's outline on the canvas, in CSS pixels: centre and radius. */
  screenCircle(): { x: number; y: number; r: number } {
    const c = this.toScreen(this.center, new THREE.Vector2());
    return { x: c.x, y: c.y, r: this.globeScreenRadius(c) };
  }

  /** Where the globe rests, in the middle of the view, on the canvas (CSS pixels): centre and
   *  radius. (A switch or a tilt carries it elsewhere for a while; this stays put.) */
  restCircle(): { x: number; y: number; r: number } {
    const rest = new THREE.Vector3(this.pan, 0, 0);
    const c = this.toScreen(rest, new THREE.Vector2());
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    const edge = this.toScreen(right.multiplyScalar(this.cfg.outerRadius).add(rest), new THREE.Vector2());
    return { x: c.x, y: c.y, r: edge.distanceTo(c) };
  }

  /** The globe's exact outline on the canvas, in CSS pixels: under perspective a sphere off the
   *  middle of the view shows as an ellipse, a little longer, and further out, than the circle
   *  round its projected centre. Centre, semi-axes (rx along angle, radians from +x, y down). */
  screenOutline(): { x: number; y: number; rx: number; ry: number; angle: number } {
    return projectGlobeOutline(this.center, this.cfg.outerRadius, this.camera, this.canvas, () => this.screenCircle());
  }

  /** Gravity minus the container's acceleration, for the fluid solver. */
  bodyAccel(gravity: number): Vec3 {
    const a = this.centerAccel;
    return [-a.x, -gravity - a.y, -a.z];
  }

  update(dt: number, gravity: number): void {
    if (dt <= 0) return;
    this.prevVel.copy(this.centerVel);

    const tilting = this.grabbing && !this.spinning;
    const turning = this.grabbing && this.spinning;
    const s = {
      theta: this.theta,
      thetaVel: this.thetaVel,
      targetTheta: this.targetTheta,
      lean: this.lean,
      leanVel: this.leanVel,
      targetLean: this.targetLean,
      twist: this.twist,
      twistVel: this.twistVel,
      targetTwist: this.targetTwist,
    };
    stepGlobeSprings(s, {
      dt,
      tilting,
      turning,
      maxTilt: this.cfg.maxTilt,
      grabStiffness: GRAB_STIFFNESS,
      grabDamping: GRAB_DAMPING,
      settleStiffness: SETTLE_STIFFNESS,
      settleDamping: SETTLE_DAMPING,
      spinFriction: SPIN_FRICTION,
      maxSpin: MAX_SPIN,
    });
    this.theta = s.theta;
    this.thetaVel = s.thetaVel;
    this.targetTheta = s.targetTheta;
    this.lean = s.lean;
    this.leanVel = s.leanVel;
    this.targetLean = s.targetLean;
    this.twist = s.twist;
    this.twistVel = s.twistVel;
    this.targetTwist = s.targetTwist;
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
    updateGlobeKinematics(
      {
        theta: this.theta,
        thetaVel: this.thetaVel,
        lean: this.lean,
        leanVel: this.leanVel,
        twist: this.twist,
        twistVel: this.twistVel,
      },
      this.cfg.pivotDepth,
      this.stageX,
      this.stageVel,
      dt,
      {
        pivot: this.pivot,
        center: this.center,
        centerVel: this.centerVel,
        rot4: this.rot4,
        turn4: this.turn4,
        rotation: this.rotation,
        omega: this.omega,
      },
    );
  }

  private placeCamera(): void {
    placeGlobeCamera(this.camera, CAMERA_TARGET, this.pan, this.distance, CAMERA_ELEVATION, this.tmp);
  }

  // ------------------------------------------------------------ pointer input

  /** Projects a world point to canvas CSS pixels (y down). */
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
