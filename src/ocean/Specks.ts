// Marine snow: specks of organic matter suspended in the water around the globe, drifting on
// its currents (Currents.ts) and tumbling as they go. Each is a tiny flake, nearly as light as
// the water, so it sinks only very slowly; it scatters the light around it, shows brightest
// where the sun's shafts cross it, and glints when its face catches the sun just right.
//
// A few thousand, simulated here on the CPU (the cursor and the interface stir them), and drawn
// between the backdrop and the globe as splats: each one the footprint its tilted flake makes
// on the screen, an ellipse (widened to about a pixel, and dimmed to match, so the smallest
// neither flicker nor vanish: what a camera would record).

import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import type { LightConfig } from '../config';
import type { OceanBackdrop } from '../render/OceanBackdrop';
import { OCEAN_SUN } from '../render/shaders';
import { Currents } from './Currents';
import { createSpeckVisual } from './speckMaterial';
import {
  initSpeckTraits,
  projectGlobeDisc,
  scatterSpecks,
  stepSpecks,
  type SpeckTraits,
} from './speckPhysics';
import {
  MAX_SPREAD,
  TILE_X,
  TILE_Y,
  computeSpeckTile,
  createSpeckRng,
} from './specksMath';

/** The depth (from the camera) at which the currents' speeds are reckoned (Currents.ts). */
const CURRENT_DEPTH = 12;
/** A press on the stage: how far round it the water is pushed (stage heights), how hard (stage
 *  heights per second, at the press) and how much it sets the specks spinning (rad/s). */
const PUFF_RADIUS = 0.12;
const PUFF_SPEED = 0.07;
const PUFF_SPIN = 5;
/** A glint's halo (standard deviation, in pixels of a 1080-pixel-high stage). */
const HALO_SIGMA = 2.2;

/** The globe, as the water around it feels it. */
export interface GlobeMotion {
  center: THREE.Vector3;
  velocity: THREE.Vector3;
  radius: number;
}

export class Specks {
  readonly mesh: THREE.Mesh;
  /** The water's currents, which the specks ride (the app stirs them), over the view's shape. */
  private currents: Currents;
  /** Specks for a 16:9 view, and the most there can be. */
  private readonly base: number;
  private readonly capacity: number;
  /** The specks in the water now (the first so many), and the box they tile. */
  private count: number;
  private tileX = TILE_X;
  private tileY = TILE_Y;

  // State: position, velocity, own wandering, orientation (quaternion x y z w), spin.
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly wander: Float32Array;
  private readonly rot: Float32Array;
  private readonly spin: Float32Array;
  // Each speck's make: radius, width, sinking speed, brightness, glint, sharpness, tumble rate.
  private readonly traits: SpeckTraits;
  // Where each was drawn last (stage units; x < 0: off the stage), and how far away.
  private readonly stageX: Float32Array;
  private readonly stageY: Float32Array;
  private readonly depth: Float32Array;

  // Per speck for the GPU: position and world size of a pixel there; footprint (inverse
  // covariance, peak); light (ambient and sunlit brightness, glint, area in pixels).
  private readonly aPos: THREE.InstancedBufferAttribute;
  private readonly aShape: THREE.InstancedBufferAttribute;
  private readonly aLight: THREE.InstancedBufferAttribute;
  private readonly uRight = uniform(new THREE.Vector3(1, 0, 0));
  private readonly uUp = uniform(new THREE.Vector3(0, 1, 0));
  private readonly uPx = uniform(new THREE.Vector4(1080, HALO_SIGMA, 0, 0));

  private readonly rng = createSpeckRng(0x9e3779b9);
  private readonly rand = this.rng.rand;
  private readonly gauss = this.rng.gauss;
  private ready = false;
  private clock = 0;
  private readonly lastCam = new THREE.Vector3();
  private readonly flow = { u: 0, v: 0 };
  /** The camera's axes (as of the last update), for turning stage directions into the world's. */
  private lastBasis = { rx: 1, ry: 0, rz: 0, ux: 0, uy: 1, uz: 0, fx: 0, fy: 0, fz: -1, tanHalf: 0.27 };

