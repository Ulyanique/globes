// GPU FLIP water solver for a glass sphere with a flowing sand bed.
// See docs/architecture.md for the method; kernels live in ./shaders and helpers in ./fluid.

import type { GlobeConfig, LightConfig, SimConfig } from '../config';
import type { KoiSense } from '../fish/Koi';
import type { KelpForest } from '../kelp/KelpForest';
import type { Reef } from '../reef/Reef';
import type { RtScene } from '../rt/RtScene';
import { Foam } from './Foam';
import { Splash } from './Splash';
import { READBACK_SLOTS, type StagingSlot } from './fluid/buffers';
import { computeFluidGridDims } from './fluid/frame';
import type { Kernel } from './fluid/kernels';
import { PARAMS_SIZE, PARTICLE_FLOATS, PROBES, SURFACE_ISO, type Rotation, type Vec3 } from './fluid/params';
import { GpuProfiler } from './fluid/profiler';
import { fillHeight, type SeedPlan } from './fluid/seed';
import {
  debugFluidSimStats,
  initFluidSim,
  restartFluidSim,
  startOverFluidSim,
  stepFluidSim,
  type FluidSimState,
} from './fluid/simRuntime';
import { createSimTextures } from './fluid/textures';

export { fillHeight, PARTICLE_FLOATS, PROBES, SURFACE_ISO, type Rotation, type Vec3 };

