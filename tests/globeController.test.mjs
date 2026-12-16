import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { withVite } from './helpers.mjs';

describe('GlobeController', () => {
  it('only prevents default on wheel when zoomEnabled is true, and removes listeners on dispose', async () => {
    await withVite(async (load) => {
      const { GlobeController } = await load('/src/interaction/GlobeController.ts');
      const THREE = await load('three/webgpu');
      const { globeConfig } = await load('/src/config.ts');

      const listeners = new Map();
      const canvas = {
        style: { cursor: '' },
        addEventListener: (type, fn) => listeners.set(type, fn),
        removeEventListener: (type, fn) => {
          if (listeners.get(type) === fn) listeners.delete(type);
        },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
        hasPointerCapture: () => false,
        releasePointerCapture() {},
      };
      const camera = new THREE.PerspectiveCamera(30, 800 / 600, 0.05, 100);
      const controller = new GlobeController(canvas, camera, globeConfig);

      assert.equal(listeners.size, 6);
      const onWheel = listeners.get('wheel');
      let prevented = 0;

      controller.zoomEnabled = false;
      onWheel({ deltaY: 120, deltaMode: 0, preventDefault: () => { prevented++; } });
      assert.equal(prevented, 0, 'wheel must not be swallowed when zoom is disabled');

      controller.zoomEnabled = true;
      onWheel({ deltaY: 120, deltaMode: 0, preventDefault: () => { prevented++; } });
      assert.equal(prevented, 1, 'wheel must call preventDefault when zoom is enabled');

      controller.dispose();
      assert.equal(listeners.size, 0, 'dispose must detach all canvas listeners');
    });
  });
});
