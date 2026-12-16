import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { withVite } from './helpers.mjs';

describe('Specks math helpers', () => {
  it('createSpeckRng is deterministic with uniform [0, 1) and finite zero-mean-ish gauss', async () => {
    await withVite(async (load) => {
      const { createSpeckRng } = await load('/src/ocean/specksMath.ts');
      const a = createSpeckRng(0x9e3779b9);
      const b = createSpeckRng(0x9e3779b9);
      const seqA = Array.from({ length: 16 }, () => a.rand());
      const seqB = Array.from({ length: 16 }, () => b.rand());
      assert.deepEqual(seqA, seqB);
      assert.ok(seqA.every((v) => v >= 0 && v < 1));
      const gs = Array.from({ length: 64 }, () => a.gauss());
      assert.ok(gs.every((v) => Number.isFinite(v) && Math.abs(v) <= 2.45));
    });
  });

  it('computeSpeckTile keeps baseline 16:9 tile, steps up wider/taller views, and caps at capacity', async () => {
    await withVite(async (load) => {
      const { TILE_X, TILE_Y, TILE_TAN_Y, computeSpeckTile } = await load('/src/ocean/specksMath.ts');
      assert.deepEqual(computeSpeckTile(16 / 9, TILE_TAN_Y, 1000, 4000), { tileX: TILE_X, tileY: TILE_Y, count: 1000 });
      const wide = computeSpeckTile(32 / 9, TILE_TAN_Y, 1000, 4000);
      assert.equal(wide.tileX, TILE_X * 2);
      assert.equal(wide.tileY, TILE_Y);
      assert.equal(wide.count, 2000);
      const capped = computeSpeckTile(10, TILE_TAN_Y * 2, 1000, 4000);
      assert.equal(capped.count, 4000);
    });
  });

  it('splatFootprint returns symmetric positive-definite inverse covariance and positive peak/area', async () => {
    await withVite(async (load) => {
      const { splatFootprint } = await load('/src/ocean/specksMath.ts');
      const iso = splatFootprint(1, 0, 0, 1, 0, 0, 0.25);
      assert.equal(Math.abs(iso.ixy), 0);
      assert.ok(iso.ixx > 0 && iso.iyy > 0 && iso.peak > 0);
      assert.ok(Math.abs(iso.area - Math.PI) < 1e-12);

      const smeared = splatFootprint(1, 0, 0, 1, 6, 0, 0.25);
      assert.ok(smeared.ixx < iso.ixx);
      assert.ok(smeared.peak < iso.peak);
      assert.equal(smeared.iyy, iso.iyy);
    });
  });
});
