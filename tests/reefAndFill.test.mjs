import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { withVite } from './helpers.mjs';

describe('reef rock and sand rest height', () => {
  it('evaluates finite, physically shaped rock and sand surfaces', async () => {
    await withVite(async (load) => {
      const { PERCH, rockHeight, sandRestHeight } = await load('/src/reef/rock.ts');
      const centerRock = rockHeight(PERCH[0], PERCH[1]);
      const outerRock = rockHeight(0.85, 0.85);
      assert.ok(Number.isFinite(centerRock) && Number.isFinite(outerRock));
      assert.ok(centerRock > outerRock, 'rock outcrop must sit higher at the anemone perch than near the rim');

      const centerSand = sandRestHeight(PERCH[0], PERCH[1]);
      const rimSand = sandRestHeight(0.9, 0);
      assert.ok(Number.isFinite(centerSand) && Number.isFinite(rimSand));
      assert.ok(centerSand > rimSand, 'sand heap should be higher around the anemone than at the glass');
    });
  });
});

describe('fillHeight', () => {
  it('is monotonic and matches exact spherical cap milestones', async () => {
    await withVite(async (load) => {
      const { fillHeight } = await load('/src/sim/FluidSim.ts');
      const R = 0.99125;
      assert.ok(Math.abs(fillHeight(R, 0)) < 1e-6);
      assert.ok(Math.abs(fillHeight(R, 0.5) - R) < 1e-6);
      assert.ok(Math.abs(fillHeight(R, 1) - 2 * R) < 1e-6);
      assert.ok(fillHeight(R, 0.25) < fillHeight(R, 0.5));
      assert.ok(fillHeight(R, 0.5) < fillHeight(R, 0.75));
    });
  });
});

describe('kelpGeometry', () => {
  it('lays out plants inside the bed and generates blade specs with a tip blade', async () => {
    await withVite(async (load) => {
      const { BLADE_ROWS, bladeRowWidth, bladeShape, generateFrondBlades, plantsOf } = await load('/src/kelp/kelpGeometry.ts');
      const { mulberry32 } = await load('/src/math/random.ts');

      assert.equal(bladeShape(0, 0.3, 0.2), 0.2);
      assert.equal(bladeShape(0.3, 0.3, 0.2), 1);
      assert.ok(bladeShape(1, 0.3, 0.2) < 1e-6);
      assert.ok(bladeRowWidth(BLADE_ROWS - 1, 0.3, 0.2) >= 0.12 * 1.04);

      const rand = mulberry32(11);
      const bed = 0.85;
      const plants = plantsOf(rand, bed);
      assert.ok(plants.length > 0);
      assert.ok(plants.every((p) => p.fronds.length > 0 && Math.hypot(p.x, p.z) < bed));

      const links = Array.from({ length: 40 }, (_, i) => (i === 0 ? 0 : 0.03));
      const blades = generateFrondBlades(2, links, 1.17, 40, mulberry32(42));
      assert.ok(blades.length >= 2);
      assert.ok(blades.every((b) => b.frond === 2 && b.attach >= 1 && b.attach <= 39));
      const tip = blades[blades.length - 1];
      assert.equal(tip.attach, 39);
      assert.equal(tip.bladders, 0);
    });
  });
});

describe('kelpLayout', () => {
  it('traces bounded frond stipes, populates blade nodes inside the glass, and packs primitives', async () => {
    await withVite(async (load) => {
      const { BLADE_ROWS, generateFrondBlades } = await load('/src/kelp/kelpGeometry.ts');
      const { buildKelpPrimitives, populateBladeNodes, traceFrondStipe } = await load('/src/kelp/kelpLayout.ts');
      const { mulberry32 } = await load('/src/math/random.ts');

      const stipeNodes = 20;
      const waterLevel = 0.6;
      const radius = 0.98;
      const stipe = traceFrondStipe([0.1, -0.5, 0.1], [0, 1, 0], 0.3, 1.3, 0.04, stipeNodes, waterLevel, radius, mulberry32(7));
      assert.equal(stipe.nodes.length, stipeNodes);
      assert.equal(stipe.links.length, stipeNodes);
      assert.equal(stipe.radii.length, stipeNodes);
      assert.equal(stipe.links[0], 0);
      assert.ok(stipe.radii[0] > stipe.radii[stipeNodes - 1], 'stipe tapers toward the tip');
      assert.ok(stipe.nodes.every((p) => p[1] <= waterLevel - 0.018 + 1e-6 && Math.hypot(p[0], p[1], p[2]) <= radius - 0.04 + 1e-6));

      const blades = generateFrondBlades(0, stipe.links, 1.3, stipeNodes, mulberry32(9));
      populateBladeNodes(blades, [stipe], stipeNodes, radius);
      const bladeNodes = 1 + BLADE_ROWS * 3;
      assert.ok(blades.every((b) => b.nodes.length === bladeNodes));
      assert.ok(blades.every((b) => b.nodes.every((p) => p.every(Number.isFinite))));

      const counts = {
        stipeNodes,
        stipeSubdiv: 2,
        bladeNodes,
        bladeRows: BLADE_ROWS,
        bladeCols: 3,
        stalkPiece: 2,
        primStipe: 0,
        primBladder: 1,
        primBlade: 2,
      };
      const prims = buildKelpPrimitives(1, blades, stipeNodes, counts);
      const expectedPrims =
        (stipeNodes - 1) * counts.stipeSubdiv +
        blades.reduce((sum, b) => sum + 1 + b.bladders + (BLADE_ROWS - 1) * 2, 0);
      assert.equal(prims.length, expectedPrims * 4);
      assert.equal(prims[0], counts.primStipe);
    });
  });
});

describe('corals', () => {
  it('builds deterministic, finite, tapering coral branch capsules', async () => {
    await withVite(async (load) => {
      const { buildCorals } = await load('/src/reef/corals.ts');
      const a = buildCorals();
      const b = buildCorals();
      assert.ok(a.count > 0);
      assert.equal(a.segs.length, a.count * 8);
      assert.equal(a.info.length, a.count * 4);
      assert.deepEqual(a.segs, b.segs);
      assert.deepEqual(a.info, b.info);
      for (let i = 0; i < a.count; i++) {
        const s = i * 8;
        const r0 = a.segs[s + 3];
        const r1 = a.segs[s + 7];
        assert.ok(r0 > 0 && r1 > 0 && r1 < r0, `branch ${i} must taper`);
        const t0 = a.info[i * 4 + 1];
        const t1 = a.info[i * 4 + 2];
        assert.ok(t0 >= 0 && t1 <= 1 && t1 > t0, `branch ${i} level bounds invalid`);
      }
      assert.ok(a.segs.every(Number.isFinite));
    });
  });
});
