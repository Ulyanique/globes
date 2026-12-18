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

  it('globeScreen and globeGlide handle projections, touch spread, and glide curves', async () => {
    await withVite(async (load) => {
      const THREE = await load('three/webgpu');
      const { canvasPointerPos, computeGlobeScreenRadius, computeSpinDrag, computeTiltDrag, computeTouchSpread, projectGlobeOutline, projectWorldToScreen } = await load('/src/interaction/globeScreen.ts');
      const { advanceGlobeGlide, minimumJerk, minimumJerkRate } = await load('/src/interaction/globeGlide.ts');

      const canvas = { getBoundingClientRect: () => ({ left: 10, top: 20, width: 800, height: 600 }) };
      const p = canvasPointerPos(canvas, { clientX: 110, clientY: 120 }, new THREE.Vector2());
      assert.deepEqual([p.x, p.y], [100, 100]);

      const camera = new THREE.PerspectiveCamera(40, 800 / 600, 0.1, 100);
      camera.position.set(0, 0, 5);
      camera.updateMatrixWorld();
      camera.updateProjectionMatrix();
      const centerPx = projectWorldToScreen(new THREE.Vector3(0, 0, 0), camera, canvas, new THREE.Vector3(), new THREE.Vector2());
      assert.ok(Math.abs(centerPx.x - 400) < 1e-4 && Math.abs(centerPx.y - 300) < 1e-4);
      const radiusPx = computeGlobeScreenRadius(new THREE.Vector3(0, 0, 0), centerPx, 1, camera, canvas, new THREE.Vector3(), new THREE.Vector3());
      assert.ok(radiusPx > 100 && radiusPx < 300);

      const touches = new Map([[1, new THREE.Vector2(0, 0)], [2, new THREE.Vector2(3, 4)]]);
      assert.equal(computeTouchSpread(touches), 5);
      touches.delete(2);
      assert.equal(computeTouchSpread(touches), 0);

      assert.equal(minimumJerk(0), 0);
      assert.equal(minimumJerk(1), 1);
      assert.equal(minimumJerkRate(0), 0);
      assert.equal(minimumJerkRate(1), 0);
      let wrapped = 0;
      let doneCalls = 0;
      const glide = {
        from: 0,
        delta: 10,
        panFrom: 0,
        panDelta: 4,
        seconds: 2,
        t: 0,
        wrap: -20,
        panWrap: -8,
        wrapped: false,
        onWrap: () => { wrapped++; },
        onDone: () => { doneCalls++; },
      };
      const mid = advanceGlobeGlide(glide, 1);
      assert.equal(mid.done, false);
      assert.equal(wrapped, 1);
      assert.equal(mid.wrappedDelta, -8);
      assert.ok(Math.abs(mid.stageX - (5 - 20)) < 1e-12);
      assert.ok(Math.abs(mid.pan - (2 - 8)) < 1e-12);
      assert.ok(mid.stageVel > 0);
      const end = advanceGlobeGlide(glide, 1);
      assert.equal(end.done, true);
      assert.equal(doneCalls, 1);
      assert.equal(end.stageX, 10 - 20);
      assert.equal(end.pan, 4 - 8);
      assert.equal(end.stageVel, 0);

      const fallback = () => ({ x: 400, y: 300, r: 99 });
      const inside = projectGlobeOutline(new THREE.Vector3(0, 0, 4.5), 1, camera, canvas, fallback);
      assert.deepEqual(inside, { x: 400, y: 300, rx: 99, ry: 99, angle: 0 });
      const centered = projectGlobeOutline(new THREE.Vector3(0, 0, 0), 1, camera, canvas, fallback);
      assert.ok(Math.abs(centered.rx - centered.ry) < 1e-2, 'centered sphere projects as a circle');
      const offset = projectGlobeOutline(new THREE.Vector3(2, 0, 0), 1, camera, canvas, fallback);
      assert.ok(offset.rx > offset.ry, 'off-axis sphere stretches radially under perspective');

      const spin = computeSpinDrag(0, 0.9, 0, 500, 500, 100, 1.0, 1.2);
      assert.equal(spin.targetTwist, 1.2, 'spin drag clamps twist lead');
      assert.equal(spin.targetLean, 1.0, 'spin drag clamps lean to maxTilt');
      const tilt = computeTiltDrag(0, 100, 0, 100, 10, 0, 0, 100, 0.8);
      assert.ok(tilt > 0 && tilt <= 0.8, 'dragging upward on +x side tilts counter-clockwise');
      const tiltClamped = computeTiltDrag(0.75, 100, -100, 100, 100, 0, 0, 100, 0.8);
      assert.equal(tiltClamped, 0.8, 'tilt drag clamps to maxTilt');
    });
  });

  it('builds stage glides, springs, and rest circle bounds in globeStage', async () => {
    await withVite(async (load) => {
      const THREE = await load('three/webgpu');
      const {
        createGlobeSprings,
        advanceGlobeSprings,
        createGlideTo,
        createSwipeGlide,
        computeGlobeCrossing,
        computeRestCircle,
      } = await load('/src/interaction/globeStage.ts');

      const s = createGlobeSprings();
      s.targetTheta = 0.5;
      advanceGlobeSprings(s, 0.016, true, false, 1.0);
      assert.ok(s.theta > 0 && s.thetaVel > 0, 'grabbed spring accelerates toward targetTheta');

      const glide = createGlideTo(1, 0.2, 4, 0.5, undefined, -0.1);
      assert.equal(glide.from, 1);
      assert.equal(glide.delta, 3);
      assert.ok(Math.abs(glide.panDelta - (-0.3)) < 1e-9);
      assert.equal(glide.wrap, 0);

      let swapped = false;
      const swipe = createSwipeGlide(0, 0, 1, 10, 0.6, 0.4, () => { swapped = true; });
      assert.ok(Math.abs(swipe.delta - 4) < 1e-9);
      assert.ok(Math.abs(swipe.panDelta - (-6)) < 1e-9);
      assert.equal(swipe.wrap, -4);
      assert.equal(swipe.panWrap, 6);
      swipe.onWrap();
      assert.equal(swapped, true);

      const camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.1, 100);
      camera.position.set(0, 0, 6);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld(true);
      const crossing = computeGlobeCrossing(camera, 6, 1.0);
      assert.ok(crossing > 4 && Number.isFinite(crossing));

      const rest = computeRestCircle(0, 1.0, camera, (world, out) => out.set(world.x * 100 + 400, 300 - world.y * 100));
      assert.equal(rest.x, 400);
      assert.equal(rest.y, 300);
      assert.ok(Math.abs(rest.r - 100) < 1e-6);
    });
  });

  it('attaches and disposes pointer, wheel, and contextmenu handlers in globeInput', async () => {
    await withVite(async (load) => {
      const THREE = await load('three/webgpu');
      const { attachGlobeInput } = await load('/src/interaction/globeInput.ts');

      const listeners = new Map();
      const canvas = {
        style: { cursor: '' },
        captured: -1,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
        addEventListener: (type, fn) => listeners.set(type, fn),
        removeEventListener: (type) => listeners.delete(type),
        setPointerCapture(id) { this.captured = id; },
        hasPointerCapture(id) { return this.captured === id; },
        releasePointerCapture(id) { if (this.captured === id) this.captured = -1; },
      };

      const camera = new THREE.PerspectiveCamera(30, 800 / 600, 0.1, 100);
      camera.position.set(0, 0, 6);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld(true);
      camera.updateProjectionMatrix();

      let angles = { theta: 0, lean: 0, twist: 0, targetTheta: 0, targetLean: 0, targetTwist: 0 };
      const zooms = [];
      const host = {
        canvas,
        camera,
        center: new THREE.Vector3(0, 0, 0),
        pivot: new THREE.Vector3(0, -1, 0),
        tmp: new THREE.Vector3(),
        tmp2: new THREE.Vector3(),
        outerRadius: 1,
        maxTilt: 1.0,
        spinLead: 1.2,
        zoomEnabled: true,
        getAngles: () => angles,
        setTargets: (targetTheta, targetLean, targetTwist) => {
          angles = { ...angles, targetTheta, targetLean, targetTwist };
        },
        zoomBy: (factor) => zooms.push(factor),
      };
      const state = {
        grabbing: false,
        spinning: false,
        grabPointer: -1,
        pinchDistance: 0,
        last: new THREE.Vector2(),
        touches: new Map(),
      };

      const bindings = attachGlobeInput(host, state);
      assert.equal(listeners.size, 6);

      listeners.get('pointerdown')({ pointerId: 1, pointerType: 'mouse', button: 0, clientX: 400, clientY: 300, ctrlKey: false, preventDefault() {} });
      assert.equal(state.grabbing, true);
      assert.equal(canvas.style.cursor, 'grabbing');

      listeners.get('pointermove')({ pointerId: 1, pointerType: 'mouse', clientX: 440, clientY: 260, ctrlKey: false });
      assert.notEqual(angles.targetTheta, 0, 'dragging updates tilt target');

      listeners.get('wheel')({ deltaMode: 0, deltaY: 100, preventDefault() {} });
      assert.equal(zooms.length, 1);
      assert.ok(zooms[0] > 1);

      bindings.dispose();
      assert.equal(state.grabbing, false);
      assert.equal(canvas.captured, -1);
      assert.equal(listeners.size, 0);
    });
  });
});
