// Pure frame-step physics for sinking, fluttering, glass-colliding, and eaten fish-food flakes.

import { add, cross, dot, len, mul, norm, rotate, sub, type Vec3 } from '../math/vec3';
import type { ReefGround } from './foodGround';

export const FOOD_RADIUS = 0.0105;
const SINK = 0.011;
const FOLLOW = 0.3;
const AIR_FALL = 1.4;

export interface FoodFeederLike {
  mouthAt(): Vec3;
  ahead(): Vec3;
  readonly reach: number;
}

export interface Flake {
  pos: Vec3;
  vel: Vec3;
  normal: Vec3;
  turn: number;
  spin: Vec3;
  size: number;
  seed: number;
  age: number;
  wet: boolean;
  landed: { at: Vec3; normal: Vec3 } | null;
  notice: number[];
  eater: number;
  eaten: number;
  wander: Vec3;
}

export interface FoodStepEnv {
  rotation: ArrayLike<number>;
  iso: number;
  radius: number;
}

export const foodToSim = (m: ArrayLike<number>, g: Vec3): Vec3 => [
  m[0] * g[0] + m[3] * g[1] + m[6] * g[2],
  m[1] * g[0] + m[4] * g[1] + m[7] * g[2],
  m[2] * g[0] + m[5] * g[1] + m[8] * g[2],
];

export const foodToGlobe = (m: ArrayLike<number>, s: Vec3): Vec3 => [
  m[0] * s[0] + m[1] * s[1] + m[2] * s[2],
  m[3] * s[0] + m[4] * s[1] + m[5] * s[2],
  m[6] * s[0] + m[7] * s[1] + m[8] * s[2],
];

export const randUnitVec = (rand = Math.random): Vec3 => {
  const z = 2 * rand() - 1;
  const a = rand() * Math.PI * 2;
  const r = Math.sqrt(1 - z * z);
  return [r * Math.cos(a), z, r * Math.sin(a)];
};

/** Advances one flake by dt. Returns 'keep', 'gone', or 'eaten'. */
export function stepFoodFlake(
  f: Flake,
  slotIndex: number,
  dt: number,
  probes: Float32Array | null,
  sand: Float32Array | null,
  first: number,
  env: FoodStepEnv,
  feeders: readonly FoodFeederLike[],
  ground: ReefGround | null,
  up: Vec3,
  down: Vec3,
  gl: number,
  rand = Math.random,
): 'keep' | 'gone' | 'eaten' {
  const m = env.rotation;
  f.age += dt;
  const sample = probes && f.age > 0.12 ? (first + slotIndex) * 4 : -1;

  if (f.eater >= 0) {
    const fd = feeders[f.eater];
    f.eaten += dt;
    const mouth = add(fd.mouthAt(), mul(fd.ahead(), -0.15 * fd.reach));
    const to = sub(mouth, f.pos);
    const d = len(to);
    const tau = Math.max(0.025, 0.11 - 0.3 * f.eaten);
    const step = mul(to, 1 - Math.exp(-dt / tau));
    f.vel = mul(step, 1 / dt);
    f.pos = add(f.pos, step);
    const along = norm(to, fd.ahead());
    f.normal = norm(sub(f.normal, mul(along, dot(f.normal, along) * (1 - Math.exp(-dt / 0.05)))), f.normal);
    return d < 0.004 || f.eaten > 0.45 ? 'eaten' : 'keep';
  }

  if (f.landed) {
    f.pos = foodToSim(m, f.landed.at);
    const n = foodToSim(m, f.landed.normal);
    f.normal = norm(add(f.normal, mul(sub(dot(f.normal, n) < 0 ? mul(n, -1) : n, f.normal), 1 - Math.exp(-dt / 0.25))), n);
    f.vel = [0, 0, 0];
    f.spin = [0, 0, 0];
    return 'keep';
  }

  let water: Vec3 = [0, 0, 0];
  let wet = f.wet;
  if (sample >= 0 && probes) {
    wet = probes[sample + 3] > env.iso;
    water = [probes[sample], probes[sample + 1], probes[sample + 2]];
  }
  if (wet && !f.wet) f.vel = mul(f.vel, 0.3);
  f.wet = wet;

  if (wet) {
    const lean = sub(f.normal, mul(up, dot(f.normal, up)));
    const flutter = mul(lean, 0.6 * SINK * Math.sin(f.age * 2.3 + f.seed * 9));
    const want = add(add(water, mul(down, SINK * (0.85 + 0.3 * f.seed))), flutter);
    f.vel = add(f.vel, mul(sub(want, f.vel), 1 - Math.exp(-dt / FOLLOW)));
    if (rand() < dt * 0.4) f.wander = mul(randUnitVec(rand), 0.5 + 0.7 * rand());
    const flatten = mul(cross(f.normal, dot(f.normal, up) >= 0 ? up : down), 1.2);
    const spinWant = add(f.wander, flatten);
    f.spin = add(f.spin, mul(sub(spinWant, f.spin), 1 - Math.exp(-dt / 0.5)));
  } else {
    f.vel = add(f.vel, mul(down, gl * dt));
    const v = len(f.vel);
    if (v > AIR_FALL) f.vel = mul(f.vel, AIR_FALL / v);
    f.spin = mul(f.spin, Math.exp(-dt * 0.5));
  }
  f.pos = add(f.pos, mul(f.vel, dt));
  const w = len(f.spin);
  if (w > 1e-6) {
    const axis = mul(f.spin, 1 / w);
    f.turn += dot(axis, f.normal) * w * dt;
    f.normal = norm(rotate(f.normal, axis, w * dt), f.normal);
  }

  const r = FOOD_RADIUS * f.size;
  const pr = len(f.pos);
  const lim = env.radius - r - 0.004;
  if (pr > lim) {
    const n = mul(f.pos, 1 / pr);
    f.pos = mul(n, lim);
    const out = dot(f.vel, n);
    if (out > 0) f.vel = sub(f.vel, mul(n, out));
  }

  if (sample >= 0 && sand && f.pos[1] - 0.25 * r < sand[first + slotIndex]) {
    f.landed = { at: foodToGlobe(m, [f.pos[0], sand[first + slotIndex] + 0.002, f.pos[2]]), normal: foodToGlobe(m, up) };
  } else if (ground) {
    const c = ground.contact(foodToGlobe(m, f.pos), r);
    if (c) f.landed = c;
  }
  return 'keep';
}
