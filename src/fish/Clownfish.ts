// The reef's pair of clownfish: thin facade over clownTick, clownSteer, clownSpots, clownPack, and clownMotion.

import { CLOWN_SHAPE } from './clownWGSL';
import type { Feeder, FoodAim } from './FishFood';
import { mulberry32 } from '../math/random';
import { len } from '../math/vec3';
import { Crown } from './clownShape';
import { createClownPairedFins, writeClownBody, writeClownPoseRow, type ClownPairedFin } from './clownPack';
import { buildClownProbePoints, pickClownSpot } from './clownSpots';
import {
  buildClownPoseState,
  clownSpotFacing,
  clownSpotHead,
  enterClownState,
  stepClownTick,
  straightenClownState,
} from './clownTick';
import { CLOWN_IDENTITY, CLOWN_PROBES, type ClownSimState, type ReefFishEnv, type Vec3 } from './clownTypes';

export { CLOWN_PROBES, Crown, type ReefFishEnv, type Vec3 };

export class Clownfish implements Feeder {
  readonly TL: number;
  readonly LB: number;
  readonly row: number;
  readonly reach: number;
  food: FoodAim | null = null;
  gapeWant = 0;
  partner: Clownfish | null = null;

  private readonly rand: () => number;
  private readonly crown: Crown;
  private readonly paired: ClownPairedFin[];
  private readonly s: ClownSimState = {
    head: [0, 0, 0],
    vel: [0, 0, 0],
    facing: [0, 0, 1],
    turnRate: 0,
    up: [0, 1, 0],
    roll: 0,
    state: 'peek',
    timer: 0,
    spot: { rho: 0.15, theta: Math.PI / 2, yaw: 0, pitch: 0.5 },
    path: [],
    calmFor: 0,
    time: 0,
    phase: 0,
    freq: 2,
    amp: 0,
    finPhase: 0,
    look: 0,
    lookTarget: 0,
    dip: 0,
    dipping: false,
    eye: [0, 0],
    eyeTo: [0, 0],
    eyeHold: 0.5,
    breath: 0,
    mouth: 0,
    spine: [],
    lateral: [],
    trail: [],
    bodyDir: [],
    bodySpin: [],
    swing: [0, 0, 0],
    lastHead: [0, 0, 0],
    gape: 0,
    followIn: -1,
  };

  constructor(row: number, length: number, seed: number, crown: Crown) {
    this.row = row;
    this.TL = length;
    this.LB = length / (1 + CLOWN_SHAPE.tail);
    this.reach = 0.42 * this.LB;
    this.rand = mulberry32(seed);
    this.crown = crown;
    this.paired = createClownPairedFins(this.rand);
    this.reset();
  }

  reset(): void {
    this.s.spot = pickClownSpot(this.s.spot, this.partner?.s.spot, true, false, this.rand);
    this.s.head = clownSpotHead(this.s, this.crown, CLOWN_IDENTITY);
    this.s.facing = clownSpotFacing(this.s, CLOWN_IDENTITY);
    this.s.vel = [0, 0, 0];
    this.s.turnRate = 0;
    enterClownState(this.s, 'peek', this.crown, this.partner?.s.spot, this.partner?.s ?? null, this.rand);
    straightenClownState(this.s, this.TL);
    buildClownPoseState(this.s, this.TL, 0);
  }

  mouthAt(): Vec3 {
    return this.s.spine[0] ?? this.s.head;
  }

  ahead(): Vec3 {
    return this.s.facing;
  }

  busy(): boolean {
    return this.s.state === 'hide';
  }

  probePoints(): Float32Array {
    return buildClownProbePoints(CLOWN_PROBES, this.s.spine, this.s.facing, this.s.up, this.LB);
  }

  update(dtIn: number, probes: Float32Array | null, env: ReefFishEnv): void {
    const n = Math.ceil(dtIn * 30 - 1e-6);
    const partner = this.partner ? { s: this.partner.s, tl: this.partner.TL } : null;
    for (let i = 0; i < n; i++) {
      stepClownTick(
        this.s, this.paired, this.row, this.TL, this.LB, this.crown, partner,
        this.rand, this.food, this.gapeWant, dtIn / n, probes, env,
      );
    }
  }

  writePose(d: Float32Array): void {
    const s = this.s;
    const hover = s.state === 'peek' || s.state === 'hide' ? 1 : 0;
    writeClownPoseRow(d, this.row, s.spine, s.lateral, s.up, this.TL, this.LB, hover, s.finPhase, s.mouth, s.eye, s.time, this.paired);
  }

  body(out: Float32Array, o: number): void {
    writeClownBody(out, o, this.s.spine, this.s.up, this.TL, this.LB);
  }

  get status(): string {
    const s = this.s;
    return `${s.state} t=${s.timer.toFixed(1)} head=(${s.head.map((x) => x.toFixed(3)).join(',')}) v=${(len(s.vel) / this.TL).toFixed(2)}TL/s spot=(${s.spot.rho.toFixed(2)},${s.spot.theta.toFixed(2)})`;
  }
}
