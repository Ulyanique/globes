// Fish food: flakes dropped into the koi's and the clownfish's globes with a right-click. Each
// pops into being (a little spring of a pop, a small push), then all but floats: carried by the
// water (sampled at a probe each), sinking very slowly, fluttering and tumbling as a thin flake
// does. Out of the water it falls in. One that reaches the sand, the rock, a coral or the
// anemone's crown settles there. The fish notice a flake a moment after it appears, swim to it
// and eat it: in reach of a fish's mouth (open, sucking), the flake is drawn in with the water,
// turning edge-on and quickening as it goes, and is gone.
//
// Flakes live in the sim frame (the fish's: world axes, the globe's centre at the origin); one
// that has settled keeps its place in the globe frame (it turns with the globe). The renderer
// traces them from the fish's pose texture (row 0, texels FOOD_TEXEL on: see foodWGSL).

import { KOI_TEX_WIDTH } from './koiWGSL';
import type { Crown } from './Clownfish';
import { dot, len, mul, sub, type Vec3 } from '../math/vec3';
import { ReefGround } from './foodGround';
import { FOOD_RADIUS, randUnitVec, stepFoodFlake, type Flake } from './foodPhysics';
import { FOOD_MAX, FOOD_TEXEL, FOOD_TEXELS, foodWGSL } from './foodWGSL';

export { FOOD_MAX, FOOD_TEXEL, foodWGSL };

/** Flake radius (units: the glass's radius is 1), and how it varies. */
const RADIUS = FOOD_RADIUS;

/** A fish that eats flakes. */
export interface Feeder {
  /** Its mouth (sim frame), and which way it faces. */
  mouthAt(): Vec3;
  ahead(): Vec3;
  /** How far from its mouth it can suck a flake in. */
  readonly reach: number;
  /** Not interested just now (fleeing, hiding). */
  busy(): boolean;
  /** Set each frame: the flake it is after (sim frame), or null. */
  food: FoodAim | null;
  /** Set each frame: how wide to open its mouth (0..1). */
  gapeWant: number;
}

export interface FoodAim {
  pos: Vec3;
  vel: Vec3;
  /** It has settled (on the sand, the rock, a coral or the crown). */
  landed: boolean;
}

export interface FoodEnv {
  /** Globe frame to sim frame (column-major 3x3). */
  rotation: ArrayLike<number>;
  /** Effective gravity in the sim frame. */
  gravity: readonly [number, number, number];
  /** Water density at the surface level. */
  iso: number;
  /** Inner radius of the glass. */
  radius: number;
}

const randUnit = (): Vec3 => randUnitVec();

export class FishFood {
  /** Fixed slots (a flake's slot is its probe), empty or not. */
  private slots: (Flake | null)[] = new Array<Flake | null>(FOOD_MAX).fill(null);
  private ground: ReefGround | null = null;
  private readonly data = new Float32Array(FOOD_TEXELS * 4);
  /** Right-clicks drop food (the koi's and the reef's globes). */
  enabled = false;
  /** Flakes eaten so far (for testing). */
  eatenCount = 0;

  /** In the reef globe, flakes also settle on the anemone's crown, the rock and the corals. */
  setReef(crown: Crown | null): void {
    this.ground = crown ? new ReefGround(crown) : null;
  }

  clear(): void {
    this.slots.fill(null);
  }

  private get flakes(): Flake[] {
    return this.slots.filter((f): f is Flake => f !== null);
  }

  get count(): number {
    return this.flakes.length;
  }

  /** A new flake at p (sim frame), for `fish` fish to notice. */
  spawn(p: Vec3, fish: number): boolean {
    const slot = this.slots.indexOf(null);
    if (!this.enabled || slot < 0) return false;
    const kick = mul(randUnit(), 0.05);
    kick[1] = Math.abs(kick[1]) * 0.6 + 0.01;
    this.slots[slot] = {
      pos: [...p],
      vel: kick,
      normal: randUnit(),
      turn: Math.random() * Math.PI * 2,
      spin: mul(randUnit(), 7),
      size: 0.8 + 0.45 * Math.random(),
      seed: Math.random(),
      age: 0,
      wet: true,
      landed: null,
      // (Almost always within a second or two; now and then one takes a little longer.)
      notice: Array.from({ length: fish }, () => (Math.random() < 0.9 ? 0.35 + 1.1 * Math.random() : 1.5 + 2.5 * Math.random())),
      eater: -1,
      eaten: 0,
      wander: mul(randUnit(), 0.8),
    };
    return true;
  }

  /** Where the water should be sampled for each flake (xyz + pad), FOOD_MAX points. */
  probePoints(): Float32Array {
    const out = new Float32Array(FOOD_MAX * 4);
    this.slots.forEach((f, i) => {
      if (f) out.set([f.pos[0], f.pos[1], f.pos[2], 0], 4 * i);
    });
    return out;
  }

