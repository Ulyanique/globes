import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { withVite } from './helpers.mjs';

describe('app bootstrap helpers', () => {
  it('positiveParam rejects missing, empty, whitespace, zero, negative, and non-finite values', async () => {
    await withVite(async (load) => {
      const { positiveParam } = await load('/src/app/bootstrap.ts');
      assert.equal(positiveParam(null, 4), 4);
      assert.equal(positiveParam('', 4), 4);
      assert.equal(positiveParam('   ', 4), 4);
      assert.equal(positiveParam('0', 4), 4);
      assert.equal(positiveParam('-2', 4), 4);
      assert.equal(positiveParam('NaN', 4), 4);
      assert.equal(positiveParam('Infinity', 4), 4);
      assert.equal(positiveParam('1.5', 4), 1.5);
    });
  });

  it('fillFor scales water volume above sand and caps at 0.95', async () => {
    await withVite(async (load) => {
      const { simConfig } = await load('/src/config.ts');
      const { fillFor } = await load('/src/app/bootstrap.ts');
      const base = fillFor(simConfig, 1, 1);
      assert.ok(Math.abs(base - simConfig.fillFraction) < 1e-12);
      assert.ok(fillFor(simConfig, 1, 1.3) > base);
      assert.equal(fillFor(simConfig, 1, 5), 0.95);
    });
  });

  it('reefFlow averages only submerged probes and returns null when none are submerged', async () => {
    await withVite(async (load) => {
      const { reefFlow } = await load('/src/app/bootstrap.ts');
      assert.equal(reefFlow(null, 0, 2, 0.5), null);
      const dry = new Float32Array([1, 2, 3, 0.1, 4, 5, 6, 0.4]);
      assert.equal(reefFlow(dry, 0, 2, 0.5), null);
      const mixed = new Float32Array([1, 2, 3, 0.9, 9, 9, 9, 0.1, 3, 4, 5, 0.8]);
      assert.deepEqual(reefFlow(mixed, 0, 3, 0.5), [2, 3, 4]);
    });
  });

  it('refractedFoodPoint misses outside glass, passes center straight in, and clamps inside 0.82*R', async () => {
    await withVite(async (load) => {
      const { refractedFoodPoint } = await load('/src/app/bootstrap.ts');
      assert.equal(refractedFoodPoint([5, 0, 5], [0, 0, -1], [0, 0, 0], 1.05, 1), null);

      const center = refractedFoodPoint([0, 0, 5], [0, 0, -1], [0, 0, 0], 1.05, 1);
      assert.ok(center);
      assert.ok(Math.abs(center[0]) < 1e-9 && Math.abs(center[1]) < 1e-9);
      assert.ok(Math.abs(center[2]) < 1e-9);

      const rim = refractedFoodPoint([0.99, 0, 5], [0, 0, -1], [0, 0, 0], 1.05, 1);
      assert.ok(rim);
      assert.ok(Math.hypot(...rim) <= 0.82 + 1e-9);
    });
  });

  it('deviceLostMessage distinguishes retrying vs stopped events', async () => {
    await withVite(async (load) => {
      const { deviceLostMessage } = await load('/src/app/bootstrap.ts');
      const retrying = deviceLostMessage(new CustomEvent('globes-device-lost', { detail: { retrying: true } }));
      const stopped = deviceLostMessage(new CustomEvent('globes-device-lost', { detail: { retrying: false } }));
      assert.equal(retrying.retrying, true);
      assert.match(retrying.message, /reloading/i);
      assert.equal(stopped.retrying, false);
      assert.match(stopped.message, /stopped responding/i);
    });
  });
});
