import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { withVite } from './helpers.mjs';

describe('Foam/Splash query parsing', () => {
  it('ignores missing, empty, whitespace, and non-finite values and clamps ranges', async () => {
    await withVite(async (load) => {
      const { applyCsvParams, parseCsvParams, parseNonNegParam } = await load('/src/sim/query.ts');

      const q = new URLSearchParams('a=&b=%20%20&c=NaN&d=Infinity&e=-2&f=3.5&g=0.4');
      assert.equal(parseNonNegParam(q, 'missing', 1.2), 1.2);
      assert.equal(parseNonNegParam(q, 'a', 1.2), 1.2);
      assert.equal(parseNonNegParam(q, 'b', 1.2), 1.2);
      assert.equal(parseNonNegParam(q, 'c', 1.2), 1.2);
      assert.equal(parseNonNegParam(q, 'd', 1.2), 1.2);
      assert.equal(parseNonNegParam(q, 'e', 1.2), 0);
      assert.equal(parseNonNegParam(q, 'f', 1.2, 1), 1);
      assert.equal(parseNonNegParam(q, 'g', 1.2, 1), 0.4);

      assert.deepEqual(parseCsvParams(null, 3, 0), []);
      assert.deepEqual(parseCsvParams(' ,-3,Infinity,2.5,99', 4, 0), [undefined, 0, undefined, 2.5]);

      const wet = [4000, 0.0008, 0.0085, 0.03];
      const drop = [0.35, 0.15, 3.3e-8, 0];
      const dropsRaw = ',-1,0.02,0.5, ,NaN';
      applyCsvParams(wet, dropsRaw, 0, 0, 3);
      applyCsvParams(drop, dropsRaw, 0, 3, 3);
      assert.deepEqual(wet, [4000, 0, 0.02, 0.03]);
      assert.deepEqual(drop, [0.5, 0.15, 3.3e-8, 0]);
    });
  });

  it('foamParams packs uniforms, keeps kernel table intact, and parses stats offsets', async () => {
    await withVite(async (load) => {
      const { FOAM_KERNEL_ENTRIES, encodeFoamMap, parseFoamStats, writeFoamUniform } = await load('/src/sim/foamParams.ts');
      assert.equal(FOAM_KERNEL_ENTRIES.length, 15);
      assert.ok(FOAM_KERNEL_ENTRIES.some(([name]) => name === 'wwFoamExport'));

      const buf = new ArrayBuffer(40 * 4);
      writeFoamUniform(buf, {
        dt: 1 / 60,
        time: 4098.5,
        frame: 7,
        cur: 1,
        radius: 0.5,
        m: 2,
        binSize: 0.01,
        binN: 50,
        boilCell: 0.16,
        boilN: 4,
        mapN: 512,
        surfN: 128,
        aerationN: 64,
        foamCap: 65536,
        bubbleCap: 131072,
        boilCap: 4096,
        foamQueue: 16384,
        gravity: 9.81,
        boilChance: 0.03,
        knobs: [1, 2, 3, 4, 5, 6, 7, 8],
      });
      const f = new Float32Array(buf);
      const u = new Uint32Array(buf);
      assert.equal(f[1], 2.5, 'time wraps modulo 4096');
      assert.equal(u[2], 7);
      assert.equal(u[3], 1);
      assert.equal(f[4], -0.5);
      assert.equal(u[10], 50 * 50 + 1);
      assert.equal(u[11], 50 * 50);
      assert.equal(f[24], 1);
      assert.equal(f[31], 8);
      assert.equal(u[32], 64);
      assert.equal(u[37], 16384);
      assert.equal(f[38], Math.fround(0.03));

      const ctrl = new Uint32Array(32);
      ctrl[7] = 11;
      ctrl[1 + 1] = 22;
      ctrl[5 + 1] = 33;
      ctrl[20] = 44;
      ctrl[19] = 55;
      const stats = parseFoamStats(ctrl, 1);
      assert.equal(stats.foam, 11);
      assert.equal(stats.bubbles, 22);
      assert.equal(stats.boils, 33);
      assert.equal(stats.queued, 44);
      assert.equal(stats.bubblesInAir, 55);

      const dispatches = [];
      encodeFoamMap({}, 512, 7, (_p, name, groups, set) => dispatches.push([name, groups, set]));
      assert.deepEqual(dispatches[0], ['wwFoamMap', [64, 64, 1], 0]);
      assert.equal(dispatches.length, 7);
      assert.deepEqual(dispatches[1], ['wwFoamMip', [32, 32, 1], 0]);
      assert.deepEqual(dispatches[6], ['wwFoamMip', [1, 1, 1], 5]);
    });
  });

  it('splashParams packs uniforms, keeps kernel table intact, and parses stats offsets', async () => {
    await withVite(async (load) => {
      const { SPLASH_KERNEL_ENTRIES, parseSplashStats, writeSplashUniform } = await load('/src/sim/splashParams.ts');
      assert.equal(SPLASH_KERNEL_ENTRIES.length, 11);
      assert.ok(SPLASH_KERNEL_ENTRIES.some(([name]) => name === 'spCommit'));

      const buf = new ArrayBuffer(28 * 4);
      writeSplashUniform(buf, {
        dt: 1 / 60,
        time: 5000.25,
        frame: 9,
        cur: 1,
        bubbleCap: 1000,
        sprayCap: 2000,
        dropCap: 3000,
        foamQueue: 4000,
        splashGrid: 32,
        radius: 0.5,
        dropMapN: 256,
        wetN: 128,
        dropRow: 64,
        gravity: 9.81,
        capillaryLength: 0.0027,
        bubbleK: [1, 2, 3, 4],
        wetK: [5, 6, 7, 8],
        dropK: [9, 10, 11, 12],
      });
      const f = new Float32Array(buf);
      const u = new Uint32Array(buf);
      assert.equal(f[1], 5000.25 % 4096);
      assert.equal(u[2], 9);
      assert.equal(u[3], 1);
      assert.equal(u[4], 1000);
      assert.equal(u[6], 3000);
      assert.equal(f[9], (2 * 0.5) / 32);
      assert.equal(f[16], 1);
      assert.equal(f[20], 5);
      assert.equal(f[27], 12);

      const ctrl = new Uint32Array(24);
      ctrl[1] = 10;
      ctrl[3] = 20;
      ctrl[5] = 30;
      ctrl[21] = 40;
      const stats = parseSplashStats(ctrl, 1);
      assert.equal(stats.bubbles, 10);
      assert.equal(stats.spray, 20);
      assert.equal(stats.drops, 30);
      assert.equal(stats.linesBeaded, 40);
    });
  });
});

describe('foamConstants sizing helpers', () => {
  it('computes spatial grid dimensions and resource sizes consistently', async () => {
    await withVite(async (load) => {
      const { BOIL_CAP, FOAM_CAP, computeFoamDimensions, foamResourceSizes } = await load('/src/sim/foamConstants.ts');
      const dims = computeFoamDimensions(0.99, 9.81, 0.04, 8);
      assert.equal(dims.m, 1);
      assert.ok(dims.share > 0 && Number.isFinite(dims.share));
      assert.equal(dims.nBins, dims.binN * dims.binN + 1);
      assert.ok(dims.boilN > 0);

      const sizes = foamResourceSizes(dims.nBins, dims.boilN);
      assert.equal(sizes.foamCap, FOAM_CAP);
      assert.equal(sizes.boilCap, BOIL_CAP);
      assert.equal(sizes.nBins, dims.nBins);
      assert.equal(sizes.boilN, dims.boilN);
    });
  });
});