  /** count: specks in a 16:9 view. time: the backdrop's clock (its shafts sway with it). */
  constructor(base: number, light: LightConfig, time: OceanBackdrop['time']) {
    this.base = base;
    this.count = base;
    const count = (this.capacity = base * MAX_SPREAD);
    this.currents = new Currents(16 / 9);
    this.pos = new Float32Array(3 * count);
    this.vel = new Float32Array(3 * count);
    this.wander = new Float32Array(3 * count);
    this.rot = new Float32Array(4 * count);
    this.spin = new Float32Array(3 * count);
    this.traits = initSpeckTraits(count, this.rand);
    this.stageX = new Float32Array(count).fill(-1);
    this.stageY = new Float32Array(count);
    this.depth = new Float32Array(count);

    const vis = createSpeckVisual(count, this.count, light, time, HALO_SIGMA);
    this.aPos = vis.aPos;
    this.aShape = vis.aShape;
    this.aLight = vis.aLight;
    this.uRight = vis.uRight;
    this.uUp = vis.uUp;
    this.uPx = vis.uPx;
    this.mesh = vis.mesh;
  }

  /** The pointer is at (x, y) on the stage (stage units: the stage's height is 1). */
  pointer(x: number, y: number): void {
    this.currents.pointer(x, y);
  }

  pointerOut(): void {
    this.currents.pointerOut();
  }

  /** A press at (x, y) on the stage: the water there is pushed outwards a little, and the specks
   *  in it set tumbling (they glint as they turn). */
  puff(x: number, y: number): void {
    const { vel, spin, stageX, stageY, depth } = this;
    const e = this.lastBasis;
    for (let i = 0; i < this.count; i++) {
      if (stageX[i] < 0) continue;
      const dx = stageX[i] - x;
      const dy = stageY[i] - y;
      const r = Math.hypot(dx, dy);
      if (r >= PUFF_RADIUS) continue;
      const f = (1 - r / PUFF_RADIUS) ** 2;
      // Outward on the screen at the speck's own depth (so it moves as far on screen whatever its
      // depth), and a little away, into the water.
      const span = 2 * depth[i] * e.tanHalf;
      const s = (f * PUFF_SPEED * span) / Math.max(r, 1e-3);
      const i3 = 3 * i;
      vel[i3] += s * (dx * e.rx - dy * e.ux) + 0.4 * f * PUFF_SPEED * span * e.fx;
      vel[i3 + 1] += s * (dx * e.ry - dy * e.uy) + 0.4 * f * PUFF_SPEED * span * e.fy;
      vel[i3 + 2] += s * (dx * e.rz - dy * e.uz) + 0.4 * f * PUFF_SPEED * span * e.fz;
      spin[i3] += f * PUFF_SPIN * this.gauss();
      spin[i3 + 1] += f * PUFF_SPIN * this.gauss();
      spin[i3 + 2] += f * PUFF_SPIN * this.gauss();
    }
  }