const IDENTITY: Rotation = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export class FluidSim implements FluidSimState {
  readonly device: GPUDevice;
  readonly cfg: SimConfig;
  readonly radius: number;
  readonly outerRadius: number;
  readonly light: LightConfig;
  readonly n: number;
  readonly s: number;
  readonly faceCount: number;
  readonly cellCount: number;
  readonly halfSize: number;
  readonly h: number;
  readonly renderN: number;
  readonly renderVoxel: number;
  readonly densityTexture: GPUTexture;
  readonly sandTexture: GPUTexture;
  readonly causticTexture: GPUTexture;
  readonly lightTexture: GPUTexture;
  readonly lightN: number;
  readonly moteTexture: GPUTexture;
  readonly moteN: number;
  readonly moteCount: number;
  static readonly MOTE_K = 4;
  readonly koiField: GPUTexture;
  readonly clownField: GPUTexture;
  readonly sandN: number;
  readonly causticN: number;
  readonly sandSampler: GPUSampler;
  readonly densitySampler: GPUSampler;
  readonly whitewater: Foam;
  readonly splash: Splash;
  readonly gpuTimes: Record<string, number>;
  readonly profiler: GpuProfiler;
  readonly plans = new Map<string, SeedPlan>();
  readonly paramsBuffer: GPUBuffer;
  readonly paramsData = new ArrayBuffer(PARAMS_SIZE);
  readonly pf = new Float32Array(this.paramsData);
  readonly pu = new Uint32Array(this.paramsData);
  readonly prevRotation = new Float32Array(IDENTITY as ArrayLike<number>);
  readonly globeRotation = new Float32Array(IDENTITY as ArrayLike<number>);
  readonly back = new Float32Array(9);

  devSkip: string[] = [];
  koiPose: GPUTexture | null = null;
  koiVisible = true;
  clownPose: GPUTexture | null = null;
  particleCount = 0;
  maxSpeed = 0;
  koiSense: KoiSense | null = null;
  restLevel: number;
  fill: number;
  lastSubsteps = 0;
  kelp: KelpForest | null = null;
  reef: Reef | null = null;
  rt: RtScene | null = null;
  glass: GlobeConfig | null = null;
  currents: readonly [number, number, number, number] | null = null;
  rock = false;
  clarity = 1;
  waterColour: readonly [number, number, number] = [1, 1, 1];
  foaming = false;
  splashing = new URLSearchParams(location.search).get('splash') !== '0';

  capacity = 0;
  cur = 0;
  sorted = false;
  drift = 0;
  buffers: Record<string, GPUBuffer> = {};
  kernels: Record<string, Kernel> = {};
  emptyShadeTex: GPUTexture | null = null;
  staging: StagingSlot[] = [];
  pendingReadback: StagingSlot | null = null;
  readbackDone: Promise<void> = Promise.resolve();
  prevDt = 0;
  frameIndex = 0;
  time = 0;
  simulated = 0;

  constructor(device: GPUDevice, cfg: SimConfig, radius: number, outerRadius: number, light: LightConfig) {
    this.device = device;
    this.cfg = cfg;
    this.radius = radius;
    this.outerRadius = outerRadius;
    this.light = light;
    this.profiler = new GpuProfiler(device);
    this.gpuTimes = this.profiler.gpuTimes;
    const dims = computeFluidGridDims(cfg.gridRes, cfg.renderScale, radius);
    this.n = dims.n;
    this.s = dims.s;
    this.faceCount = dims.faceCount;
    this.cellCount = dims.cellCount;
    this.halfSize = dims.halfSize;
    this.h = dims.h;
    this.renderN = dims.renderN;
    this.renderVoxel = dims.renderVoxel;
    this.fill = cfg.fillFraction;
    this.restLevel = -radius + fillHeight(radius, this.fill);
    this.whitewater = new Foam(device, radius, cfg.gravity, this.h, cfg.particlesPerCell);
    this.splash = new Splash(device, radius, cfg.gravity, this.whitewater.share);
    this.paramsBuffer = device.createBuffer({
      label: 'sim params',
      size: PARAMS_SIZE,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.sandN = cfg.sandResolution;
    this.causticN = cfg.causticResolution;
    this.lightN = cfg.lightResolution;
    this.moteN = cfg.moteGrid;
    this.moteCount = cfg.motes;
    const textures = createSimTextures(device, {
      renderN: this.renderN,
      sandN: this.sandN,
      causticN: this.causticN,
      lightN: this.lightN,
      moteN: this.moteN,
      moteK: FluidSim.MOTE_K,
    });
    this.densityTexture = textures.densityTexture;
    this.sandTexture = textures.sandTexture;
    this.causticTexture = textures.causticTexture;
    this.lightTexture = textures.lightTexture;
    this.koiField = textures.koiField;
    this.clownField = textures.clownField;
    this.moteTexture = textures.moteTexture;
    this.densitySampler = textures.densitySampler;
    this.sandSampler = textures.sandSampler;
  }

  /** Where to sample the water for the koi this frame (KOI_PROBES points, xyz + pad). */
  setKoiProbes(points: Float32Array): void {
    this.device.queue.writeBuffer(this.buffers.probePos, 0, points);
  }

  /** Same for other creatures: points (xyz + pad) from probe `first` onwards. */
  setProbes(first: number, points: Float32Array): void {
    this.device.queue.writeBuffer(this.buffers.probePos, first * 16, points);
  }

  /** Min corner of the simulation domain in the globe's (translating) frame. */
  get origin(): Vec3 {
    return [-this.halfSize, -this.halfSize, -this.halfSize];
  }

  async init(maxFill = this.fill, seeds: { fill: number; rock: boolean }[] = []): Promise<void> {
    await initFluidSim(this, maxFill, seeds);
  }

  startOver(fraction: number, rock = false, rotation: Rotation = this.globeRotation): void {
    startOverFluidSim(this, fraction, rock, rotation);
  }

  restart(): void {
    restartFluidSim(this);
  }

  async settle(seconds = 2.5): Promise<void> {
    const dt = 1 / 60;
    const still: Vec3 = [0, 0, 0];
    const gravity: Vec3 = [0, -this.cfg.gravity, 0];
    let inBatch = 0;
    for (let t = 0; t < seconds; t += dt) {
      this.step(dt, gravity, still, IDENTITY, 8);
      if (++inBatch === READBACK_SLOTS) {
        await this.device.queue.onSubmittedWorkDone();
        await this.readbackDone;
        inBatch = 0;
      }
    }
    if (inBatch > 0) {
      await this.device.queue.onSubmittedWorkDone();
      await this.readbackDone;
    }
    this.maxSpeed = 0;
  }

  step(frameDt: number, bodyAccel: Vec3, omega: Vec3, rotation: Rotation, extraDamping = 0): void {
    stepFluidSim(this, frameDt, bodyAccel, omega, rotation, extraDamping);
  }

  setProfiling(on: boolean | 'fine'): void {
    this.profiler.setProfiling(on);
  }

  async debugStats(): Promise<Record<string, number | string>> {
    return debugFluidSimStats(this);
  }
}
