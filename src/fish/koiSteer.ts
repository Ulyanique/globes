// Pure angular steering, banking, speed/drag, and tail-beat kinematics for Koi.

import { add, approach, clamp, dot, len, mul, norm, sub, wrap, type Vec3 } from '../math/vec3';

export type KoiState = 'cruise' | 'glide' | 'hover' | 'burst' | 'escape' | 'feed';

export interface KoiSteerInput {
  dt: number;
  time: number;
  state: KoiState;
  tl: number;
  head: Vec3;
  heading: Vec3;
  want: Vec3;
  urgency: number;
  airAbove: number;
  foodPoint: Vec3 | null;
  yaw: number;
  yawRate: number;
  pitch: number;
  pitchRate: number;
  roll: number;
  speed: number;
  activity: number;
  freq: number;
  phase: number;
  amp: number;
}

export interface KoiSteerOutput {
  yaw: number;
  yawRate: number;
  pitch: number;
  pitchRate: number;
  roll: number;
  speed: number;
  activity: number;
  freq: number;
  phase: number;
  amp: number;
}

/** Advances koi turning rates, banking roll, thrust/drag speed, and tail-beat wave parameters. */
export function stepKoiSteering(s: KoiSteerInput): KoiSteerOutput {
  const { dt, time, state, tl: TL, head, heading: h, want, urgency, airAbove, foodPoint } = s;
  const wantYaw = Math.atan2(want[2], want[0]);
  let wantPitch = clamp(Math.asin(clamp(want[1], -1, 1)), -0.6, 0.6);
  if (airAbove > 0.05) wantPitch = Math.min(wantPitch, -0.35);
  const yawErr = wrap(wantYaw - s.yaw);
  const feeding = state === 'feed';
  const minRadius = state === 'burst' ? 0.1 * TL : state === 'escape' ? 0.22 * TL : feeding ? 0.16 * TL : (0.38 - 0.16 * urgency) * TL;
  const maxRate = Math.min(
    state === 'burst' ? 7 : state === 'escape' ? 3.5 : feeding ? 2.8 : 1.5 + 1.5 * urgency,
    Math.max(0.5, (s.speed + 0.04 * TL) / minRadius),
  );
  const gain = state === 'burst' ? 6 : state === 'escape' ? 3 : feeding ? 2.6 : 1.4 + 1.6 * urgency;
  const angAcc = state === 'burst' ? 45 : state === 'escape' ? 10 : feeding ? 8 : 1.8 + 6 * urgency;
  const rateTarget = clamp(yawErr * gain, -maxRate, maxRate);
  const yawRate = s.yawRate + clamp(rateTarget - s.yawRate, -angAcc * dt, angAcc * dt);
  const yaw = wrap(s.yaw + yawRate * dt);
  const urgentPitch = state === 'escape' ? 1 : urgency;
  const pitchMax = 0.7 + 1.1 * urgentPitch;
  const pitchAcc = 2.2 + 6 * urgentPitch;
  const pitchRateTarget = clamp((wantPitch - s.pitch) * (1.4 + 1.6 * urgentPitch), -pitchMax, pitchMax);
  const pitchRate = s.pitchRate + clamp(pitchRateTarget - s.pitchRate, -pitchAcc * dt, pitchAcc * dt);
  const pitch = clamp(s.pitch + pitchRate * dt, -0.65, 0.65);
  const bank = clamp(0.5 * yawRate * Math.min(s.speed / (0.5 * TL), 1.5), -0.3, 0.3);
  const roll = approach(s.roll, bank, dt, 0.3);

  const cruise = 0.5 * TL;
  let vTarget = 0;
  switch (state) {
    case 'cruise': vTarget = (0.42 + 0.14 * Math.sin(time * 0.37)) * TL; break;
    case 'glide': vTarget = 0; break;
    case 'hover': vTarget = 0.06 * TL; break;
    case 'burst': vTarget = 1.45 * TL; break;
    case 'escape': vTarget = 1.25 * TL; break;
    case 'feed': {
      const d = foodPoint ? len(sub(foodPoint, head)) : 0;
      const ahead = foodPoint ? dot(norm(sub(foodPoint, head)), h) : 1;
      vTarget = clamp(0.9 * d, 0.1 * TL, 0.85 * TL) * (0.45 + 0.55 * clamp(ahead, 0, 1));
      break;
    }
  }
  let speed = s.speed;
  if (state === 'glide') speed *= Math.exp(-dt * (0.55 + (0.9 * speed) / TL));
  else {
    const fast = state === 'burst' || state === 'escape';
    speed = approach(speed, vTarget, dt, vTarget > speed ? (fast ? 0.12 : 0.7) : state === 'hover' ? 0.6 : 1.1);
  }
  speed = Math.max(speed, 0.05 * TL);
  const actTarget =
    state === 'glide'
      ? 0
      : state === 'hover'
        ? 0.07
        : clamp((0.22 * speed) / cruise + (0.9 * Math.max(vTarget - speed, 0)) / cruise, 0, 1);
  const activity = approach(s.activity, actTarget, dt, 0.2);
  const freq = approach(s.freq, 0.4 + (0.9 * speed) / TL + 1.8 * activity, dt, 0.25);
  const phase = s.phase + 2 * Math.PI * freq * dt;
  const amp = approach(s.amp, TL * (state === 'glide' ? 0.012 : 0.035 + 0.075 * activity), dt, state === 'glide' ? 0.5 : 0.2);

  return { yaw, yawRate, pitch, pitchRate, roll, speed, activity, freq, phase, amp };
}

