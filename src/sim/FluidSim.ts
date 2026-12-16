// GPU FLIP water solver for a glass sphere with a flowing sand bed.
// See docs/architecture.md for the method; kernels live in ./shaders and helpers in ./fluid.

import type { GlobeConfig, LightConfig, SimConfig } from '../config';
import { KOI_FIELD } from '../fish/koiWGSL';
import { CLOWN_FIELD, CLOWN_FISH } from '../fish/clownWGSL';
import type { KoiSense } from '../fish/Koi';
import type { KelpForest } from '../kelp/KelpForest';
import { KELP_GRID, KELP_SHADE_GRID } from '../kelp/kelpShared';
import type { Reef } from '../reef/Reef';
import { BODY_VERTS } from '../reef/anemone';
import { FISH_POINTS, MAX_FISH, REEF_GRID } from '../reef/reefShared';
import { Foam, FOAM_CTRL_QUEUE } from './Foam';
import { Splash } from './Splash';
import { hasRayTracing } from '../rt/rt';
import { RtScene } from '../rt/RtScene';
import { BLUR_RUN } from './fluid/blur';
import { createSimKernels, particleBuffers, type Kernel } from './fluid/kernels';
import {
  PARAMS_SIZE,
  PARTICLE_FLOATS,
  PROBES,
  SORT_BLOCK,
  SURFACE_ISO,
  writeSimParams,
  type Rotation,
  type Vec3,
} from './fluid/params';
import { GpuProfiler } from './fluid/profiler';
import { computeSeedPlan, fillHeight, seedSubdivisions, type SeedDomain, type SeedPlan } from './fluid/seed';

export { fillHeight, PARTICLE_FLOATS, PROBES, SURFACE_ISO, type Rotation, type Vec3 };

type Dispatch = [number, number, number];
const IDENTITY: Rotation = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** Readback: stats (16 B), probe samples, water centroid (16 B), the ray tracing regions' counts
 *  (16 B). */
const READBACK_RT = 16 + PROBES * 32 + 16;
const READBACK_SIZE = READBACK_RT + 16;
/** The pressure solve's tiles' y and z (common.wgsl: PRESSURE_TILE_Y, PRESSURE_TILE_Z). */
const PRESSURE_TILE = [8, 4];
/** The particles are sorted again once the fastest may have gone this many cells. */
const SORT_DRIFT = 1;

export class FluidSim {
  readonly device: GPUDevice;
  readonly cfg: SimConfig;
  /** Fluid domain radius (inner glass surface). */
  readonly radius: number;
  readonly n: number;
  readonly s: number;
  readonly faceCount: number;
  readonly cellCount: number;
  /** Half the edge of the cubic simulation domain, centred on the globe. */
  readonly halfSize: number;
  readonly h: number;
  readonly renderN: number;
  readonly renderVoxel: number;
  /** 3D texture, r16float (rgba16float where the device can't write that): r = smoothed water
   *  density (~1 inside, 0 in air). (The renderer's march leans on its fetches: texels a quarter
   *  the size drew a shaking globe 10% faster.) */
  readonly densityTexture: GPUTexture;
  /** Sand bed: rgba16float height field (columns along gravity) over the disc x^2 + z^2 < R^2;
   *  r = signed thickness above the glass (negative beyond the rim). */
  readonly sandTexture: GPUTexture;
  /** Sun irradiance on the sand surface (rgb), same map as the sand: the caustics. */
  readonly causticTexture: GPUTexture;
  /** Light-shaft volume over [-R, R]^3: r = fluence of sunlight in the water (~1 unfocused). */
  readonly lightTexture: GPUTexture;
  readonly lightN: number;
  /** Motes (fine suspended particles), binned for ray tracing: a (G*(K+1)) x G x G grid of
   *  rgba32float texels, per cell K mote positions (w: size) then the count. */
  readonly moteTexture: GPUTexture;
  readonly moteN: number;
  readonly moteCount: number;
  static readonly MOTE_K = 4;
  /** Dev profiling: passes to skip ('frame': shift/probes/motes, 'caustics'). */
  devSkip: string[] = [];
  /** The koi's pose (written by Koi.ts), for its shadow; set before init(). */
  koiPose: GPUTexture | null = null;
  /** Whether the koi is in the water (its shape is baked each frame only then). */
  koiVisible = true;
  /** The koi's shape baked over the box round it, every frame (koi_bake.wgsl): rgba16float,
   *  x = distance, y = fin, z = nearest spine segment. */
  readonly koiField: GPUTexture;
  /** The clownfish's poses (written by Clownfish.ts; a row each), set before init(); and their
   *  shapes baked likewise, every frame while the reef is in (clown_bake.wgsl), stacked along z. */
  clownPose: GPUTexture | null = null;
  readonly clownField: GPUTexture;
  readonly sandN: number;
  readonly causticN: number;
  readonly outerRadius: number;
  readonly light: LightConfig;
  private readonly sandSampler: GPUSampler;
  private readonly densitySampler: GPUSampler;

