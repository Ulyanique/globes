// Pure state transitions, pose builders, and substep driver for Clownfish.

import type { FoodAim } from './FishFood';
import { add, approach, clamp, mul, norm as normVec, smooth01, type Vec3 } from '../math/vec3';
import { Crown } from './clownShape';
import { buildClownSpine, straightenClownBody, updateClownEyes } from './clownMotion';
import { updateClownPairedFins, type ClownPairedFin } from './clownPack';
import { aroundCrown, globeToSim, pickClownSpot, planClownSwim, summarizeClownWater } from './clownSpots';
import { stepClownBehavior, steerClownMotion, type ClownState } from './clownSteer';
import { CLOWN_PEEK, CLOWN_RUSH, type ClownSimState, type ClownSpot, type ReefFishEnv } from './clownTypes';

const norm = (a: Vec3, fallback: Vec3 = [1, 0, 0]): Vec3 => normVec(a, fallback);

/** Where the head pokes out of the crown at its spot (sim frame); deeper when hiding. */
export function clownSpotHead(s: ClownSimState, crown: Crown, m: ArrayLike<number>, deeper = 0): Vec3 {
  const { rho, theta } = s.spot;
  return globeToSim(m, aroundCrown(crown, rho, theta, crown.height(rho) + CLOWN_PEEK - deeper - s.dip));
}

/** Which way the clownfish faces at its spot (sim frame). */
export function clownSpotFacing(s: ClownSimState, m: ArrayLike<number>): Vec3 {
  const { theta, yaw, pitch } = s.spot;
  const a = theta + yaw + s.look;
  const c = Math.cos(pitch);
  return norm(globeToSim(m, [c * Math.cos(a), Math.sin(pitch), c * Math.sin(a)]));
}

/** Lays the clownfish body out straight behind its head. */
export function straightenClownState(s: ClownSimState, tl: number): void {
  s.swing = [0, 0, 0];
  s.lastHead = s.head;
  const body = straightenClownBody(s.head, s.facing, tl);
  s.trail = body.trail;
  s.bodyDir = body.bodyDir;
  s.bodySpin = body.bodySpin;
}

/** Updates the clownfish spine from its head and swimming wave. */
export function buildClownPoseState(s: ClownSimState, tl: number, dt: number): void {
  const next = buildClownSpine({
    dt,
    head: s.head,
    swing: s.swing,
    lastHead: s.lastHead,
    facing: s.facing,
    up: s.up,
    tl,
    phase: s.phase,
    amp: s.amp,
    freq: s.freq,
    trail: s.trail,
    bodyDir: s.bodyDir,
    bodySpin: s.bodySpin,
  });
  s.spine = next.spine;
  s.lateral = next.lateral;
  s.lastHead = next.lastHead;
}

/** Transitions the clownfish into a new state, optionally coordinating with its partner. */
export function enterClownState(
  s: ClownSimState,
  state: ClownState,
  crown: Crown,
  partnerSpot: ClownSpot | undefined,
  partnerState: { state: ClownState; followIn: number } | null,
  rand: () => number,
  keepSpot = false,
): void {
  s.state = state;
  const r = rand();
  switch (state) {
    case 'peek':
      s.timer = 6 + 10 * r;
      break;
    case 'shift':
      s.spot = pickClownSpot(s.spot, partnerSpot, false, true, rand);
      s.timer = 4;
      break;
    case 'venture':
      s.path = planClownSwim(crown, s.spot.theta, rand);
      s.timer = 12;
      if (partnerState && partnerState.state === 'peek' && rand() < 0.45) {
        partnerState.followIn = 0.4 + 0.8 * rand();
      }
      break;
    case 'return':
      if (!keepSpot) s.spot = pickClownSpot(s.spot, partnerSpot, false, false, rand);
      s.timer = 6;
      break;
    case 'hide':
      s.timer = 0;
      s.calmFor = 0;
      break;
    case 'feed':
      s.timer = 99;
      s.followIn = -1;
      break;
  }
}

