// Pure per-substep simulation state, transitions, and tick driver for Koi.

import type { FoodAim } from './FishFood';
import { add, approach, clamp, len, mul, norm, type Vec3 } from '../math/vec3';
import { buildKoiSpine, koiHalfThickness, pickKoiTarget } from './koiMotion';
import { stepKoiMedianFins, updateKoiBarbels, updateKoiPairedFins, type KoiPairedFin } from './koiPack';
import { advanceKoiChain, computeKoiAvoidance, koiFreeDistance, summarizeKoiSense } from './koiSense';
import { chooseKoiBurstDir, stepKoiBehavior, stepKoiBuoyancy, stepKoiSteering, type KoiState } from './koiSteer';
import type { KoiEnv, KoiSense } from './koiTypes';

export const BODY_PROBES = [1, 3, 5, 7, 10, 13];

export interface KoiSimState {
  chain: Vec3[];
  spine: Vec3[];
  lateral: number[];
  yaw: number;
  pitch: number;
  roll: number;
  yawRate: number;
  pitchRate: number;
  speed: number;
  drift: Vec3;
  phase: number;
  freq: number;
  amp: number;
  activity: number;
  up: Vec3;
  state: KoiState;
  timer: number;
  target: Vec3;
  burstDir: Vec3;
  safeFor: number;
  time: number;
  sense: KoiSense | null;
  gape: number;
  dorsal: { raise: number; phase: number };
  caudal: { spread: number; phase: number };
  anal: { raise: number };
  barbelTips: Vec3[];
  barbelBase: Vec3[];
  debug: Record<string, number>;
}

/** Computes the unit heading vector from yaw and pitch. */
export function koiHeading(yaw: number, pitch: number): Vec3 {
  const c = Math.cos(pitch);
  return [c * Math.cos(yaw), Math.sin(pitch), c * Math.sin(yaw)];
}

/** Computes where the koi steers for its food flake. */
export function koiFoodPoint(food: FoodAim, scale: number): Vec3 {
  return food.landed ? add(food.pos, [0, 0.05 * scale, 0]) : add(food.pos, mul(food.vel, 0.4));
}

/** Picks an open-water target ahead of the koi. */
export function koiPickTarget(s: KoiSimState, env: KoiEnv, scale: number, rand: () => number): Vec3 {
  return pickKoiTarget({
    head: s.chain[0] ?? [0, 0, 0],
    heading: koiHeading(s.yaw, s.pitch),
    centroid: s.sense?.centroid,
    radius: env.radius,
    sandLevel: env.sandLevel,
    level: env.level,
    scale,
    rand,
  });
}

/** Transitions the koi into a new behavioral state. */
export function enterKoiState(s: KoiSimState, state: KoiState, env: KoiEnv, scale: number, rand: () => number): void {
  const prev = s.state;
  s.state = state;
  const r = rand();
  switch (state) {
    case 'cruise':
      s.timer = 4 + 5 * r;
      if (prev !== 'cruise' || rand() < 0.7) s.target = koiPickTarget(s, env, scale, rand);
      break;
    case 'glide': s.timer = 1.2 + 1.8 * r; break;
    case 'hover': s.timer = 2.5 + 3.5 * r; break;
    case 'burst':
      s.timer = 0.35 + 0.25 * r;
      s.burstDir = chooseKoiBurstDir(
        s.yaw,
        (d) => koiFreeDistance(s.chain[0], d, env.radius, env.sandLevel, env.level, scale),
        rand,
        s.burstDir,
      );
      break;
    case 'escape': s.timer = 99; s.safeFor = 0; break;
    case 'feed': s.timer = 99; break;
  }
}

/** Updates the koi spine pose from its chain and swimming wave. */
export function updateKoiPose(s: KoiSimState, seg: number): void {
  const next = buildKoiSpine({
    heading: koiHeading(s.yaw, s.pitch),
    roll: s.roll,
    chain: s.chain,
    seg,
    phase: s.phase,
    amp: s.amp,
    freq: s.freq,
  });
  s.up = next.up;
  s.spine = next.spine;
  s.lateral = next.lateral;
}