  particleCount = 0;
  /** Largest particle speed seen on the GPU, read back asynchronously (units/s). */
  maxSpeed = 0;
  /** The water around the koi (probe samples and the water's centre), read back
   *  asynchronously; null until the first readback arrives. */
  koiSense: KoiSense | null = null;
  /** Water level at rest (it depends on how much water the globe holds: setFill). */
  restLevel: number;
  /** Fraction of the sphere (sand included) under the water line at rest. */
  fill: number;
  lastSubsteps = 0;
  /** The kelp forest (simulated with the water, and built for the renderer, while active);
   *  set before init(). */
  kelp: KelpForest | null = null;
  /** The reef's anemone (likewise); set before init(). */
  reef: Reef | null = null;
  /** Where the device has hardware ray tracing: the scene the renderer traces (where its water
   *  march may meet the water's surface or the bed), made in init() and rebuilt every frame. */
  rt: RtScene | null = null;
  /** The glass, whose meniscus (render/meniscus.ts) the scene for the hardware allows for as the
   *  renderer does; set before init(). */
  glass: GlobeConfig | null = null;
  /** The water's own motion when the globe is left alone (src/sim/IdleWater.ts): amplitudes of
   *  a slowly changing body force below the water line (see grid_update.wgsl), or null for
   *  none. */
  currents: readonly [number, number, number, number] | null = null;
  /** The reef rock is part of the bed (src/reef/rock.ts): the water, the sand and the light meet
   *  it. Set before init() or startOver(). */
  rock = false;
  /** How clear the water is (its absorption times this, for the light on its way down). */
  clarity = 1;
  /** The water's colour: its absorption of red, green and blue, each against the usual water's
   *  (catalog.ts waterColour). */
  waterColour: readonly [number, number, number] = [1, 1, 1];
  /** The sea foam globe's white water (Foam.ts): bubbles and foam where the water churns. */
  readonly whitewater: Foam;
  /** Whether the water froths (the sea foam globe): its white water runs, and the water sheds
   *  it. */
  foaming = false;
  /** Every globe's splash (Splash.ts): clear bubbles, spray and drops on the glass. */
  readonly splash: Splash;
  /** Whether the splash runs, and the water sheds it (dev: ?splash=0, none). */
  splashing = new URLSearchParams(location.search).get('splash') !== '0';
  /** Dev: GPU time per pass (ms, smoothed), when profiling is on. */
  readonly gpuTimes: Record<string, number>;
  private readonly profiler: GpuProfiler;
  /** Particles the buffers have room for (the most water any globe holds). */
  private capacity = 0;
  /** Which set of particle buffers holds the particles now (the sort moves them to the other). */
  private cur = 0;
  /** Whether the particles are sorted (sort.wgsl): not when new water is seeded, until its first
   *  substep has run. */
  private sorted = false;
  /** How far the fastest particle may have gone since the particles were last sorted. */
  private drift = 0;
  /** Each globe's water as it is seeded (computeSeedPlan), by its fill and bed: worked out once,
   *  so a globe coming in (startOver) costs the CPU next to nothing. */
  private readonly plans = new Map<string, SeedPlan>();

  private readonly paramsBuffer: GPUBuffer;
  private readonly paramsData = new ArrayBuffer(PARAMS_SIZE);
  private readonly pf = new Float32Array(this.paramsData);
  private readonly pu = new Uint32Array(this.paramsData);
  private buffers: Record<string, GPUBuffer> = {};
  private kernels: Record<string, Kernel> = {};
  private emptyShadeTex: GPUTexture | null = null;
  private staging: { buffer: GPUBuffer; busy: boolean; time: number }[] = [];
  private pendingReadback: { buffer: GPUBuffer; busy: boolean; time: number } | null = null;
  private prevDt = 0;
  private frameIndex = 0;
  private time = 0;
  /** Seconds of water simulated so far (time can run ahead of it, when frames are long). */
  private simulated = 0;
  /** Globe orientation at the previous frame (column-major), to carry the sand round. */
  private prevRotation = new Float32Array(IDENTITY as ArrayLike<number>);
  /** And now (the reef rock turns with it). */
  private readonly globeRotation = new Float32Array(IDENTITY as ArrayLike<number>);
  private readonly back = new Float32Array(9);