/** Updates water-carried neutral-buoyancy drift, station-keeping, and gravity when exposed. */
export function stepKoiBuoyancy(
  drift: Vec3,
  wet: number,
  uSum: Vec3,
  submerged: number,
  gravity: readonly [number, number, number],
  tl: number,
  dt: number,
): Vec3 {
  let next = drift;
  if (wet > 0) {
    const u = mul(uSum, 1 / wet);
    next = add(next, mul(sub(u, next), 1 - Math.exp(-dt / 0.9)));
  }
  const hold = Math.max(0, len(next) - 0.15 * tl);
  if (hold > 0 && submerged > 0.99) {
    next = mul(next, 1 - Math.min(1, (1.6 * dt * hold) / Math.max(len(next), 1e-6)));
  }
  next = add(next, mul([gravity[0], gravity[1], gravity[2]], (1 - submerged) * dt));
  const dl = len(next);
  if (dl > 1.2) next = mul(next, 1.2 / dl);
  return next;
}

/** Picks a dart direction at an angle to yaw favoring whichever direction has the most open water. */
export function chooseKoiBurstDir(
  yaw: number,
  freeDistance: (d: Vec3) => number,
  rand: () => number,
  fallback: Vec3,
): Vec3 {
  let best = -1e9;
  let burstDir = fallback;
  for (let k = 0; k < 10; k++) {
    const side = k % 2 ? -1 : 1;
    const a = yaw + side * (0.7 + 1.6 * rand());
    const e = (rand() - 0.5) * 0.5;
    const d: Vec3 = [Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e)];
    const score = freeDistance(d) + 0.15 * rand();
    if (score > best) {
      best = score;
      burstDir = d;
    }
  }
  return burstDir;
}

export interface KoiBehaviorInput {
  dt: number;
  state: KoiState;
  timer: number;
  safeFor: number;
  exposed: boolean;
  airAbove: number;
  hasFood: boolean;
  foodPoint: Vec3 | null;
  head: Vec3;
  heading: Vec3;
  target: Vec3;
  burstDir: Vec3;
  centroid: Vec3;
  rand: () => number;
}

export interface KoiBehaviorResult {
  timer: number;
  safeFor: number;
  transition: KoiState | null;
  pickNewTarget: boolean;
  want: Vec3;
}

/** Advances the koi behavior state machine and selects its desired swimming direction. */
export function stepKoiBehavior(b: KoiBehaviorInput): KoiBehaviorResult {
  let state = b.state;
  const timer = b.timer - b.dt;
  let safeFor = b.safeFor;
  let transition: KoiState | null = null;
  const enter = (next: KoiState) => {
    state = next;
    transition = next;
  };
  if (b.exposed && state !== 'escape') enter('escape');
  if (b.hasFood && state !== 'escape' && state !== 'feed') enter('feed');
  else if (!b.hasFood && state === 'feed') enter('glide');
  if (state === 'feed') {
    // Nothing else on its mind.
  } else if (state === 'escape') {
    safeFor = b.exposed || b.airAbove > 0.05 ? 0 : safeFor + b.dt;
    if (safeFor > 0.8) enter('cruise');
  } else if (timer <= 0) {
    const r = b.rand();
    if (state === 'cruise') enter(r < 0.35 ? 'glide' : r < 0.6 ? 'hover' : r < 0.9 ? 'cruise' : 'burst');
    else if (state === 'glide') enter(r < 0.7 ? 'cruise' : 'hover');
    else if (state === 'hover') enter(r < 0.85 ? 'cruise' : 'burst');
    else enter('glide');
  }
  const pickNewTarget = (state === 'cruise' || state === 'hover') && len(sub(b.target, b.head)) < 0.12;
  let want: Vec3;
  if (state === 'burst') want = b.burstDir;
  else if (state === 'escape') want = norm(sub(add(b.centroid, [0, -0.04, 0]), b.head));
  else if (state === 'glide') want = norm(add(b.heading, mul(norm(sub(b.target, b.head)), 0.4)));
  else if (state === 'feed' && b.foodPoint) want = norm(sub(b.foodPoint, b.head));
  else want = norm(sub(b.target, b.head));
  return { timer, safeFor, transition, pickNewTarget, want };
}