/** Updates median fins, paired fins, and barbels. */
export function updateKoiFinsState(
  s: KoiSimState,
  paired: KoiPairedFin[],
  tl: number,
  lb: number,
  dt: number,
): void {
  stepKoiMedianFins(s.state, dt, s.freq, s.dorsal, s.caudal, s.anal);
  updateKoiPairedFins(paired, s.spine, s.up, tl, lb, dt, s.state, s.time, s.speed, s.yawRate, s.activity);
  const barbels = updateKoiBarbels(s.spine, s.up, tl, lb, dt, s.barbelTips);
  s.barbelBase = barbels.base;
  s.barbelTips = barbels.tips;
}

/** Advances the koi simulation by one clamped substep. */
export function stepKoiTick(
  s: KoiSimState,
  paired: KoiPairedFin[],
  tl: number,
  lb: number,
  scale: number,
  seg: number,
  rand: () => number,
  probePoints: () => Float32Array,
  food: FoodAim | null,
  gapeWant: number,
  dt: number,
  sense: KoiSense | null,
  env: KoiEnv,
): void {
  s.time += dt;
  if (sense) s.sense = sense;
  const sn = s.sense;
  const head = s.chain[0];
  const reading = summarizeKoiSense(sn, s.spine, BODY_PROBES, env.iso);
  const { wet, submerged, uSum, sandClear, airAbove, exposed, air } = reading;
  s.debug = { submerged, airAbove, a6: air(6), a7: air(7), a8: air(8), sandClear };

  const h = koiHeading(s.yaw, s.pitch);
  const foodPt = food ? koiFoodPoint(food, scale) : null;
  const beh = stepKoiBehavior({
    dt,
    state: s.state,
    timer: s.timer,
    safeFor: s.safeFor,
    exposed,
    airAbove,
    hasFood: !!food,
    foodPoint: foodPt,
    head,
    heading: h,
    target: s.target,
    burstDir: s.burstDir,
    centroid: sn ? sn.centroid : [0, 0.5 * (env.sandLevel + env.level), 0],
    rand,
  });
  s.timer = beh.timer;
  s.safeFor = beh.safeFor;
  if (beh.transition) enterKoiState(s, beh.transition, env, scale, rand);
  if (beh.pickNewTarget) s.target = koiPickTarget(s, env, scale, rand);

  const avoid = computeKoiAvoidance({
    head,
    spine0Y: s.spine[0][1],
    chain5: s.chain[5],
    heading: h,
    speed: s.speed,
    scale,
    radius: env.radius,
    feeding: s.state === 'feed',
    foodPosY: food ? food.pos[1] : null,
    sn,
    reading,
    probes: sn ? probePoints() : new Float32Array(0),
  });
  const urgency = clamp(len(avoid) / 1.5, 0, 1);
  const want = norm(add(beh.want, avoid));

  const steered = stepKoiSteering({
    dt,
    time: s.time,
    state: s.state,
    tl,
    head,
    heading: h,
    want,
    urgency,
    airAbove,
    foodPoint: foodPt,
    yaw: s.yaw,
    yawRate: s.yawRate,
    pitch: s.pitch,
    pitchRate: s.pitchRate,
    roll: s.roll,
    speed: s.speed,
    activity: s.activity,
    freq: s.freq,
    phase: s.phase,
    amp: s.amp,
  });
  s.yaw = steered.yaw;
  s.yawRate = steered.yawRate;
  s.pitch = steered.pitch;
  s.pitchRate = steered.pitchRate;
  s.roll = steered.roll;
  s.speed = steered.speed;
  s.activity = steered.activity;
  s.freq = steered.freq;
  s.phase = steered.phase;
  s.amp = steered.amp;

  s.drift = stepKoiBuoyancy(s.drift, wet, uSum, submerged, env.gravity, tl, dt);
  const moved = advanceKoiChain(
    s.chain, s.drift, koiHeading(s.yaw, s.pitch), s.speed, seg, dt, env.radius, BODY_PROBES,
    sn ? sn.sand : null, (t) => koiHalfThickness(t, lb),
  );
  s.chain = moved.chain;
  s.drift = moved.drift;
  s.gape = approach(s.gape, gapeWant, dt, gapeWant > s.gape ? 0.06 : 0.18);

  updateKoiPose(s, seg);
  updateKoiFinsState(s, paired, tl, lb, dt);
}
