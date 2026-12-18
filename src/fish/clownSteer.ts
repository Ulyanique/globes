// Pure velocity, arrival, partner avoidance, facing, swing, and roll steering for Clownfish.

import { add, approach, clamp, cross, dot, len, mul, norm as normVec, rotate, smooth01, sub, type Vec3 } from '../math/vec3';

export type ClownState = 'peek' | 'shift' | 'venture' | 'return' | 'hide' | 'feed';

const MAX_PITCH = 0.62;
const ROLL = 0.4;
const SWING_PIVOT = 0.28;
const SWING_EASE = 0.9;

const norm = (a: Vec3, fallback: Vec3 = [1, 0, 0]): Vec3 => normVec(a, fallback);

export interface ClownSteerInput {
  dt: number;
  state: ClownState;
  nestled: boolean;
  tl: number;
  head: Vec3;
  vel: Vec3;
  facing: Vec3;
  up: Vec3;
  swing: Vec3;
  turnRate: number;
  roll: number;
  want: Vec3;
  spotFacing: Vec3;
  speed: number;
  accel: number;
  water: Vec3;
  airAbove: number;
  partner: { head: Vec3; tl: number } | null;
  foodPos: Vec3 | null;
}

export interface ClownSteerOutput {
  head: Vec3;
  vel: Vec3;
  facing: Vec3;
  up: Vec3;
  swing: Vec3;
  turnRate: number;
  roll: number;
  speed: number;
}

/** Advances a clownfish's position, velocity, orientation, swing, and roll by one step. */
export function steerClownMotion(s: ClownSteerInput): ClownSteerOutput {
  const { dt, state, nestled, tl: TL, want, speed, accel, water, airAbove, partner, foodPos } = s;
  const to = sub(want, s.head);
  const dist = len(to);
  const arrive = Math.min(speed, dist * (nestled ? 3.2 : state === 'feed' ? 3 : 2.2));
  let vWant = mul(norm(to, s.facing), arrive);
  if (partner) {
    const away = sub(s.head, partner.head);
    const d = len(away);
    const clear = 0.55 * (TL + partner.tl);
    if (d < clear) vWant = add(vWant, mul(norm(away), ((clear - d) / clear) * 0.6 * TL));
  }
  const dv = sub(vWant, s.vel);
  const dl = len(dv);
  const vel = add(s.vel, dl > accel * dt ? mul(dv, (accel * dt) / dl) : dv);
  const drift = nestled ? 0 : 0.35;
  const head = add(s.head, mul(add(vel, mul(water, drift)), dt));
  if (airAbove > 0) head[1] -= airAbove * 0.3 * dt;

  const sp = len(vel);
  const moving = smooth01((sp / TL - 0.35) / 0.6);
  let faceWant = norm(
    add(
      mul(s.spotFacing, (1 - moving) * (nestled ? 1 : 0.3)),
      mul(norm(vel, s.facing), moving + (nestled ? 0 : 0.7) * (1 - moving)),
    ),
    s.facing,
  );
  if (state === 'feed' && foodPos) {
    const toFood = sub(foodPos, head);
    const near = 1 - smooth01((len(toFood) - 0.6 * TL) / (0.8 * TL));
    if (near > 0) faceWant = norm(add(mul(faceWant, 1 - near), mul(norm(toFood, s.facing), near)), s.facing);
  }
  const flat = Math.hypot(faceWant[0], faceWant[2]);
  if (Math.abs(faceWant[1]) > Math.sin(MAX_PITCH) || flat < 1e-6) {
    const k = Math.cos(MAX_PITCH) / Math.max(flat, 1e-6);
    faceWant = flat < 1e-6 ? s.facing : norm([faceWant[0] * k, Math.sign(faceWant[1]) * Math.sin(MAX_PITCH), faceWant[2] * k]);
  }
  const maxTurn = state === 'return' || state === 'hide' ? 7 : state === 'feed' ? 4.5 : 2.6;
  const c = clamp(dot(s.facing, faceWant), -1, 1);
  const ang = Math.acos(c);
  const axis = norm(cross(s.facing, faceWant), s.up);
  const rateWant = Math.min(ang * 4, maxTurn);
  const prevFacing = s.facing;
  const facing = ang > 1e-4 ? norm(rotate(s.facing, axis, Math.min(ang, rateWant * dt))) : s.facing;
  const swing = add(mul(s.swing, Math.exp(-dt / SWING_EASE)), mul(sub(facing, prevFacing), SWING_PIVOT * TL));
  const yawStep = Math.atan2(dot(cross(prevFacing, facing), s.up), dot(prevFacing, facing));
  const turnRate = approach(s.turnRate, yawStep / dt, dt, 0.12);
  const right = norm(cross(facing, [0, 1, 0]), [1, 0, 0]);
  const roll = approach(s.roll, clamp(ROLL * 0.25 * turnRate * Math.min(sp / TL, 1.5), -ROLL * 0.35, ROLL * 0.35), dt, 0.25);
  const up = norm(rotate(cross(right, facing), facing, roll));

  return { head, vel, facing, up, swing, turnRate, roll, speed: sp };
}

