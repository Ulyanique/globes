import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { withVite } from './helpers.mjs';

describe('Currents', () => {
  it('drags water along pointer path, decays when idle, and returns zero outside bounds', async () => {
    await withVite(async (load) => {
      const { Currents } = await load('/src/ocean/Currents.ts');
      const cur = new Currents(16 / 9);
      const out = { u: 0, v: 0 };

      cur.pointer(0.5, 0.5);
      cur.step(1 / 60, 0, 0, null);
      cur.pointer(0.7, 0.5);
      cur.step(1 / 60, 0, 0, null);
      cur.velocityAt(0.6, 0.5, out);
      assert.ok(out.u > 0, `expected positive u after rightward drag, got ${out.u}`);
      const peak = out.u;

      cur.pointerOut();
      for (let i = 0; i < 60; i++) cur.step(1 / 30, 0, 0, null);
      cur.velocityAt(0.6, 0.5, out);
      assert.ok(Math.abs(out.u) < peak * 0.35, 'current should decay substantially after 2s');

      cur.velocityAt(-1, 0.5, out);
      assert.deepEqual(out, { u: 0, v: 0 });
    });
  });
});

describe('IdleWater', () => {
  it('waits IDLE_AFTER, ramps up, resets on motion change, and stays finite across modes', async () => {
    await withVite(async (load) => {
      const { IdleWater } = await load('/src/sim/IdleWater.ts');
      const idle = new IdleWater();

      for (const mode of ['wave', 'swirl', 'sea', 'surge']) {
        idle.motion = mode;
        assert.equal(idle.stirring, false);
        idle.update(3.5, false, null);
        assert.deepEqual(idle.accel, [0, 0, 0]);
        assert.deepEqual(idle.currents, [0, 0, 0, 0]);

        for (let i = 0; i < 30; i++) {
          idle.update(0.2, false, { centroid: [0.01 * Math.sin(i * 0.5), 0, 0.01 * Math.cos(i * 0.5)], time: i * 0.2 });
        }
        assert.ok(idle.accel.every(Number.isFinite), `${mode} accel must be finite`);
        assert.ok(idle.currents.every(Number.isFinite), `${mode} currents must be finite`);
        assert.equal(idle.stirring, mode !== 'wave');

        const pushed = idle.withPush([1, -24, 2]);
        assert.equal(pushed[1], -24, 'vertical gravity must be untouched');

        // Holding the globe fades idle motion back down to zero.
        for (let i = 0; i < 10; i++) idle.update(0.1, true, null);
        assert.equal(idle.stirring, false);
        assert.deepEqual(idle.accel, [0, 0, 0]);
      }
    });
  });
});
