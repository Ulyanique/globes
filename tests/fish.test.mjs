import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { withVite } from './helpers.mjs';

describe('shared math and fish helpers', () => {
  it('flushes the koi visibility bit immediately when a scene hides or shows it', async () => {
    const saved = globalThis.GPUTextureUsage;
    globalThis.GPUTextureUsage = { TEXTURE_BINDING: 4, COPY_DST: 8 };
    try {
      await withVite(async (load) => {
        const [{ Koi }, { fishConfig, globeConfig }, { KOI_TEXEL }] = await Promise.all([
          load('/src/fish/Koi.ts'), load('/src/config.ts'), load('/src/fish/koiWGSL.ts'),
        ]);
        const writes = [];
        const device = {
          createTexture: () => ({}),
          queue: { writeTexture: (_dst, data) => writes.push(new Float32Array(data)) },
        };
        const env = { radius: globeConfig.innerRadius, level: 0.2, sandLevel: -0.8, gravity: [0, -24, 0], iso: 0.5 };
        const fish = new Koi(device, fishConfig, env);
        const visibleBit = 4 * KOI_TEXEL.misc + 1;
        assert.equal(writes.length, 1);
        assert.equal(writes[0][visibleBit], 1);
        fish.setVisible(false);
        assert.equal(writes.length, 2);
        assert.equal(writes[1][visibleBit], 0);
        fish.update(1 / 60, null, env);
        assert.equal(writes.length, 2, 'hidden koi should not tick or upload a pose');
        fish.setVisible(false);
        assert.equal(writes.length, 2, 'unchanged visibility should not upload again');
        fish.setVisible(true);
        assert.equal(writes.length, 3);
        assert.equal(writes[2][visibleBit], 1);
      });
    } finally {
      if (saved === undefined) delete globalThis.GPUTextureUsage;
      else globalThis.GPUTextureUsage = saved;
    }
  });
  it('mulberry32 is deterministic and stays in [0, 1)', async () => {
    await withVite(async (load) => {
      const { mulberry32 } = await load('/src/math/random.ts');
      const a = mulberry32(42);
      const b = mulberry32(42);
      const seqA = Array.from({ length: 16 }, () => a());
      const seqB = Array.from({ length: 16 }, () => b());
      assert.deepEqual(seqA, seqB);
      assert.ok(seqA.every((v) => v >= 0 && v < 1));
      const c = mulberry32(43);
      assert.notEqual(c(), seqA[0]);
    });
  });

  it('vec3 helpers preserve orthogonality, fallbacks, wrapping, and smoothstep', async () => {
    await withVite(async (load) => {
      const v = await load('/src/math/vec3.ts');
      const r = v.rotate([1, 0, 0], [0, 0, 1], Math.PI / 2);
      assert.ok(Math.abs(r[0]) < 1e-12 && Math.abs(r[1] - 1) < 1e-12 && Math.abs(r[2]) < 1e-12);
      assert.deepEqual(v.norm([0, 0, 0], [1, 0, 0]), [1, 0, 0]);
      assert.deepEqual(v.unit([0, 0, 0]), [0, 0, 0]);
      assert.ok(Math.abs(v.len(v.norm([3, 4, 0])) - 1) < 1e-12);
      assert.ok(Math.abs(v.wrap(3 * Math.PI) - Math.PI) < 1e-12 || Math.abs(v.wrap(3 * Math.PI) + Math.PI) < 1e-12);
      assert.equal(v.smooth01(-1), 0);
      assert.equal(v.smooth01(0.5), 0.5);
      assert.equal(v.smooth01(2), 1);
      assert.ok(Math.abs(v.approach(0, 10, 1, 1) - 10 * (1 - Math.exp(-1))) < 1e-12);
    });
  });

  it('clownShape evaluates finite profiles and interpolates Crown height bins', async () => {
    await withVite(async (load) => {
      const { clownProf, clownSection, Crown } = await load('/src/fish/clownShape.ts');
      assert.equal(clownProf(0, 0.2, 0.4, 0.1, 0.4), 0);
      assert.equal(clownProf(1, 0.2, 0.4, 0.1, 0.4), 0.1);
      const [hw, hh, zc] = clownSection(0.4);
      assert.ok(hw > 0 && hh > 0 && Number.isFinite(zc));

      const anemone = {
        foot: [0, -0.5, 0],
        tentacleCount: 2,
        nodeCount: 4,
        // 2 tentacles * 2 nodes * 4 floats; tip indices are k=1 and k=3.
        pos: new Float32Array([
          0, -0.5, 0, 1,
          0.01, -0.2, 0, 1,
          0, -0.5, 0, 1,
          0.45, -0.35, 0, 1,
        ]),
      };
      const crown = new Crown(anemone);
      assert.deepEqual(crown.foot, [0, -0.5, 0]);
      assert.ok(Math.abs(crown.height(0) - 0.3) < 1e-6);
      assert.ok(Math.abs(crown.height(0.48) - 0.15) < 1e-6);
    });
  });

  it('pose helpers build orthonormal frames and pack spine, fins, and bake box', async () => {
    await withVite(async (load) => {
      const { KOI_SPINE, KOI_TEXEL, KOI_TEX_WIDTH } = await load('/src/fish/koiWGSL.ts');
      const { dot, len } = await load('/src/math/vec3.ts');
      const { fishBoxAxes, spineFrameAt, writeBoxFromAxes, writePairedFins, writeSpineCore } = await load('/src/fish/pose.ts');

      const TL = 0.3;
      const LB = 0.24;
      const seg = TL / (KOI_SPINE - 1);
      const spine = Array.from({ length: KOI_SPINE }, (_, i) => [i * seg, 0, 0]);
      const lateral = Array.from({ length: KOI_SPINE }, (_, i) => i * 0.01);
      const frame = spineFrameAt(spine, [0, 1, 0], seg, seg * 3.5, [0, 1, 0]);
      assert.ok(Math.abs(frame.p[0] - seg * 3.5) < 1e-12);
      assert.ok(Math.abs(dot(frame.t, frame.u)) < 1e-12);
      assert.ok(Math.abs(len(frame.r) - 1) < 1e-12);

      const d = new Float32Array(KOI_TEX_WIDTH * 4);
      const root = writeSpineCore(d, 0, spine, lateral, [0, 1, 0], TL, LB, 0.5);
      assert.deepEqual(root, spine[6]);
      assert.equal(d[4 * KOI_TEXEL.root + 3], Math.fround(TL));
      assert.equal(d[4 * KOI_TEXEL.up + 3], Math.fround(LB));
      assert.ok(d[4 * KOI_TEXEL.bound + 3] > 0.5 * LB);

      writePairedFins(d, 0, root, LB, [
        { origin: [0.1, 0.02, 0.03], length: 0.2, span: [1, 0, 0], flex: 0.1, chord: [0, 1, 0], phase: 1.5 },
      ]);
      assert.equal(d[4 * KOI_TEXEL.fins + 3], Math.fround(0.2 * LB));
      assert.equal(d[4 * (KOI_TEXEL.fins + 1) + 3], Math.fround(0.1));
      assert.equal(d[4 * (KOI_TEXEL.fins + 2) + 3], Math.fround(1.5));

      // Collinear up triggers fallback orthogonalization cleanly.
      const axes = fishBoxAxes(spine, [1, 0, 0], [0, 1, 0]);
      assert.ok(Math.abs(dot(axes[0], axes[1])) < 1e-12);
      assert.ok(Math.abs(dot(axes[1], axes[2])) < 1e-12);
      writeBoxFromAxes(d, 0, axes, [-1, -2, -3], [1, 2, 3], [32, 16, 16]);
      assert.equal(d[4 * KOI_TEXEL.box + 3], Math.fround(6 / 16));
      assert.equal(d[4 * (KOI_TEXEL.box + 1) + 3], 1);
      assert.equal(d[4 * (KOI_TEXEL.box + 2) + 3], 2);
      assert.equal(d[4 * (KOI_TEXEL.box + 3) + 3], 3);
    });
  });

  it('clownSpots transforms coordinates, avoids partner spot, and plans swim loops', async () => {
    await withVite(async (load) => {
      const { aroundCrown, globeToSim, pickClownSpot, planClownSwim } = await load('/src/fish/clownSpots.ts');
      const { mulberry32 } = await load('/src/math/random.ts');

      // 90 deg rotation around Z in column-major 3x3: +x -> +y, +y -> -x.
      const rotZ = [0, 1, 0, -1, 0, 0, 0, 0, 1];
      assert.deepEqual(globeToSim(rotZ, [1, 0, 0]), [0, 1, 0]);
      assert.deepEqual(globeToSim(rotZ, [0, 1, 0]), [-1, 0, 0]);

      const crown = { foot: [0.1, -0.5, 0.2], height: () => 0.3 };
      const pt = aroundCrown(crown, 0.2, 0, 0.1);
      assert.ok(Math.abs(pt[0] - 0.3) < 1e-12 && Math.abs(pt[1] + 0.4) < 1e-12 && Math.abs(pt[2] - 0.2) < 1e-12);

      const current = { rho: 0.1, theta: Math.PI / 2, yaw: 0, pitch: 0.4 };
      const partner = { rho: 0.15, theta: Math.PI / 2, yaw: 0, pitch: 0.4 };
      const rand = mulberry32(123);
      const picked = pickClownSpot(current, partner, false, false, rand);
      const d = Math.hypot(
        picked.rho * Math.cos(picked.theta) - partner.rho * Math.cos(partner.theta),
        picked.rho * Math.sin(picked.theta) - partner.rho * Math.sin(partner.theta),
      );
      assert.ok(d >= 0.12 || picked === current);

      const path = planClownSwim(crown, Math.PI / 2, rand);
      assert.ok(path.length >= 2 && path.length <= 4);
      assert.ok(path.every((p) => p.every(Number.isFinite)));
    });
  });

  it('koiSense summarizes water probes and steers away from glass, sand, and air', async () => {
    await withVite(async (load) => {
      const { computeKoiAvoidance, summarizeKoiSense } = await load('/src/fish/koiSense.ts');
      const bodyProbes = [0, 1];
      const spine = [[0, 0.1, 0], [0, 0.1, 0]];
      const probes = new Float32Array(16 * 4);
      const sand = new Float32Array(16).fill(-0.2);
      // Probe 0 submerged, probe 1 dry, probe 6 in air above.
      probes[0] = 0.4;
      probes[3] = 1.0;
      probes[4 + 3] = 0.0;
      probes[4 * 6 + 3] = 0.0;
      const sn = { probes, sand };

      const reading = summarizeKoiSense(sn, spine, bodyProbes, 0.5);
      assert.equal(reading.wet, 1);
      assert.equal(reading.submerged, 0.5);
      assert.ok(Math.abs(reading.uSum[0] - Math.fround(0.4)) < 1e-6);
      assert.equal(reading.airAbove, 1);
      assert.equal(reading.exposed, true);

      const avoid = computeKoiAvoidance({
        head: [0.95, 0.1, 0],
        spine0Y: 0.1,
        chain5: [0.7, 0.1, 0],
        heading: [1, 0, 0],
        speed: 0.2,
        scale: 1,
        radius: 1.0,
        feeding: false,
        foodPosY: null,
        sn,
        reading,
        probes,
      });
      assert.ok(avoid[0] < 0, 'glass avoidance steers inward along -x');
      assert.ok(avoid[1] < 0, 'overhead air steers downward along -y');
    });
  });

  it('koi probe/chain/freeDistance and clown probe/water helpers preserve bounds and startle rules', async () => {
    await withVite(async (load) => {
      const { advanceKoiChain, buildKoiProbePoints, koiFreeDistance } = await load('/src/fish/koiSense.ts');
      const { buildClownProbePoints, summarizeClownWater } = await load('/src/fish/clownSpots.ts');

      const spine = Array.from({ length: 12 }, (_, i) => [0.5 - i * 0.05, 0, 0]);
      const kp = buildKoiProbePoints(16, spine, [0, 3, 6, 9, 11], [1, 0, 0], 1);
      assert.equal(kp.length, 64);
      assert.ok(kp[4 * 8] > spine[0][0], 'forward probe extends ahead of snout');

      const dGlass = koiFreeDistance([0, 0, 0], [1, 0, 0], 1, -0.8, 0.8, 1);
      assert.ok(Math.abs(dGlass - 0.86) < 1e-12);
      const dTop = koiFreeDistance([0, 0.5, 0], [0, 1, 0], 1, -0.8, 0.8, 1);
      assert.ok(Math.abs(dTop - 0.18) < 1e-12);

      const sand = new Float32Array(12).fill(0.0);
      const moved = advanceKoiChain(
        [[0.98, -0.05, 0], [0.9, -0.05, 0]],
        [1, -1, 0],
        [1, 0, 0],
        0.1,
        0.08,
        0.1,
        1.0,
        [0, 1],
        sand,
        () => 0.05,
      );
      assert.ok(Math.hypot(...moved.chain[0]) < 1.0, 'head stays inside glass');
      assert.ok(moved.chain[0][1] >= 0.05, 'head stays above sand');
      assert.equal(moved.drift[1], 0, 'downward drift zeroes on sand contact');

      const cp = buildClownProbePoints(7, spine, [1, 0, 0], [0, 1, 0], 0.2);
      assert.equal(cp.length, 28);
      const probes = new Float32Array(7 * 4);
      probes[0] = 0.2;
      probes[3] = 1;
      probes[4 * 3 + 3] = 1;
      probes[4 * 4 + 3] = 1;
      const calm = summarizeClownWater(probes, 0.5, [0.1, 0, 0], false, 0.5);
      assert.equal(calm.startled, false);
      assert.equal(calm.airAbove, 0);
      assert.ok(Math.abs(calm.water[0] - Math.fround(0.2)) < 1e-6);

      const rushed = summarizeClownWater(probes, 0.5, [0.6, 0, 0], false, 0.5);
      assert.equal(rushed.startled, true);
      probes[4 * 3 + 3] = 0;
      const exposed = summarizeClownWater(probes, 0.5, [0, 0, 0], false, 0.5);
      assert.equal(exposed.airAbove, 1);
      assert.equal(exposed.startled, true);
    });
  });

  it('pickKoiTarget uses scale rather than loop index for glass clearance', async () => {
    await withVite(async (load) => {
      const { pickKoiTarget } = await load('/src/fish/koiMotion.ts');
      const { len } = await load('/src/math/vec3.ts');
      const scale = 0.8;
      // Constant RNG returning 0.999 forces rr ~= rMax on every attempt;
      // previously k >= 5 collapsed rMax to 0.05 and rejected points via radius - 0.2 * k.
      // With scale = 0.8, all candidates stay strictly inside radius - 0.2 * scale.
      const calls = [0.5, 0.0, 0.99, 0.9];
      let idx = 0;
      const target = pickKoiTarget({
        head: [0, 0, 0],
        heading: [1, 0, 0],
        centroid: [0, 0, 0],
        radius: 1.0,
        sandLevel: -0.7,
        level: 0.7,
        scale,
        rand: () => calls[idx++ % calls.length],
      });
      assert.ok(len(target) <= 1.0 - 0.2 * scale + 1e-12);
      assert.ok(Math.hypot(target[0], target[2]) > 0.5, 'valid outer-water candidate must not be collapsed by loop index');
    });
  });

  it('clownSteer, koiSteer, and foodPhysics preserve pitch limits, glide drag, glass clamp, and eating', async () => {
    await withVite(async (load) => {
      const { steerClownMotion } = await load('/src/fish/clownSteer.ts');
      const { stepKoiSteering } = await load('/src/fish/koiSteer.ts');
      const { FOOD_RADIUS, stepFoodFlake } = await load('/src/fish/foodPhysics.ts');
      const { len } = await load('/src/math/vec3.ts');

      const cs = steerClownMotion({
        dt: 0.1,
        state: 'venture',
        nestled: false,
        tl: 0.2,
        head: [0, 0, 0],
        vel: [0, 0, 0],
        facing: [1, 0, 0],
        up: [0, 1, 0],
        swing: [0, 0, 0],
        turnRate: 0,
        roll: 0,
        want: [0, 1, 0],
        spotFacing: [1, 0, 0],
        speed: 0.3,
        accel: 1,
        water: [0, 0, 0],
        airAbove: 0.5,
        partner: { head: [0.02, 0, 0], tl: 0.2 },
        foodPos: null,
      });
      assert.ok(cs.vel[0] < 0, 'partner repulsion pushes fish away along -x');
      assert.ok(cs.head[1] < 0.05, 'airAbove keeps fish diving below air');
      assert.ok(Math.abs(cs.facing[1]) <= Math.sin(0.62) + 1e-6);

      const glide = stepKoiSteering({
        dt: 0.2,
        time: 0,
        state: 'glide',
        tl: 0.3,
        head: [0, 0, 0],
        heading: [1, 0, 0],
        want: [1, 0.9, 0],
        urgency: 0,
        airAbove: 0.5,
        foodPoint: null,
        yaw: 0,
        yawRate: 0,
        pitch: 0,
        pitchRate: 0,
        roll: 0,
        speed: 0.2,
        activity: 0.5,
        freq: 2,
        phase: 0,
        amp: 0.02,
      });
      assert.ok(glide.speed < 0.2 && glide.speed >= 0.05 * 0.3, 'glide decays speed down to floor');
      assert.ok(glide.pitch < 0, 'airAbove pitches koi downward');

      const baseFlake = () => ({
        pos: [0.995, 0, 0],
        vel: [2, 0, 0],
        normal: [0, 1, 0],
        turn: 0,
        spin: [0, 0, 0],
        size: 1,
        seed: 0.5,
        age: 0.2,
        wet: false,
        landed: null,
        notice: [],
        eater: -1,
        eaten: 0,
        wander: [0, 0, 0],
      });
      const fGlass = baseFlake();
      assert.equal(stepFoodFlake(fGlass, 0, 0.1, null, null, 0, { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], iso: 0.5, radius: 1 }, [], null, [0, 1, 0], [0, -1, 0], 9.8, () => 0.5), 'keep');
      assert.ok(len(fGlass.pos) <= 1 - FOOD_RADIUS - 0.004 + 1e-6);

      const fLand = baseFlake();
      fLand.pos = [0, -0.5, 0];
      fLand.vel = [0, 0, 0];
      const probes = new Float32Array([0, 0, 0, 1]);
      const sand = new Float32Array([-0.4]);
      assert.equal(stepFoodFlake(fLand, 0, 0.016, probes, sand, 0, { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], iso: 0.5, radius: 1 }, [], null, [0, 1, 0], [0, -1, 0], 9.8, () => 0.5), 'keep');
      assert.ok(fLand.landed !== null, 'flake settles on sand');

      const fEat = baseFlake();
      fEat.pos = [-0.014, 0, 0];
      fEat.eater = 0;
      const feeders = [{ mouthAt: () => [0, 0, 0], ahead: () => [1, 0, 0], reach: 0.1 }];
      assert.equal(stepFoodFlake(fEat, 0, 0.05, null, null, 0, { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], iso: 0.5, radius: 1 }, feeders, null, [0, 1, 0], [0, -1, 0], 9.8, () => 0.5), 'eaten');
    });
  });
});

