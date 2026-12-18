import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { withVite } from './helpers.mjs';

describe('GPU feature availability', () => {
  it('explains limited kelp and foam requirements and allows supported scenes', async () => {
    await withVite(async (load) => {
      const { GLOBES } = await load('/src/app/catalog.ts');
      const { unavailableGlobe } = await load('/src/app/capabilities.ts');
      const globe = (id) => GLOBES.find((entry) => entry.id === id);

      assert.match(unavailableGlobe(globe('kelp'), 10, 16), /11 compute storage buffers/);
      assert.match(unavailableGlobe(globe('foam'), 16, 16), /17 sampled textures/);
      assert.equal(unavailableGlobe(globe('kelp'), 11, 16), null);
      assert.equal(unavailableGlobe(globe('foam'), 16, 17), null);
      assert.equal(unavailableGlobe(globe('reef'), 10, 16), null);
    });
  });
});