  /** Before the fish move: what each is after (the nearest flake it has noticed, keeping to the
   *  one it already chose). */
  aim(feeders: readonly Feeder[]): void {
    feeders.forEach((fd, fi) => {
      fd.food = null;
      fd.gapeWant = 0;
      if (fd.busy()) return;
      const m = fd.mouthAt();
      let best: Flake | null = null;
      let bestD = Infinity;
      for (const f of this.flakes) {
        if (f.eater >= 0 || f.age < f.notice[fi]) continue;
        const d = len(sub(f.pos, m));
        if (d < bestD) {
          best = f;
          bestD = d;
        }
      }
      if (!best) return;
      fd.food = { pos: [...best.pos], vel: [...best.vel], landed: best.landed !== null };
      // Opening up as it closes in.
      if (bestD < 2.2 * fd.reach) fd.gapeWant = 0.6;
    });
    // (A flake being eaten: its eater keeps its mouth wide.)
    for (const f of this.flakes) if (f.eater >= 0 && feeders[f.eater]) feeders[f.eater].gapeWant = 1;
  }

  /**
   * After the fish move: the flakes drift, sink, settle, and are eaten. probes: every creature's
   * samples (FluidSim.koiSense: xyzw water velocity and density per probe), these flakes' from
   * probe `first` on; sand: the sand's height under each probe.
   */
  update(dtIn: number, probes: Float32Array | null, sand: Float32Array | null, first: number, env: FoodEnv, feeders: readonly Feeder[]): void {
    // (A slow frame in steps of at most 1/30 s: the flakes keep real time.)
    const n = Math.ceil(dtIn * 30 - 1e-6);
    for (let i = 0; i < n; i++) this.tick(dtIn / n, probes, sand, first, env, feeders);
  }

  private tick(dt: number, probes: Float32Array | null, sand: Float32Array | null, first: number, env: FoodEnv, feeders: readonly Feeder[]): void {
    const gl = len([env.gravity[0], env.gravity[1], env.gravity[2]]);
    const down: Vec3 = gl > 1e-6 ? [env.gravity[0] / gl, env.gravity[1] / gl, env.gravity[2] / gl] : [0, -1, 0];
    const up = mul(down, -1);

    // Caught: in reach of a fish's mouth, in front of it.
    for (const f of this.flakes) {
      if (f.eater >= 0) continue;
      feeders.forEach((fd, fi) => {
        if (f.eater >= 0 || fd.busy() || f.age < f.notice[fi]) return;
        const to = sub(f.pos, fd.mouthAt());
        // (A flake lying below the mouth is sucked up from further: the pull reaches down.)
        const d = f.landed && to[1] < 0 ? Math.hypot(to[0], 0.4 * to[1], to[2]) : len(to);
        if (d < fd.reach && (d < 0.35 * fd.reach || dot(fd.ahead(), to) > -0.15 * len(to))) {
          f.eater = fi;
          f.eaten = 0;
        }
      });
    }

    this.slots = this.slots.map((f, i) => (f && this.step(f, i, dt, probes, sand, first, env, feeders, up, down, gl) ? f : null));
  }

  /** One flake's frame (false: it is gone). */
  private step(f: Flake, i: number, dt: number, probes: Float32Array | null, sand: Float32Array | null, first: number, env: FoodEnv, feeders: readonly Feeder[], up: Vec3, down: Vec3, gl: number): boolean {
    const res = stepFoodFlake(f, i, dt, probes, sand, first, env, feeders, this.ground, up, down, gl);
    if (res === 'eaten') {
      this.eatenCount++;
      return false;
    }
    return res === 'keep';
  }

  /** The flakes into texels FOOD_TEXEL.. of the pose texture's first row. */
  write(device: GPUDevice, texture: GPUTexture): void {
    const d = this.data;
    d.fill(0);
    d[0] = this.flakes.length;
    this.flakes.forEach((f, k) => {
      // Pop: from nothing, overshooting a little, settling (a quick spring); a little smaller as
      // it goes into a mouth.
      const pop = 1 - Math.exp(-f.age / 0.06) * Math.cos(f.age * 19);
      const gulp = f.eater >= 0 ? 1 - 0.3 * Math.min(f.eaten / 0.3, 1) : 1;
      const r = RADIUS * f.size * pop * gulp;
      const o = 4 * (1 + 2 * k);
      d.set([f.pos[0], f.pos[1], f.pos[2], Math.max(r, 1e-5)], o);
      // (Normal scaled by 1 + its turn as a fraction of a full turn: the shader takes both apart.)
      const t = (((f.turn / (Math.PI * 2)) % 1) + 1) % 1;
      const s = 1 + Math.min(t, 0.999);
      d.set([f.normal[0] * s, f.normal[1] * s, f.normal[2] * s, f.seed], o + 4);
    });
    device.queue.writeTexture({ texture, origin: [FOOD_TEXEL, 0] }, d, { bytesPerRow: FOOD_TEXELS * 16 }, [FOOD_TEXELS, 1]);
  }
}

// FOOD_TEXEL.. must fit in the pose row.
if (FOOD_TEXEL + FOOD_TEXELS > KOI_TEX_WIDTH) throw new Error('fish food: no room in the pose texture');
