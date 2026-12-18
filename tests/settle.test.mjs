import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { withVite } from './helpers.mjs';

describe('FluidSim.settle', () => {
  it('waits for GPU work and readback once per staging-slot batch, including the tail', async () => {
    await withVite(async (load) => {
      const { FluidSim } = await load('/src/sim/FluidSim.ts');
      const sim = Object.create(FluidSim.prototype);
      let steps = 0;
      let drains = 0;
      let waiting = [];
      Object.assign(sim, {
        cfg: { gravity: 24 },
        maxSpeed: 8,
        readbackDone: Promise.resolve(),
        device: {
          queue: {
            onSubmittedWorkDone: async () => {
              drains++;
              waiting.splice(0).forEach((resolve) => resolve());
            },
          },
        },
      });
      sim.step = () => {
        steps++;
        sim.readbackDone = new Promise((resolve) => waiting.push(resolve));
      };

      await sim.settle(1);
      assert.equal(steps, 60);
      assert.equal(drains, 20, '60 simulated frames should drain in groups of three, not 60 individual waits');
      assert.equal(sim.maxSpeed, 0);

      steps = 0;
      drains = 0;
      waiting = [];
      await sim.settle(0.05);
      assert.equal(steps, 3);
      assert.equal(drains, 1, 'a partial final batch must still be submitted and read back');
    });
  });
});