  constructor(device: GPUDevice, cfg: SimConfig, radius: number, outerRadius: number, light: LightConfig) {
    this.device = device;
    this.cfg = cfg;
    this.radius = radius;
    this.outerRadius = outerRadius;
    this.light = light;
    this.profiler = new GpuProfiler(device);
    this.gpuTimes = this.profiler.gpuTimes;
    this.n = cfg.gridRes;
    this.s = this.n + 1;
    this.faceCount = this.s ** 3;
    this.cellCount = this.n ** 3;
    this.halfSize = (radius * this.n) / (this.n - 4); // two cells of margin per side
    this.h = (2 * this.halfSize) / this.n;
    this.renderN = this.n * cfg.renderScale;
    this.renderVoxel = (2 * this.halfSize) / this.renderN;
    this.fill = cfg.fillFraction;
    this.restLevel = -radius + fillHeight(radius, this.fill);
    this.whitewater = new Foam(device, radius, cfg.gravity, this.h, cfg.particlesPerCell);
    this.splash = new Splash(device, radius, cfg.gravity, this.whitewater.share);

    this.paramsBuffer = device.createBuffer({
      label: 'sim params',
      size: PARAMS_SIZE,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.densityTexture = device.createTexture({
      label: 'water density',
      dimension: '3d',
      size: [this.renderN, this.renderN, this.renderN],
      format: device.features.has('texture-formats-tier1') ? 'r16float' : 'rgba16float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.sandN = cfg.sandResolution;
    this.causticN = cfg.causticResolution;
    this.sandTexture = device.createTexture({
      label: 'sand thickness',
      size: [this.sandN, this.sandN],
      format: 'rgba16float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.causticTexture = device.createTexture({
      label: 'sand caustics',
      size: [this.causticN, this.causticN],
      format: 'rgba16float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.lightN = cfg.lightResolution;
    this.lightTexture = device.createTexture({
      label: 'light shafts',
      dimension: '3d',
      size: [this.lightN, this.lightN, this.lightN],
      format: 'rgba16float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.koiField = device.createTexture({
      label: 'koi shape',
      dimension: '3d',
      size: [...KOI_FIELD],
      format: 'rgba16float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.clownField = device.createTexture({
      label: 'clownfish shapes',
      dimension: '3d',
      size: [CLOWN_FIELD[0], CLOWN_FIELD[1], CLOWN_FIELD[2] * CLOWN_FISH],
      format: 'rgba16float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.moteN = cfg.moteGrid;
    this.moteCount = cfg.motes;
    this.moteTexture = device.createTexture({
      label: 'motes',
      dimension: '3d',
      size: [this.moteN * (FluidSim.MOTE_K + 1), this.moteN, this.moteN],
      format: 'rgba32float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.densitySampler = device.createSampler({
      label: 'density',
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
      addressModeW: 'clamp-to-edge',
    });
    this.sandSampler = device.createSampler({
      label: 'sand',
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });
  }

  /** Where to sample the water for the koi this frame (KOI_PROBES points, xyz + pad). */
  setKoiProbes(points: Float32Array): void {
    this.device.queue.writeBuffer(this.buffers.probePos, 0, points);
  }

  /** The same for other creatures: points (xyz + pad) from probe `first` on (their samples come
   *  back in koiSense.probes and .sand at the same places). */
  setProbes(first: number, points: Float32Array): void {
    this.device.queue.writeBuffer(this.buffers.probePos, first * 16, points);
  }

  /** Min corner of the simulation domain in the globe's (translating) frame. */
  get origin(): Vec3 {
    return [-this.halfSize, -this.halfSize, -this.halfSize];
  }

  /** maxFill: the most water any globe will hold (setFill), so the buffers have room for it.
   *  seeds: each globe's water (its fill, and whether the reef's rock is in it), its seeding
   *  worked out now rather than when the globe comes in. */
  async init(maxFill = this.fill, seeds: { fill: number; rock: boolean }[] = []): Promise<void> {
    const plan = this.seedPlan(this.fill, this.rock);
    this.particleCount = plan.count;
    // (Room for the most water any globe holds, with no rock taking up any of it.)
    this.capacity = Math.max(this.particleCount, this.seedPlan(Math.max(maxFill, this.fill), false).count);
    for (const s of seeds) this.seedPlan(s.fill, s.rock);
    this.createBuffers(plan);
    if (hasRayTracing(this.device) && this.glass) {
      this.rt = new RtScene(this.device, this.renderN);
    }

    this.device.pushErrorScope('validation');
    this.kernels = await createSimKernels({
      device: this.device,
      cfg: this.cfg,
      light: this.light,
      glass: this.glass,
      paramsBuffer: this.paramsBuffer,
      buffers: this.buffers,
      densityTexture: this.densityTexture,
      densitySampler: this.densitySampler,
      sandTexture: this.sandTexture,
      sandSampler: this.sandSampler,
      lightTexture: this.lightTexture,
      causticTexture: this.causticTexture,
      moteTexture: this.moteTexture,
      koiPose: this.koiPose!,
      koiField: this.koiField,
      clownPose: this.clownPose,
      clownField: this.clownField,
      whitewater: this.whitewater,
      kelp: this.kelp,
      reef: this.reef,
      rt: this.rt,
      kelpShadeView: () => this.kelpShadeView(),
    });
    await this.whitewater.init(this.paramsBuffer, this.buffers.velTmp, this.buffers.velOld, this.buffers.field, this.sandTexture.createView(), this.sandSampler);
    if (this.glass) this.splash.capillaryLength = this.glass.capillaryLength;
    await this.splash.init(this.paramsBuffer, this.buffers.velTmp, this.buffers.velOld, this.buffers.field, this.sandTexture.createView(), this.sandSampler, this.whitewater.queue, this.whitewater.ctrl);

    this.writeParams(1 / 120, [0, -this.cfg.gravity, 0], [0, 0, 0], IDENTITY, 1);
    const enc = this.device.createCommandEncoder({ label: 'sim init' });
    this.encodeSeed(enc, plan);
    const pass = enc.beginComputePass({ label: 'container geometry' });
    this.run(pass, 'rockBed', this.sandGroups());
    pass.end();
    enc.copyBufferToBuffer(this.buffers.rockTop, 0, this.buffers.rockPrev, 0, this.buffers.rockTop.size);
    const bed = enc.beginComputePass({ label: 'container geometry' });
    this.run(bed, 'sandSurface', this.sandGroups()); // publish the initial bed
    this.run(bed, 'sandExtend', this.sandGroups());
    this.run(bed, 'solidFaces', this.faceGroups());
    this.run(bed, 'initCells', this.cellGroups());
    bed.end();
    this.encodeDensity(enc);
    this.device.queue.submit([enc.finish()]);

    const error = await this.device.popErrorScope();
    if (error) throw new Error(`Fluid solver setup failed: ${error.message}`);
  }

  /** Another globe coming in, holding this much water (and with the reef rock or not): the water
   *  starts over at its line, level and still, over a bed at rest. rotation: the globe's
   *  orientation as it comes in (the bed is laid in it, and the next step carries it on from
   *  there, not from the last globe's). */
  startOver(fraction: number, rock = false, rotation: Rotation = this.globeRotation): void {
    this.fill = fraction;
    this.rock = rock;
    this.restLevel = -this.radius + fillHeight(this.radius, fraction);
    const m = Array.from({ length: 9 }, (_, k) => rotation[k]);
    this.prevRotation.set(m);
    this.globeRotation.set(m);
    this.pf.set([m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0], 80);
    this.restart();
  }

  /** The water level and still again over a bed at rest, its motes spread through it. The bed
   *  and the water's surface (the density field) are rebuilt from them at once: the next
   *  pressure solve takes its free surface from the field, and the last water's, mid-slosh,
   *  would fling the new water about. */
  restart(): void {
    const plan = this.seedPlan(this.fill, this.rock);
    this.particleCount = Math.min(plan.count, this.capacity);
    const q = this.device.queue;
    const b = this.buffers;
    this.cur = 0;
    this.sorted = false;
    this.drift = 0;
    q.writeBuffer(b.sandT, 0, plan.sand);
    q.writeBuffer(b.motes, 0, plan.motes);
    // (The kernels below see the new count and the rock; the next step writes the rest.)
    this.pu[3] = this.particleCount;
    this.pf[76] = this.rock ? 1 : 0;
    this.pf[78] = this.rock ? 1 : 0;
    q.writeBuffer(this.paramsBuffer, 0, this.paramsData);
    const enc = this.device.createCommandEncoder({ label: 'sim restart' });
    this.encodeSeed(enc, plan);
    enc.clearBuffer(b.vel);
    enc.clearBuffer(b.affine);
    enc.clearBuffer(b.psi);
    enc.clearBuffer(b.causticPrev);
    enc.clearBuffer(b.lightPrev);
    this.whitewater.clear(enc);
    this.splash.clear(enc);
    const rock = enc.beginComputePass({ label: 'container geometry' });
    this.run(rock, 'rockBed', this.sandGroups());
    rock.end();
    enc.copyBufferToBuffer(b.rockTop, 0, b.rockPrev, 0, b.rockTop.size);
    const pass = enc.beginComputePass({ label: 'container geometry' });
    this.run(pass, 'sandSurface', this.sandGroups());
    this.run(pass, 'sandExtend', this.sandGroups());
    this.run(pass, 'solidFaces', this.faceGroups());
    this.run(pass, 'initCells', this.cellGroups());
    pass.end();
    this.encodeDensity(enc);
    q.submit([enc.finish()]);
    this.prevDt = 0;
    this.maxSpeed = 0;
  }

  /**
   * Lets freshly seeded water come to rest before the first frame: the lattice start
   * otherwise sends a few faint ripples and stray droplets across the surface. (Once, after
   * init: main.ts builds the renderer's pipelines meanwhile.)
   */
  async settle(seconds = 2.5): Promise<void> {
    const dt = 1 / 60;
    const still: Vec3 = [0, 0, 0];
    const gravity: Vec3 = [0, -this.cfg.gravity, 0];
    for (let t = 0; t < seconds; t += dt) {
      this.step(dt, gravity, still, IDENTITY, 8);
      await this.device.queue.onSubmittedWorkDone();
    }
    this.maxSpeed = 0;
  }

  /**
   * Advances the water by one frame.
   * @param bodyAccel gravity minus the container's acceleration, world units/s^2
   * @param omega container angular velocity, rad/s
   * @param rotation the globe's orientation (column-major 3x3); the sand turns with it
   * @param extraDamping additional damping rate, 1/s (used while settling at start-up)
   */
  step(frameDt: number, bodyAccel: Vec3, omega: Vec3, rotation: Rotation, extraDamping = 0): void {
    // (All of the frame, however long: the water keeps real time, and a slow frame takes more or
    // longer substeps.)
    const dt = frameDt;
    if (!(dt > 0)) return;
    const cfg = this.cfg;

    // Substeps: as many as the max substep length and a CFL estimate (built from the last
    // measured speed plus what the body force can add this frame) ask, but no shorter than
    // minSubstepDt, and never more than maxSubsteps: a slow frame takes longer substeps, not more
    // of them (more would make the next frame slower still). (Rounded down: to the nearest, a frame
    // a little over two substeps' worth took three shorter ones, and the next frame, slower, three
    // again: mid-shake, two frames in three.)
    const speed = this.maxSpeed + Math.hypot(bodyAccel[0], bodyAccel[1], bodyAccel[2]) * dt;
    const want = Math.max(cfg.minSubsteps, Math.ceil((speed * dt) / cfg.stepReach));
    const steps = Math.min(
      cfg.maxSubsteps,
      Math.max(Math.ceil(dt / cfg.maxSubstepDt), Math.min(want, Math.max(1, Math.floor(dt / cfg.minSubstepDt + 1e-6)))),
    );
    const sdt = dt / steps;
    this.lastSubsteps = steps;
    this.frameIndex = (this.frameIndex + 1) % 16777216;
    this.time = (this.time + frameDt) % 10000;
    this.simulated += dt;

    // Rotation carrying this frame's positions back to the previous frame's: R_prev * R_now^T.
    const pr = this.prevRotation;
    for (let c = 0; c < 3; c++) {
      for (let r = 0; r < 3; r++) {
        let v = 0;
        for (let k = 0; k < 3; k++) v += pr[k * 3 + r] * rotation[k * 3 + c];
        this.back[c * 3 + r] = v;
      }
    }
    this.prevRotation.set(Array.from({ length: 9 }, (_, k) => rotation[k]));
    this.globeRotation.set(Array.from({ length: 9 }, (_, k) => rotation[k]));

    const b = this.buffers;
    const pg = this.particleGroups();
    const fg = this.faceGroups();
    const cg = this.cellGroups();
    const kelp = this.kelp?.active ? this.kelp : null;
    if (kelp) kelp.update(frameDt, rotation);
    const reef = this.reef?.active ? this.reef : null;

    for (let i = 0; i < steps; i++) {
      this.writeParams(sdt, bodyAccel, omega, this.back, this.prevDt > 0 ? sdt / this.prevDt : 1, extraDamping, dt, (steps - 1 - i) * sdt);
      this.prevDt = sdt;

      const enc = this.device.createCommandEncoder({ label: 'sim substep' });
      enc.clearBuffer(b.accum);
      enc.clearBuffer(b.cellCount);
      if (i === 0) enc.clearBuffer(b.stats);

      if (i === 0) {
        // Once per frame: carry the sand round with the glass, let it creep, then rebuild the
        // container the water sees (glass + sand bed).
        const turned = Math.abs(this.back[0] - 1) + Math.abs(this.back[4] - 1) + Math.abs(this.back[8] - 1) > 1e-9;
        enc.clearBuffer(b.sandSum);
        // (The rock, where the globe's turn has carried it; the sand on it goes round with it.)
        enc.copyBufferToBuffer(b.rockTop, 0, b.rockPrev, 0, b.rockTop.size);
        const geo = this.profiler.beginPass(enc, 'sand + container');
        this.run(geo, 'rockBed', this.sandGroups());
        if (turned) {
          this.run(geo, 'sandRotate', this.sandGroups());
          this.run(geo, 'sandScale', this.sandGroups());
        }
        for (let k = 0; k < cfg.sandSubsteps; k++) {
          this.run(geo, 'sandFlux', this.sandGroups());
          this.run(geo, 'sandApply', this.sandGroups());
        }
        this.run(geo, 'sandSurface', this.sandGroups());
        this.run(geo, 'sandExtend', this.sandGroups());
        this.run(geo, 'solidFaces', fg);
        this.run(geo, 'initCells', cg);
        geo.end();
      }

      // (cellPrep flags the pressure solve's tiles that hold water.)
      enc.clearBuffer(b.pressureTiles);
      let pass = this.profiler.beginPass(enc, 'flip substep');
      // (Dev, fine profiling: each stage in a timed pass of its own.)
      const stage = (label: string): void => {
        if (!this.profiler.fine) return;
        pass.end();
        pass = this.profiler.beginPass(enc, label);
      };
      stage('p2g');
      if (this.sorted) {
        const nb = Math.ceil(this.n / SORT_BLOCK);
        this.run(pass, 'p2gBlock', [nb, nb, nb], this.cur);
      } else {
        this.run(pass, 'p2g', pg, this.cur);
      }
      stage('grid update');
      this.run(pass, 'gridUpdate', fg);
      stage('classify');
      this.run(pass, 'cellClassify', cg);
      stage('cell prep');
      this.run(pass, 'cellPrep', cg);
      stage('pressure');
      const rb = this.redBlackGroups();
      for (let it = 0; it < cfg.pressureIterations; it++) {
        this.run(pass, 'pressureRed', rb);
        this.run(pass, 'pressureBlack', rb);
      }
      stage('project');
      this.run(pass, 'project', fg);
      stage('extrapolate');
      this.run(pass, 'extrapolate', fg);
      stage('constrain');
      this.run(pass, 'constrain', fg);
      // The particles sorted by where they now are, for the transfers and the splat to come, once
      // they may have strayed from their blocks by a cell (out of the blocks' regions in p2g.wgsl
      // and splat.wgsl, where they cost several times as much). (g2p takes their keys.)
      this.drift += speed * sdt;
      const sortNow = !this.sorted || this.drift > SORT_DRIFT * this.h;
      stage('g2p');
      this.run(pass, (this.foaming || this.splashing ? 'g2pShed' : 'g2p') + (sortNow ? 'Keys' : ''), pg, this.cur);
      if (sortNow) {
        stage('sort scan');
        const sg = Math.ceil(Math.ceil(this.n / SORT_BLOCK) ** 3 / 256);
        this.run(pass, 'sortScanBlocks', [sg, 1, 1], this.cur);
        this.run(pass, 'sortScanGroups', [1, 1, 1], this.cur);
        this.run(pass, 'sortScanAdd', [sg, 1, 1], this.cur);
        stage('sort scatter');
        this.run(pass, 'sortScatter', pg, this.cur);
        this.cur = 1 - this.cur;
        this.sorted = true;
        this.drift = 0;
      }
      if (kelp) {
        // The kelp, carried by the water's new flow.
        const d = kelp.data;
        this.run(pass, 'kelpPredict', [Math.ceil(d.nodeCount / 64), 1, 1]);
        this.run(pass, 'kelpStipes', [Math.ceil(d.stipeCount / 32), 1, 1]);
        this.run(pass, 'kelpBlades', [Math.ceil(d.bladeCount / 64), 1, 1]);
      }
      if (reef) {
        // The anemone's tentacles, likewise.
        const d = reef.data;
        this.run(pass, 'reefPredict', [Math.ceil(d.nodeCount / 64), 1, 1]);
        this.run(pass, 'reefTentacles', [Math.ceil(d.tentacleCount / 64), 1, 1]);
      }
      pass.end();

      // Rebuild the density field from the new positions: it is both the rendered water and
      // the free surface the next substep's pressure solve sees.
      this.encodeDensity(enc, i === steps - 1);
      if (i === steps - 1 && this.koiVisible) this.encodeKoiBake(enc);
      if (i === steps - 1 && reef && this.clownPose) this.encodeClownBake(enc);
      if (i === steps - 1 && !this.devSkip.includes('frame')) {
        // Once per frame: even out the particles a little (see shift.wgsl), and sample the
        // water for the koi.
        enc.clearBuffer(b.centroidAcc);
        const sp = this.profiler.beginPass(enc, 'shift + probes');
        // (Every other frame, at twice the strength: it is a slow regulariser.)
        if (cfg.particleShift > 0 && this.frameIndex % 2 === 0) this.run(sp, 'shift', this.particleGroups(), this.cur);
        this.run(sp, 'probe', [1, 1, 1]);
        this.run(sp, 'centroid', this.particleGroups(), this.cur);
        sp.end();
        // The motes drift with the water; bin them for the renderer.
        enc.clearBuffer(b.moteCount);
        const mp = this.profiler.beginPass(enc, 'motes');
        const mg = Math.ceil(this.moteCount / 64);
        this.run(mp, 'motesUpdate', [mg, 1, 1]);
        this.run(mp, 'motesGrid', [mg, 1, 1]);
        const cg4 = Math.ceil(this.moteN / 4);
        this.run(mp, 'motesCount', [cg4, cg4, cg4]);
        mp.end();
        // The sea foam globe's bubbles and foam (before the photons, which its foam shades).
        if (this.foaming) this.whitewater.encode(enc, frameDt, this.time, (e, label) => this.profiler.beginPass(e, label));
        // Every globe's splash (it takes its share of the queue after the foam), and the queue
        // emptied for the next frame.
        if (this.splashing) this.splash.encode(enc, frameDt, this.time, (e, label) => this.profiler.beginPass(e, label));
        enc.clearBuffer(this.whitewater.ctrl, FOAM_CTRL_QUEUE * 4, 4);
        if (kelp) this.encodeKelpBuild(enc);
        if (reef) this.encodeReefBuild(enc);
        if (this.rt && !this.devSkip.includes('rt')) {
          // (While the water churns the renderer traces in software, and the regions only tell
          // when to go back to the hardware: then every eighth frame.)
          if (this.rt.tracing || this.frameIndex % 8 === 0) this.encodeRt(enc, !!(kelp || reef));
          else this.rt.current = false;
        }
        if (!this.devSkip.includes('caustics')) this.encodeCaustics(enc);
        this.encodeReadback(enc);
        this.profiler.encode(enc);
      }
      this.device.queue.submit([enc.finish()]);
    }

    this.startReadback();
    this.profiler.startReadback();
  }

  /** Dev: time every compute pass on the GPU (timestamp queries); 'fine', each stage of the
   *  solver's substeps too. */
  setProfiling(on: boolean | 'fine'): void {
    this.profiler.setProfiling(on);
  }

  /** Dev diagnostics: reads solver state back and summarises density and divergence. */
  async debugStats(): Promise<Record<string, number | string>> {
    const d = this.device;
    const read = async (buf: GPUBuffer, size: number): Promise<ArrayBuffer> => {
      const st = d.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      const enc = d.createCommandEncoder();
      enc.copyBufferToBuffer(buf, 0, st, 0, size);
      d.queue.submit([enc.finish()]);
      await st.mapAsync(GPUMapMode.READ);
      const out = st.getMappedRange().slice(0);
      st.unmap();
      st.destroy();
      return out;
    };
    const { n, s, faceCount: F, cellCount: C } = this;
    const b = this.buffers;
    const counts = new Uint32Array(await read(b.cellCount, C * 4));
    const types = new Uint32Array(await read(b.cellType, C * 4));
    const vel = new Float32Array(await read(b.velNew, 3 * F * 4));
    const fw = new Float32Array(await read(b.faceW, 3 * F * 4));
    const pos = new Float32Array(await read(particleBuffers(b, this.cur).pos, this.particleCount * PARTICLE_FLOATS * 4));
    const fi = (i: number, j: number, k: number) => i + s * (j + s * k);
    let fluid = 0, interior = 0, interiorParticles = 0, cut = 0, cutParticles = 0, maxCount = 0;
    let divSq = 0, divMax = 0;
    for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const c = i + n * (j + n * k);
      if (types[c] !== 1) continue;
      fluid++;
      const w = [fw[fi(i, j, k)], fw[fi(i + 1, j, k)], fw[F + fi(i, j, k)], fw[F + fi(i, j + 1, k)], fw[2 * F + fi(i, j, k)], fw[2 * F + fi(i, j, k + 1)]];
      const u = [vel[fi(i, j, k)], vel[fi(i + 1, j, k)], vel[F + fi(i, j, k)], vel[F + fi(i, j + 1, k)], vel[2 * F + fi(i, j, k)], vel[2 * F + fi(i, j, k + 1)]];
      const div = w[1] * u[1] - w[0] * u[0] + w[3] * u[3] - w[2] * u[2] + w[5] * u[5] - w[4] * u[4];
      divSq += div * div;
      divMax = Math.max(divMax, Math.abs(div));
      maxCount = Math.max(maxCount, counts[c]);
      if (w.every((x) => x >= 1)) { interior++; interiorParticles += counts[c]; } else { cut++; cutParticles += counts[c]; }
    }
    let wallBand = 0, minY = 1e9, maxY = -1e9, ySum = 0;
    const band = this.radius - 0.75 * this.h;
    for (let p = 0; p < this.particleCount; p++) {
      const x = pos[PARTICLE_FLOATS * p], y = pos[PARTICLE_FLOATS * p + 1], z = pos[PARTICLE_FLOATS * p + 2];
      if (Math.hypot(x, y, z) > band) wallBand++;
      minY = Math.min(minY, y); maxY = Math.max(maxY, y); ySum += y;
    }
    return {
      particles: this.particleCount,
      fluidCells: fluid,
      interiorCells: interior,
      interiorMeanCount: +(interiorParticles / Math.max(1, interior)).toFixed(3),
      cutCells: cut,
      cutMeanCount: +(cutParticles / Math.max(1, cut)).toFixed(3),
      maxCount,
      divRms: +Math.sqrt(divSq / Math.max(1, fluid)).toExponential(3),
      divMax: +divMax.toExponential(3),
      wallBandFraction: +(wallBand / this.particleCount).toFixed(4),
      meanY: +(ySum / this.particleCount).toFixed(4),
      minY: +minY.toFixed(4),
      maxY: +maxY.toFixed(4),
      substeps: this.lastSubsteps,
      maxSpeed: +this.maxSpeed.toFixed(3),
    };
  }

  // ---------------------------------------------------------------- setup

  private seedDomain(): SeedDomain {
    return {
      cfg: this.cfg,
      n: this.n,
      h: this.h,
      radius: this.radius,
      halfSize: this.halfSize,
      sandN: this.sandN,
      moteCount: this.moteCount,
    };
  }

  private seedPlan(fill: number, rock: boolean): SeedPlan {
    const key = `${fill}|${rock}`;
    const known = this.plans.get(key);
    if (known) return known;
    const plan = computeSeedPlan(this.seedDomain(), fill, rock);
    this.plans.set(key, plan);
    return plan;
  }

  /** New water put in place (init, restart): the plan's columns, then seed.wgsl over them. */
  private encodeSeed(enc: GPUCommandEncoder, plan: SeedPlan): void {
    this.device.queue.writeBuffer(this.buffers.seedColumns, 0, plan.columns);
    const pass = enc.beginComputePass({ label: 'seed water' });
    this.run(pass, 'seedWater', [Math.ceil(plan.columns.length / 2 / 64), 1, 1]);
    pass.end();
  }

  private createBuffers(plan: SeedPlan): void {
    const d = this.device;
    const P = this.capacity;
    const F3 = 3 * this.faceCount;
    const C = this.cellCount;
    const M3 = this.renderN ** 3;
    const STORAGE = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
    const make = (label: string, size: number, usage = STORAGE) =>
      d.createBuffer({ label, size: Math.max(16, size), usage });

    // (The affine velocities only where the particles carry them.)
    const affine = this.cfg.affineStrength > 0 ? P * 48 : 16;
    const blocks = Math.ceil(this.n / SORT_BLOCK) ** 3;
    const pressureTiles = this.redBlackGroups().reduce((a, b) => a * b, 1);
    const sub = seedSubdivisions(this.cfg.particlesPerCell);
    this.buffers = {
      pos: make('particle pos', P * PARTICLE_FLOATS * 4),
      vel: make('particle vel', P * PARTICLE_FLOATS * 4),
      affine: make('particle affine', affine),
      pos2: make('particle pos (sorted)', P * PARTICLE_FLOATS * 4),
      vel2: make('particle vel (sorted)', P * PARTICLE_FLOATS * 4),
      affine2: make('particle affine (sorted)', affine),
      sortSlot: make('particle sort slots', P * 8),
      blockCount: make('sort block counts', blocks * 4),
      // (Then the scan's workgroups' totals: sort.wgsl.)
      blockStart: make('sort block starts', (blocks + 1 + Math.ceil(blocks / 256)) * 4),
      accum: make('p2g accum', F3 * 8),
      cellCount: make('cell count', C * 4),
      cellRho: make('cell density', C * 4),
      velNew: make('grid vel', F3 * 4),
      velOld: make('grid vel old', F3 * 4),
      velTmp: make('grid vel tmp', F3 * 4),
      valid: make('face valid', F3 * 4),
      faceW: make('face weights', F3 * 4),
      cellFaceW: make('cell face weights', C * 8),
      cellType: make('cell type', C * 4),
      psi: make('pressure', C * 4),
      rhs: make('pressure rhs', C * 8),
      pressureTiles: make('pressure tiles', pressureTiles * 4),
      stats: make('stats', 16),
      dens: make('density accum', M3 * 4),
      field: make('density field', M3 * 4),
      sandT: make('sand thickness', this.sandN * this.sandN * 4),
      sandT2: make('sand thickness (rotated)', this.sandN * this.sandN * 4),
      sandSum: make('sand totals', 16),
      sandOut: make('sand flux', this.sandN * this.sandN * 32),
      sandS: make('sand surface', this.sandN * this.sandN * 4),
      rockTop: make('rock top', this.sandN * this.sandN * 4),
      rockPrev: make('rock top before', this.sandN * this.sandN * 4),
      sandRest: make('sand at rest', this.sandN * this.sandN * 4),
      causticAcc: make('caustic photons', this.causticN * this.causticN * 12),
      causticPrev: make('caustic history', this.causticN * this.causticN * 16),
      probePos: make('probes', PROBES * 16, STORAGE | GPUBufferUsage.COPY_DST),
      probeOut: make('probe samples', PROBES * 32),
      centroidAcc: make('water centroid', 16),
      lightAcc: make('light photons', this.lightN ** 3 * 4),
      motes: make('motes', this.moteCount * 16),
      seedColumns: make('seed columns', (this.n * sub) ** 2 * 8),
      moteCount: make('mote counts', this.moteN ** 3 * 4),
      lightPrev: make('light history', this.lightN ** 3 * 4),
    };
    d.queue.writeBuffer(this.buffers.motes, 0, plan.motes);
    d.queue.writeBuffer(this.buffers.sandT, 0, plan.sand);

    this.staging = Array.from({ length: 3 }, (_, i) => ({
      buffer: d.createBuffer({
        label: `stats readback ${i}`,
        size: READBACK_SIZE,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      }),
      busy: false,
      time: 0,
    }));
  }

  /** What the photon tracer reads for the kelp's shadow (a 1-voxel stand-in without a forest). */
  private kelpShadeView(): GPUTextureView {
    if (this.kelp) return this.kelp.shadeTexture.createView();
    this.emptyShadeTex ??= this.device.createTexture({
      label: 'no kelp',
      dimension: '3d',
      size: [1, 1, 1],
      format: 'rgba16float',
      usage: GPUTextureUsage.TEXTURE_BINDING,
    });
    return this.emptyShadeTex.createView();
  }

  // ---------------------------------------------------------------- per frame

  private writeParams(
    dt: number,
    accel: Vec3,
    omega: Vec3,
    rotation: Rotation,
    warmScale: number,
    extraDamping = 0,
    frameDt = dt,
    /** The frame's time left after this substep (s). */
    left = 0,
  ): void {
    const ww = this.whitewater;
    const sp = this.splash;
    writeSimParams(
      this.pf,
      this.pu,
      {
        cfg: this.cfg,
        light: this.light,
        n: this.n,
        s: this.s,
        faceCount: this.faceCount,
        particleCount: this.particleCount,
        origin: this.origin,
        h: this.h,
        radius: this.radius,
        outerRadius: this.outerRadius,
        renderN: this.renderN,
        renderVoxel: this.renderVoxel,
        sandN: this.sandN,
        causticN: this.causticN,
        lightN: this.lightN,
        moteN: this.moteN,
        frameIndex: this.frameIndex,
        time: this.time,
        restLevel: this.restLevel,
        currents: this.currents,
        creaturesActive: !!(this.kelp?.active || this.reef?.active),
        rock: this.rock,
        clarity: this.clarity,
        waterColour: this.waterColour,
        globeRotation: this.globeRotation,
        foaming: this.foaming,
        foamRate: ww.foamRate,
        bubbleRate: ww.bubbleRate,
        foamM: ww.m,
        splashing: this.splashing,
        splashBubbleRate: sp.bubbleRate,
        splashSprayRate: sp.sprayRate,
      },
      dt,
      accel,
      omega,
      rotation,
      warmScale,
      extraDamping,
      frameDt,
      left,
    );
    this.device.queue.writeBuffer(this.paramsBuffer, 0, this.paramsData);
  }

  /** texture: into the 3D texture too (a frame's last substep, and new water). */
  private encodeDensity(enc: GPUCommandEncoder, texture = true): void {
    enc.clearBuffer(this.buffers.dens);
    let pass = this.profiler.beginPass(enc, 'density field');
    // (By blocks once the particles are sorted: splat.wgsl's arrays are sized for renderScale 2.)
    if (this.sorted && this.cfg.renderScale === 2) {
      const nb = Math.ceil(this.n / SORT_BLOCK);
      this.run(pass, 'splatBlock', [nb, nb, nb], this.cur);
    } else {
      this.run(pass, 'splat', this.particleGroups(), this.cur);
    }
    if (this.profiler.fine) {
      pass.end();
      pass = this.profiler.beginPass(enc, 'density blur');
    }
    const m = this.renderN;
    this.run(pass, texture ? 'blurTex' : 'blur', [Math.ceil(m / 16), Math.ceil(m / 16), Math.ceil(m / BLUR_RUN)]);
    pass.end();
  }

  /** The koi's shape into its field (from its pose, written by Koi.ts before this frame's
   *  step). */
  private encodeKoiBake(enc: GPUCommandEncoder): void {
    const pass = this.profiler.beginPass(enc, 'koi bake');
    this.run(pass, 'koiBake', [KOI_FIELD[0] / 4, KOI_FIELD[1] / 4, KOI_FIELD[2] / 4]);
    pass.end();
  }

  /** The clownfish's shapes into their fields (from their poses, written before this frame's
   *  step). */
  private encodeClownBake(enc: GPUCommandEncoder): void {
    const pass = this.profiler.beginPass(enc, 'clownfish bake');
    this.run(pass, 'clownBake', [CLOWN_FIELD[0] / 4, CLOWN_FIELD[1] / 4, (CLOWN_FIELD[2] * CLOWN_FISH) / 4]);
    pass.end();
  }

  /** The kelp's shape for the renderer (its primitives, listed by grid cell) and its shadow for
   *  the photon tracer. */
  private encodeKelpBuild(enc: GPUCommandEncoder): void {
    const k = this.kelp!;
    const kb = k.buffers;
    enc.clearBuffer(kb.cellCount);
    enc.clearBuffer(kb.refTotal);
    enc.clearBuffer(kb.shadeAcc);
    const pass = this.profiler.beginPass(enc, 'kelp build');
    const pg: Dispatch = [Math.ceil(k.data.primCount / 64), 1, 1];
    this.run(pass, 'kelpPrims', pg);
    const cg = KELP_GRID / 4;
    this.run(pass, 'kelpAlloc', [cg, cg, cg]);
    this.run(pass, 'kelpFill', pg);
    const sg = KELP_SHADE_GRID / 4;
    this.run(pass, 'kelpShade', [sg, sg, sg]);
    pass.end();
  }

  /** The anemone's shape for the renderer (its primitives, listed by grid cell) and its shadow,
   *  and the clownfish's, for the photon tracer. */
  private encodeReefBuild(enc: GPUCommandEncoder): void {
    const r = this.reef!;
    const rb = r.buffers;
    enc.clearBuffer(rb.cellCount);
    enc.clearBuffer(rb.refTotal);
    enc.clearBuffer(rb.shadeAcc);
    const pass = this.profiler.beginPass(enc, 'reef build');
    this.run(pass, 'reefVerts', [Math.ceil((BODY_VERTS + MAX_FISH * (FISH_POINTS - 1)) / 64), 1, 1]);
    const pg: Dispatch = [Math.ceil(r.data.primCount / 64), 1, 1];
    this.run(pass, 'reefPrims', pg);
    const cg = REEF_GRID / 4;
    this.run(pass, 'reefAlloc', [cg, cg, cg]);
    this.run(pass, 'reefFill', pg);
    const sg = r.shadeTexture.width / 4;
    this.run(pass, 'reefShade', [sg, sg, sg]);
    pass.end();
  }

  /** The scene for the ray tracing hardware (rt/RtScene.ts), from this frame's water and bed: the
   *  regions' faces, and the structures over them. edges: the globe shown has an edge pass (the
   *  kelp's and the reef's). */
  private encodeRt(enc: GPUCommandEncoder, edges: boolean): void {
    const rt = this.rt!;
    rt.writeParams(edges);
    const pass = this.profiler.beginPass(enc, 'rt regions');
    const nb = this.renderN / rt.brick;
    this.run(pass, 'rtColumns', [Math.ceil(nb / 8), Math.ceil(nb / 8), 1]);
    const g = Math.ceil(nb / 4);
    this.run(pass, 'rtFlags', [g, g, g]);
    this.run(pass, 'rtFaces', [g, g, g]);
    this.run(pass, 'rtFacesTail', [Math.ceil(rt.regions.capacity / 64), 1, 1]);
    this.run(pass, 'rtFacesEnd', [1, 1, 1]);
    pass.end();
    rt.encodeBuilds(enc);
  }

  /** Sun photons through glass and the final water surface of the frame, onto the sand. */
  private encodeCaustics(enc: GPUCommandEncoder): void {
    enc.clearBuffer(this.buffers.causticAcc);
    enc.clearBuffer(this.buffers.lightAcc);
    const pass = this.profiler.beginPass(enc, 'photons');
    const rays = Math.ceil(this.light.causticRays / 16);
    this.run(pass, 'caustics', [rays, rays, 1]);
    const cg = Math.ceil(this.causticN / 16);
    this.run(pass, 'causticResolve', [cg, cg, 1]);
    const lg = Math.ceil(this.lightN / 4);
    this.run(pass, 'lightResolve', [lg, lg, lg]);
    pass.end();
  }

  private encodeReadback(enc: GPUCommandEncoder): void {
    const slot = this.staging.find((s) => !s.busy);
    if (!slot) return;
    slot.busy = true;
    slot.time = this.simulated;
    enc.copyBufferToBuffer(this.buffers.stats, 0, slot.buffer, 0, 16);
    enc.copyBufferToBuffer(this.buffers.probeOut, 0, slot.buffer, 16, PROBES * 32);
    enc.copyBufferToBuffer(this.buffers.centroidAcc, 0, slot.buffer, 16 + PROBES * 32, 16);
    if (this.rt) enc.copyBufferToBuffer(this.rt.regions.counts, 0, slot.buffer, READBACK_RT, 16);
    this.pendingReadback = slot;
  }

  private startReadback(): void {
    const slot = this.pendingReadback;
    if (!slot) return;
    this.pendingReadback = null;
    slot.buffer
      .mapAsync(GPUMapMode.READ)
      .then(() => {
        const all = slot.buffer.getMappedRange(0, READBACK_SIZE);
        const maxSq = new Float32Array(all, 0, 4)[0];
        this.maxSpeed = Math.sqrt(Math.max(0, maxSq));
        const pr = new Float32Array(all, 16, PROBES * 8);
        const probes = new Float32Array(PROBES * 4);
        const sandH = new Float32Array(PROBES);
        for (let k = 0; k < PROBES; k++) {
          probes.set(pr.subarray(8 * k, 8 * k + 4), 4 * k);
          sandH[k] = pr[8 * k + 4];
        }
        const ca = new Int32Array(all, 16 + PROBES * 32, 4);
        const count = Math.max(1, ca[3]);
        this.koiSense = { probes, sand: sandH, centroid: [ca[0] / 256 / count, ca[1] / 256 / count, ca[2] / 256 / count], time: slot.time };
        // (counts[2]: the frame's whole count, rt_regions.wgsl.)
        this.rt?.observe(new Uint32Array(all, READBACK_RT, 4)[2]);
        slot.buffer.unmap();
        slot.busy = false;
      })
      .catch(() => {
        slot.busy = false;
      });
  }

  private run(pass: GPUComputePassEncoder, name: string, groups: Dispatch, set = 0): void {
    const k = this.kernels[name];
    pass.setPipeline(k.pipeline);
    pass.setBindGroup(0, k.bindGroups[set]);
    pass.dispatchWorkgroups(groups[0], groups[1], groups[2]);
  }

  /** The pressure solve's workgroups: a tile of 16 x PRESSURE_TILE_Y x PRESSURE_TILE_Z cells each
   *  (pressure.wgsl). */
  private redBlackGroups(): Dispatch {
    const n = this.n;
    return [Math.ceil(n / 16), Math.ceil(n / PRESSURE_TILE[0]), Math.ceil(n / PRESSURE_TILE[1])];
  }

  private particleGroups(): Dispatch {
    const groups = Math.ceil(this.particleCount / 256);
    const x = Math.min(groups, 65535);
    return [x, Math.ceil(groups / x), 1];
  }

  private faceGroups(): Dispatch {
    const s = this.s;
    return [Math.ceil(s / 8), Math.ceil(s / 8), Math.ceil((3 * s) / 4)];
  }

  private cellGroups(): Dispatch {
    const n = this.n;
    return [Math.ceil(n / 8), Math.ceil(n / 8), Math.ceil(n / 4)];
  }

  private sandGroups(): Dispatch {
    return [Math.ceil(this.sandN / 16), Math.ceil(this.sandN / 16), 1];
  }
}
