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

  it('projectGlobeDisc and stepSpecks project discs, wrap specks, cull offscreen, and emit splats', async () => {
    await withVite(async (load) => {
      const { Currents } = await load('/src/ocean/Currents.ts');
      const { SPECK_Z_FAR, SPECK_Z_NEAR, initSpeckTraits, projectGlobeDisc, stepSpecks } = await load('/src/ocean/speckPhysics.ts');
      const { createSpeckRng } = await load('/src/ocean/specksMath.ts');

      const behind = projectGlobeDisc(0, 0, 2, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, -1, 0.5, 16 / 9, 10);
      assert.equal(behind.disc, null);
      const ahead = projectGlobeDisc(0, 0, -4, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, -1, 0.5, 2, 10);
      assert.ok(ahead.disc !== null);
      assert.equal(ahead.gd, 4);
      assert.ok(Math.abs(ahead.disc.x - 1) < 1e-12 && Math.abs(ahead.disc.y - 0.5) < 1e-12);
      assert.ok(Math.abs(ahead.disc.r - 0.25) < 1e-12);
      assert.ok(Math.abs(ahead.disc.u - 0.1) < 1e-12);

      const rng = createSpeckRng(7);
      const traits = initSpeckTraits(2, rng.rand);
      const pos = new Float32Array([0, 0, -4, 0, 0, SPECK_Z_NEAR + 0.5]);
      const vel = new Float32Array(6);
      const wander = new Float32Array(6);
      const rot = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1]);
      const spin = new Float32Array(6);
      const stageX = new Float32Array([-1, -1]);
      const stageY = new Float32Array([0, 0]);
      const depth = new Float32Array(2);
      const aPos = new Float32Array(8);
      const aShape = new Float32Array(8);
      const aLight = new Float32Array(8);
      stepSpecks({
        count: 2,
        h: 1 / 60,
        clock: 1,
        tileX: 16,
        tileY: 9,
        cx: 0, cy: 0, cz: 0,
        rx: 1, ry: 0, rz: 0,
        ux: 0, uy: 1, uz: 0,
        fx: 0, fy: 0, fz: -1,
        tanHalf: 0.5,
        aspect: 16 / 9,
        heightPx: 1080,
        kPx: 1080,
        refSpan: 12,
        scale: 1,
        focus: 4,
        sun: [0, 0.7, 0.7],
        currents: new Currents(16 / 9),
        flow: { u: 0, v: 0 },
        pos, vel, wander, rot, spin,
        stageX, stageY, depth, traits,
        gauss: rng.gauss,
        aPos, aShape, aLight,
      });
      assert.ok(aShape[3] > 0, 'centered speck should produce a visible splat');
      assert.ok(pos[5] < SPECK_Z_NEAR && pos[5] > SPECK_Z_FAR, 'speck past Z_NEAR wraps into tile box');
      assert.ok(Number.isFinite(aPos[0]) && Number.isFinite(aLight[1]));
    });
  });

  it('projects globe discs, packs covariance splats, and applies outward puffs in speckSplat', async () => {
    await withVite(async (load) => {
      const { applySpeckPuff, projectGlobeDisc, writeSpeckSplat } = await load('/src/ocean/speckSplat.ts');

      const behind = projectGlobeDisc(0, 0, 10, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, -1, 0.5, 16 / 9, 4);
      assert.equal(behind.disc, null);
      const front = projectGlobeDisc(0, 0, -4, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, -1, 0.5, 16 / 9, 4);
      assert.ok(front.disc !== null);
      assert.ok(Math.abs(front.disc.x - (16 / 9) * 0.5) < 1e-6);
      assert.ok(Math.abs(front.disc.y - 0.5) < 1e-6);
      assert.ok(front.disc.r > 0 && front.disc.u > 0);

      const aPos = new Float32Array(4);
      const aShape = new Float32Array(4);
      const aLight = new Float32Array(4);
      writeSpeckSplat(0, 0, 0, -4, 0, 0, -4, 4, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, -1, 0, 0, 1, 500, 0.01, 0.5, 0.8, 1.0, 20, 0.2, 1, 4, 0.2, aPos, aShape, aLight);
      assert.ok(aShape[3] > 0 && Math.abs(aLight[0] - Math.fround(0.8)) < 1e-7);
      assert.ok(aPos[3] > 0 && Number.isFinite(aShape[0]) && Number.isFinite(aLight[2]));

      const vel = new Float32Array(6);
      const spin = new Float32Array(6);
      const stageX = new Float32Array([0.6, 5.0]);
      const stageY = new Float32Array([0.5, 0.5]);
      const depth = new Float32Array([4, 4]);
      const basis = { rx: 1, ry: 0, rz: 0, ux: 0, uy: 1, uz: 0, fx: 0, fy: 0, fz: -1, tanHalf: 0.5 };
      applySpeckPuff(2, 0.5, 0.5, 0.4, 2, 1, vel, spin, stageX, stageY, depth, basis, () => 0.5);
      assert.ok(vel[0] > 0 && vel[2] < 0, 'nearby speck is pushed outward and forward');
      assert.ok(spin[0] > 0, 'nearby speck spins');
      assert.equal(vel[3], 0, 'distant speck is untouched');
      assert.equal(spin[3], 0);
    });
  });
});
