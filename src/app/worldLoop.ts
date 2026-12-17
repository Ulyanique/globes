// Main animation loop, stats logging, and dev timestamp hook for the globe world.

import * as THREE from 'three/webgpu';
import type { World } from './world';

const STALL = 0.1;

/** Runs the world every frame. beforeRender: after the world moves, before it is drawn. */
export function runWorld(world: World, params: URLSearchParams, hooks: { beforeRender?: () => void; firstFrame?: () => void }): void {
  const { renderer, camera, scene, sim, controller, globe, ocean, specks, advance } = world;
  const globeMotion = { center: controller.center, velocity: controller.velocity, radius: world.globeRadius };
  let jumps = controller.panJumps;
  const logStats = params.has('stats');
  const manual = params.has('manual');
  const drawSize = new THREE.Vector2();
  let frames = 0;
  let statsStart = performance.now();
  let first = true;

  const renderTimes = { on: false, ms: 0 };
  let last = performance.now();
  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const dt = Math.min((now - last) / 1000, STALL);
    last = now;

    if (!manual) advance(dt);
    hooks.beforeRender?.();
    const heightPx = renderer.getDrawingBufferSize(drawSize).y;
    globe.update(controller.center, controller.rotation, camera, heightPx);
    ocean?.update(renderer, now / 1000);
    if (specks) {
      specks.update(dt, camera, heightPx, controller.panJumps - jumps, globeMotion);
      jumps = controller.panJumps;
    }
    renderer.render(scene, camera);
    if (first) {
      first = false;
      const firstFrame = hooks.firstFrame;
      if (firstFrame) void world.device.queue.onSubmittedWorkDone().then(() => requestAnimationFrame(firstFrame));
    }
    if (import.meta.env.DEV && renderTimes.on) {
      void renderer.resolveTimestampsAsync('render').then(() => {
        const ms = renderer.info.render.timestamp;
        if (ms > 0) renderTimes.ms = renderTimes.ms === 0 ? ms : renderTimes.ms * 0.9 + ms * 0.1;
      });
    }

    if (logStats && ++frames >= 120) {
      const fps = (frames * 1000) / (now - statsStart);
      console.log(
        `[globes] ${fps.toFixed(1)} fps · ${sim.particleCount} particles · ` +
          `${sim.lastSubsteps} substeps · max speed ${sim.maxSpeed.toFixed(2)}`,
      );
      frames = 0;
      statsStart = now;
    }
  });

  if (import.meta.env.DEV) {
    const tick = (dt: number) => advance(dt);
    const g = window as unknown as { __globes?: object };
    g.__globes = { ...g.__globes, THREE, ...world, tick, renderTimes };
  }
}