export interface ClownBehaviorInput {
  dt: number;
  time: number;
  row: number;
  tl: number;
  state: ClownState;
  timer: number;
  calmFor: number;
  followIn: number;
  startled: boolean;
  hasFood: boolean;
  foodPoint: Vec3 | null;
  head: Vec3;
  spotHead: Vec3;
  hideSpotHead: Vec3;
  pathNext: Vec3 | null;
  fallbackAround: Vec3;
  look: number;
  lookTarget: number;
  dip: number;
  dipping: boolean;
  rand: () => number;
}

export interface ClownBehaviorResult {
  timer: number;
  calmFor: number;
  followIn: number;
  look: number;
  lookTarget: number;
  dip: number;
  dipping: boolean;
  transition: { state: ClownState; keepSpot?: boolean } | null;
  shiftPath: boolean;
  nestled: boolean;
  want: Vec3;
  speed: number;
  accel: number;
}

/** Advances the clownfish behavior state machine, peek look/dip motion, and target kinematics. */
export function stepClownBehavior(b: ClownBehaviorInput): ClownBehaviorResult {
  const { dt, tl } = b;
  let timer = b.timer - dt;
  let calmFor = b.calmFor;
  let followIn = b.followIn;
  let look = b.look;
  let lookTarget = b.lookTarget;
  let dip = b.dip;
  let dipping = b.dipping;
  let state = b.state;
  let transition: { state: ClownState; keepSpot?: boolean } | null = null;
  let shiftPath = false;
  const enter = (next: ClownState, keepSpot = false) => {
    state = next;
    transition = { state: next, keepSpot };
  };

  if (b.startled && state !== 'hide') enter('hide');
  if (b.hasFood && state !== 'hide' && state !== 'feed') enter('feed');
  else if (!b.hasFood && state === 'feed') {
    const home = len(sub(b.spotHead, b.head)) < 1.2 * tl;
    enter(home ? 'peek' : 'return', true);
  }
  if (followIn >= 0) {
    followIn -= dt;
    if (followIn < 0 && state === 'peek') enter('venture');
  }
  switch (state) {
    case 'peek': {
      if (Math.abs(look - lookTarget) < 0.03 && b.rand() < dt * 0.6) lookTarget = (b.rand() - 0.5) * 1.3;
      look = approach(look, lookTarget, dt, 0.45);
      if (!dipping && dip < 0.002 && b.rand() < dt * 0.08) dipping = true;
      else if (dipping && dip > 0.028 && b.rand() < dt * 0.9) dipping = false;
      dip = approach(dip, dipping ? 0.032 : 0, dt, 0.35);
      if (timer <= 0) {
        const r = b.rand();
        enter(r < 0.4 ? 'venture' : r < 0.75 ? 'shift' : 'peek');
      }
      break;
    }
    case 'shift':
      if (len(sub(b.spotHead, b.head)) < 0.012 || timer <= 0) enter('peek');
      break;
    case 'venture':
      if (!b.pathNext || timer <= 0) enter('return');
      else if (len(sub(b.pathNext, b.head)) < 0.06) shiftPath = true;
      break;
    case 'return':
      if (len(sub(b.spotHead, b.head)) < 0.015 || timer <= 0) enter('peek');
      break;
    case 'feed':
      break;
    case 'hide':
      calmFor = b.startled ? 0 : calmFor + dt;
      if (calmFor > 2) enter('peek');
      break;
  }
  if (state !== 'peek') {
    look = approach(look, 0, dt, 0.3);
    dipping = false;
    dip = approach(dip, 0, dt, 0.2);
  }

  const nestled = state === 'peek' || state === 'hide';
  let want: Vec3;
  let speed: number;
  let accel: number;
  if (nestled) {
    want = state === 'hide' ? b.hideSpotHead : b.spotHead;
    speed = state === 'hide' ? 2.2 * tl : 0.8 * tl;
    accel = state === 'hide' ? 6 * tl : 1.2 * tl;
  } else if (state === 'venture') {
    want = b.pathNext ?? b.fallbackAround;
    speed = (1.1 + 0.25 * Math.sin(b.time * 0.9 + b.row)) * tl;
    accel = 2.5 * tl;
  } else if (state === 'feed' && b.foodPoint) {
    want = b.foodPoint;
    speed = 1.6 * tl;
    accel = 4 * tl;
  } else if (state === 'return') {
    want = b.spotHead;
    speed = 3.2 * tl;
    accel = 9 * tl;
  } else {
    want = b.spotHead;
    speed = 0.45 * tl;
    accel = 1.5 * tl;
  }

  return { timer, calmFor, followIn, look, lookTarget, dip, dipping, transition, shiftPath, nestled, want, speed, accel };
}
