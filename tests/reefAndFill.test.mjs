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
