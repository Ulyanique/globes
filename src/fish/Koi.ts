// A koi swimming in the globe's water: thin facade over koiTick, koiSteer, koiSense, koiPack, and koiMotion.

import { KOI_SHAPE, KOI_SPINE, KOI_TEX_WIDTH } from './koiWGSL';
import type { Feeder, FoodAim } from './FishFood';
import { mulberry32 } from '../math/random';
import { add, mul, sub } from '../math/vec3';
import { createKoiPairedFins, writeKoiPoseRow, type KoiPairedFin } from './koiPack';
import { buildKoiProbePoints } from './koiSense';
import {
  BODY_PROBES,
  koiHeading,
  koiPickTarget,
  stepKoiTick,
  updateKoiFinsState,
  updateKoiPose,
  type KoiSimState,
} from './koiTick';
import { KOI_PROBES, type KoiConfig, type KoiEnv, type KoiSense, type Vec3 } from './koiTypes';

export { KOI_PROBES, type KoiConfig, type KoiEnv, type KoiSense, type Vec3 };

export class Koi implements Feeder {
  readonly texture: GPUTexture;
  visible = true;
  readonly TL: number;
  readonly LB: number;
  readonly reach: number;
  food: FoodAim | null = null;
  gapeWant = 0;

  private readonly scale: number;
  private readonly device: GPUDevice;
  private readonly data = new Float32Array(KOI_TEX_WIDTH * 4);
  private readonly seg: number;
  private readonly rand: () => number;
  private readonly paired: KoiPairedFin[];
  private readonly s: KoiSimState = {
    chain: [],
    spine: [],
    lateral: [],
    yaw: 0,
    pitch: 0,
    roll: 0,
    yawRate: 0,
    pitchRate: 0,
    speed: 0,
    drift: [0, 0, 0],
    phase: 0,
    freq: 0.6,
    amp: 0,
    activity: 0.15,
    up: [0, 1, 0],
    state: 'cruise',
    timer: 4,
    target: [0, -0.25, 0],
    burstDir: [1, 0, 0],
    safeFor: 0,
    time: 0,
    sense: null,
    gape: 0,
    dorsal: { raise: 0.9, phase: 0 },
    caudal: { spread: 0.8, phase: 0 },
    anal: { raise: 0.9 },
    barbelTips: [],
    barbelBase: [],
    debug: {},
  };

  constructor(device: GPUDevice, cfg: KoiConfig, env: KoiEnv) {
    this.device = device;
    this.TL = cfg.length;
    this.LB = cfg.length / (1 + KOI_SHAPE.tail);
    this.scale = cfg.length / 0.3;
    this.seg = this.TL / (KOI_SPINE - 1);
    this.reach = 0.24 * this.TL;
    this.rand = mulberry32(cfg.seed);
    this.texture = device.createTexture({
      label: 'koi pose',
      size: [KOI_TEX_WIDTH, 1],
      format: 'rgba32float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.paired = createKoiPairedFins(this.rand);

    const y = 0.5 * (env.sandLevel + env.level);
    this.s.yaw = this.rand() * Math.PI * 2;
    const h = koiHeading(this.s.yaw, this.s.pitch);
    const head: Vec3 = add([0, y, 0], mul(h, 0.5 * this.TL));
    for (let i = 0; i < KOI_SPINE; i++) this.s.chain.push(sub(head, mul(h, i * this.seg)));
    this.s.speed = 0.4 * this.TL;
    this.s.target = koiPickTarget(this.s, env, this.scale, this.rand);
    updateKoiPose(this.s, this.seg);
    updateKoiFinsState(this.s, this.paired, this.TL, this.LB, 0);
    this.writePose();
  }

  mouthAt(): Vec3 {
    return this.s.spine[0] ?? this.s.chain[0];
  }

  ahead(): Vec3 {
    return koiHeading(this.s.yaw, this.s.pitch);
  }

  setVisible(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    this.writePose();
  }

  busy(): boolean {
    return !this.visible || this.s.state === 'escape';
  }

  probePoints(): Float32Array {
    return buildKoiProbePoints(KOI_PROBES, this.s.spine, BODY_PROBES, this.ahead(), this.scale);
  }

  update(dtIn: number, sense: KoiSense | null, env: KoiEnv): void {
    if (!this.visible) return;
    const n = Math.ceil(dtIn * 30 - 1e-6);
    for (let i = 0; i < n; i++) {
      stepKoiTick(
        this.s, this.paired, this.TL, this.LB, this.scale, this.seg,
        this.rand, () => this.probePoints(), this.food, this.gapeWant,
        dtIn / n, sense, env,
      );
      this.writePose();
    }
  }

  private writePose(): void {
    const s = this.s;
    writeKoiPoseRow(
      this.data, s.spine, s.lateral, s.up, this.TL, this.LB, this.seg,
      s.state === 'hover' ? 1 : 0, s.dorsal, s.caudal, s.anal, s.gape,
      this.visible, s.time, this.paired, s.barbelBase, s.barbelTips,
    );
    this.device.queue.writeTexture(
      { texture: this.texture }, this.data, { bytesPerRow: KOI_TEX_WIDTH * 16 }, [KOI_TEX_WIDTH, 1],
    );
  }

  get status(): string {
    const s = this.s;
    const d = Object.entries(s.debug).map(([k, v]) => `${k}=${v.toFixed(2)}`).join(' ');
    const h = s.chain[0];
    const c = s.sense?.centroid ?? [0, 0, 0];
    return `${s.state} v=${(s.speed / this.TL).toFixed(2)}TL/s head=(${h.map((x) => x.toFixed(2)).join(',')}) centroid=(${c.map((x) => x.toFixed(2)).join(',')}) ${d}`;
  }
}
