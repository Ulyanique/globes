import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { withVite } from './helpers.mjs';

describe('GlobeView pipeline warming', () => {
  it('compiles the opening scene first and only unlocks ray-tracer fallback after the gallery pass', async () => {
    await withVite(async (load) => {
      const { GlobeView } = await load('/src/render/GlobeView.ts');
      const view = Object.assign(Object.create(GlobeView.prototype), {
        mainMesh: { name: 'plain', visible: true, material: {} },
        koiMesh: { name: 'koi', visible: true, material: {} },
        kelpMesh: { name: 'kelp', visible: false, material: {} },
        kelpAAMesh: { name: 'kelp-aa', visible: false, material: {} },
        reefMesh: { name: 'reef', visible: false, material: {} },
        reefAAMesh: { name: 'reef-aa', visible: false, material: {} },
        foamMesh: { name: 'foam', visible: false, material: {} },
        tracers: { meshes: [], software: [] },
        sim: { rt: { canSwitch: false } },
      });
      const compiled = [];
      const renderer = {
        backend: { device: { limits: { maxSampledTexturesPerShaderStage: 16 } } },
        compileAsync: async (mesh) => compiled.push(mesh.name),
      };

      await view.precompile(renderer, {}, {}, true);
      assert.deepEqual(compiled, ['plain', 'koi']);
      assert.equal(view.sim.rt.canSwitch, false, 'software tracing stays locked until its variants are compiled');

      await view.precompile(renderer, {}, {});
      assert.deepEqual(compiled.slice(2), ['plain', 'koi', 'kelp', 'kelp-aa', 'reef', 'reef-aa']);
      assert.equal(view.sim.rt.canSwitch, true);
      assert.equal(view.mainMesh.visible, true);
      assert.equal(view.reefMesh.visible, false);
    });
  });
});