  /**
   * One frame. heightPx: the drawing buffer's height (device pixels). shiftX: how far the camera
   * jumped along x this frame (a swipe's wrap, made while the globe is out of sight): the water
   * jumps with it, so nothing shows.
   */
  update(dt: number, camera: THREE.PerspectiveCamera, heightPx: number, shiftX: number, globe: GlobeMotion): void {
    const e = camera.matrixWorld.elements;
    const rx = e[0], ry = e[1], rz = e[2];
    const ux = e[4], uy = e[5], uz = e[6];
    const fx = -e[8], fy = -e[9], fz = -e[10];
    const cx = e[12], cy = e[13], cz = e[14];
    const tanHalf = Math.tan((camera.fov * Math.PI) / 360);
    const aspect = camera.aspect;
    const kPx = heightPx / (2 * tanHalf); // pixels per world unit, at depth 1
    const refSpan = 2 * CURRENT_DEPTH * tanHalf; // world units per stage height, at the currents' depth
    const scale = heightPx / 1080;
    this.lastBasis = { rx, ry, rz, ux, uy, uz, fx, fy, fz, tanHalf };
    this.uRight.value.set(rx, ry, rz);
    this.uUp.value.set(ux, uy, uz);
    this.uPx.value.set(heightPx, HALO_SIGMA * scale, 0, 0);

    this.fitView(aspect, tanHalf, cx, cy, cz, fx, fy, fz);
    const { pos, vel, wander, rot, spin, count, tileX, tileY } = this;
    if (!this.ready) {
      this.scatter(cx, cy, cz, fx, fy, fz);
      this.lastCam.set(cx, cy, cz);
      this.ready = true;
    } else if (shiftX !== 0) {
      for (let i = 0; i < count; i++) pos[3 * i] += shiftX;
    }
    // (All of the frame: the currents' steps and the specks' easing hold at any length.)
    const h = dt;

    // The water drifts across the stage as the camera moves through it; the globe pushes the
    // water it moves through.
    let frameU = 0;
    let frameV = 0;
    if (h > 0) {
      const vx = (cx - this.lastCam.x - shiftX) / dt;
      const vy = (cy - this.lastCam.y) / dt;
      const vz = (cz - this.lastCam.z) / dt;
      frameU = -(vx * rx + vy * ry + vz * rz) / refSpan;
      frameV = (vx * ux + vy * uy + vz * uz) / refSpan;
    }
    this.lastCam.set(cx, cy, cz);
    const g = globe.center;
    const gv = globe.velocity;
    const { gd, disc } = projectGlobeDisc(
      g.x, g.y, g.z, gv.x, gv.y, gv.z, globe.radius,
      cx, cy, cz, rx, ry, rz, ux, uy, uz, fx, fy, fz,
      tanHalf, aspect, refSpan,
    );
    this.currents.step(h, frameU, frameV, disc);

    this.clock += h;
    stepSpecks({
      count, h, clock: this.clock, tileX, tileY,
      cx, cy, cz, rx, ry, rz, ux, uy, uz, fx, fy, fz,
      tanHalf, aspect, heightPx, kPx, refSpan, scale,
      focus: Math.max(gd, 1),
      sun: OCEAN_SUN,
      currents: this.currents,
      flow: this.flow,
      pos, vel, wander, rot, spin,
      stageX: this.stageX, stageY: this.stageY, depth: this.depth,
      traits: this.traits,
      gauss: this.gauss,
      aPos: this.aPos.array as Float32Array,
      aShape: this.aShape.array as Float32Array,
      aLight: this.aLight.array as Float32Array,
    });
    this.aPos.needsUpdate = true;
    this.aShape.needsUpdate = true;
    this.aLight.needsUpdate = true;
  }

  /** A view of a new shape: the currents start again over it (still), and the box takes it in
   *  (in steps; each step strews the specks afresh through the new box). */
  private fitView(aspect: number, tanHalf: number, cx: number, cy: number, cz: number, fx: number, fy: number, fz: number): void {
    if (aspect !== this.currents.aspect) this.currents = new Currents(aspect);
    const next = computeSpeckTile(aspect, tanHalf, this.base, this.capacity);
    if (next.tileX === this.tileX && next.tileY === this.tileY) return;
    this.tileX = next.tileX;
    this.tileY = next.tileY;
    this.count = next.count;
    (this.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = this.count;
    if (this.ready) this.scatter(cx, cy, cz, fx, fy, fz);
  }

  /** Strews the specks through the water around the view, at random. */
  private scatter(cx: number, cy: number, cz: number, fx: number, fy: number, fz: number): void {
    scatterSpecks(
      this.count, this.tileX, this.tileY, cx, cy, cz, fx, fy, fz,
      this.pos, this.rot, this.spin, this.stageX, this.traits.tumble, this.rand, this.gauss,
    );
  }
}