/** Advances the clownfish simulation by one clamped substep. */
export function stepClownTick(
  s: ClownSimState,
  paired: ClownPairedFin[],
  row: number,
  tl: number,
  lb: number,
  crown: Crown,
  partner: { s: ClownSimState; tl: number } | null,
  rand: () => number,
  food: FoodAim | null,
  gapeWant: number,
  dt: number,
  probes: Float32Array | null,
  env: ReefFishEnv,
): void {
  s.time += dt;
  const m = env.rotation;
  const { water, airAbove, startled } = summarizeClownWater(probes, env.iso, env.flow, env.handled, CLOWN_RUSH);

  const foodPt = food
    ? (() => {
        const at = add(food.pos, mul(food.vel, 0.3));
        if (!food.landed) return at;
        const across = Math.hypot(at[0] - s.head[0], at[2] - s.head[2]);
        return add(at, [0, 0.35 * lb * smooth01(across / (1.2 * lb)), 0]);
      })()
    : null;

  const beh = stepClownBehavior({
    dt,
    time: s.time,
    row,
    tl,
    state: s.state,
    timer: s.timer,
    calmFor: s.calmFor,
    followIn: s.followIn,
    startled,
    hasFood: !!food,
    foodPoint: foodPt,
    head: s.head,
    spotHead: clownSpotHead(s, crown, m),
    hideSpotHead: clownSpotHead(s, crown, m, 0.035),
    pathNext: s.path.length > 0 ? globeToSim(m, s.path[0]) : null,
    fallbackAround: globeToSim(m, aroundCrown(crown, 0.3, s.spot.theta, 0.3)),
    look: s.look,
    lookTarget: s.lookTarget,
    dip: s.dip,
    dipping: s.dipping,
    rand,
  });
  s.timer = beh.timer;
  s.calmFor = beh.calmFor;
  s.followIn = beh.followIn;
  s.look = beh.look;
  s.lookTarget = beh.lookTarget;
  s.dip = beh.dip;
  s.dipping = beh.dipping;
  if (beh.transition) enterClownState(s, beh.transition.state, crown, partner?.s.spot, partner?.s ?? null, rand, beh.transition.keepSpot);
  if (beh.shiftPath) {
    s.path.shift();
    if (s.path.length === 0) enterClownState(s, 'return', crown, partner?.s.spot, partner?.s ?? null, rand);
  }

  const steered = steerClownMotion({
    dt,
    state: s.state,
    nestled: beh.nestled,
    tl,
    head: s.head,
    vel: s.vel,
    facing: s.facing,
    up: s.up,
    swing: s.swing,
    turnRate: s.turnRate,
    roll: s.roll,
    want: beh.want,
    spotFacing: clownSpotFacing(s, m),
    speed: beh.speed,
    accel: beh.accel,
    water,
    airAbove,
    partner: partner ? { head: partner.s.head, tl: partner.tl } : null,
    foodPos: food ? food.pos : null,
  });
  s.head = steered.head;
  s.vel = steered.vel;
  s.facing = steered.facing;
  s.up = steered.up;
  s.swing = steered.swing;
  s.turnRate = steered.turnRate;
  s.roll = steered.roll;

  const effort = clamp(steered.speed / (1.5 * tl), 0, 1.6);
  const hover = 1 - clamp(steered.speed / (0.6 * tl), 0, 1);
  s.freq = approach(s.freq, 1.6 + 3.2 * effort + (s.state === 'return' ? 1.5 : 0), dt, 0.15);
  s.phase += 2 * Math.PI * s.freq * dt;
  s.amp = approach(s.amp, tl * (0.012 + 0.06 * Math.min(effort, 1.2)), dt, 0.15);
  s.finPhase += 2 * Math.PI * (2.6 + 1.2 * hover) * dt;
  buildClownPoseState(s, tl, dt);
  updateClownPairedFins(paired, s.spine, s.up, tl, lb, s.finPhase, dt, hover, effort);
  const nextEye = updateClownEyes(s.eye, s.eyeTo, s.eyeHold, s.state === 'peek' || s.state === 'hide', dt, rand);
  s.eyeTo = nextEye.eyeTo;
  s.eyeHold = nextEye.eyeHold;
  s.breath += 2 * Math.PI * (0.8 + 0.7 * Math.min(effort, 1)) * dt;
  s.gape = approach(s.gape, gapeWant, dt, gapeWant > s.gape ? 0.05 : 0.15);
  s.mouth = Math.max(Math.max(Math.sin(s.breath), 0) ** 1.5, s.gape);
}
