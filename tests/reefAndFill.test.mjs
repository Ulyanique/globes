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
