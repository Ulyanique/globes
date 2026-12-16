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

  it('globeRig clamps tilt, wraps twist, and computes kinematics', async () => {
    await withVite(async (load) => {
      const THREE = await load('three/webgpu');
      const { stepGlobeSprings, updateGlobeKinematics } = await load('/src/interaction/globeRig.ts');

      const s = {
        theta: 0.9,
        thetaVel: 10,
        targetTheta: 2.0,
        lean: 0,
        leanVel: 0,
        targetLean: 0,
        twist: 2 * Math.PI + 0.25,
        twistVel: 0,
        targetTwist: 2 * Math.PI + 0.25,
      };
      stepGlobeSprings(s, {
        dt: 0.1,
        tilting: true,
        turning: false,
        maxTilt: 1.0,
        grabStiffness: 180,
        grabDamping: 20,
        settleStiffness: 60,
        settleDamping: 12,
        spinFriction: 2,
        maxSpin: 8,
      });
      assert.equal(s.theta, 1.0, 'theta must clamp to maxTilt');
      assert.ok(Math.abs(s.twist - 0.25) < 1e-6, 'twist must wrap full turns');

      const out = {
        pivot: new THREE.Vector3(0, -1, 0),
        center: new THREE.Vector3(),
        centerVel: new THREE.Vector3(),
        rot4: new THREE.Matrix4(),
        turn4: new THREE.Matrix4(),
        rotation: new THREE.Matrix3(),
        omega: [0, 0, 0],
      };
      updateGlobeKinematics({ theta: 0, thetaVel: 0.5, lean: 0, leanVel: 0.2, twist: 0, twistVel: 0.3 }, 1.2, 2.0, 1.0, 1 / 60, out);
      assert.equal(out.pivot.x, 2.0);
      assert.ok(Math.abs(out.center.y - 0.2) < 1e-6);
      assert.ok(Math.abs(out.centerVel.x - 0.4) < 1e-6);
      assert.deepEqual(out.omega, [0.2, 0.3, 0.5]);
    });
  });
});
