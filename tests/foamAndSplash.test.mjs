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
});