describe('koiTick and clownTick helpers', () => {
  it('computes koi heading, food targets, state transitions, and spine poses', async () => {
    await withVite(async (load) => {
      const { koiHeading, koiFoodPoint, enterKoiState, updateKoiPose } = await load('/src/fish/koiTick.ts');
      const { mulberry32 } = await load('/src/math/random.ts');

      const h = koiHeading(0, 0);
      assert.deepEqual(h, [1, 0, 0]);
      const aim = { pos: [0.1, 0.2, 0.3], vel: [1, 0, 0], landed: false };
      assert.ok(Math.abs(koiFoodPoint(aim, 1)[0] - 0.5) < 1e-9);
      const landed = { pos: [0, -0.3, 0], vel: [1, 0, 0], landed: true };
      assert.ok(Math.abs(koiFoodPoint(landed, 2)[1] - (-0.2)) < 1e-9);

      const { KOI_SPINE } = await load('/src/fish/koiWGSL.ts');
      const chain = Array.from({ length: KOI_SPINE }, (_, i) => [-i * 0.02, 0, 0]);
      const state = {
        chain,
        spine: [],
        lateral: [],
        yaw: 0,
        pitch: 0,
        roll: 0,
        yawRate: 0,
        pitchRate: 0,
        speed: 0.1,
        drift: [0, 0, 0],
        phase: 0,
        freq: 2,
        amp: 0.04,
        activity: 0.5,
        up: [0, 1, 0],
        state: 'glide',
        timer: 0,
        target: [0, 0, 0],
        burstDir: [1, 0, 0],
        safeFor: 5,
        time: 0,
        sense: null,
        gape: 0,
        dorsal: { raise: 0, phase: 0 },
        caudal: { spread: 0, phase: 0 },
        anal: { raise: 0 },
        barbelTips: [],
        barbelBase: [],
        debug: {},
      };
      const env = { radius: 0.98, sandLevel: -0.6, level: 0.6 };
      enterKoiState(state, 'cruise', env, 1, mulberry32(3));
      assert.equal(state.state, 'cruise');
      assert.ok(state.timer >= 4 && state.timer <= 9);
      assert.ok(state.target.every(Number.isFinite));

      enterKoiState(state, 'escape', env, 1, mulberry32(4));
      assert.equal(state.safeFor, 0);
      assert.equal(state.timer, 99);

      updateKoiPose(state, 0.02);
      assert.equal(state.spine.length, chain.length);
      assert.equal(state.lateral.length, chain.length);
      assert.ok(state.up.every(Number.isFinite));
    });
  });

  it('computes clownfish spot transforms, straightens pose, and coordinates partner follow', async () => {
    await withVite(async (load) => {
      const { Crown } = await load('/src/fish/clownShape.ts');
      const { clownSpotHead, clownSpotFacing, straightenClownState, enterClownState } = await load('/src/fish/clownTick.ts');
      const { mulberry32 } = await load('/src/math/random.ts');

      const crown = new Crown({
        foot: [0, -0.5, 0],
        tentacleCount: 2,
        nodeCount: 4,
        pos: new Float32Array([
          0, -0.5, 0, 1,
          0.01, -0.2, 0, 1,
          0, -0.5, 0, 1,
          0.45, -0.35, 0, 1,
        ]),
      });
      const id = [1, 0, 0, 0, 1, 0, 0, 0, 1];
      const state = {
        spot: { rho: 0.5, theta: 0, yaw: 0, pitch: 0 },
        look: 0,
        dip: 0,
        head: [0, 0, 0],
        lastHead: [0, 0, 0],
        facing: [1, 0, 0],
        swing: [0.1, 0.1, 0.1],
        trail: [],
        bodyDir: [],
        bodySpin: 0,
        spine: [],
        lateral: [],
        state: 'peek',
        timer: 0,
        calmFor: 3,
        followIn: 2,
        path: [],
      };
      const peekHead = clownSpotHead(state, crown, id, 0);
      const hiddenHead = clownSpotHead(state, crown, id, 0.1);
      assert.ok(hiddenHead[1] < peekHead[1], 'deeper offset lowers clownfish head into the crown');
      const facing = clownSpotFacing(state, id);
      assert.ok(Math.abs(Math.hypot(...facing) - 1) < 1e-6);

      state.head = peekHead;
      state.facing = facing;
      straightenClownState(state, 0.18);
      assert.deepEqual(state.swing, [0, 0, 0]);
      assert.ok(state.trail.length > 0 && state.bodyDir.length > 0);

      const partner = { state: 'peek', followIn: -1 };
      enterClownState(state, 'venture', crown, undefined, partner, mulberry32(1));
      assert.equal(state.state, 'venture');
      assert.equal(state.timer, 12);
      assert.ok(state.path.length > 0);
      enterClownState(state, 'hide', crown, undefined, null, mulberry32(2));
      assert.equal(state.calmFor, 0);
      enterClownState(state, 'feed', crown, undefined, null, mulberry32(3));
      assert.equal(state.followIn, -1);
      assert.equal(state.timer, 99);
    });
  });
});
