// Pointer, touch-pinch, drag-mode, and wheel input handling for GlobeController.

import * as THREE from 'three/webgpu';
import {
  canvasPointerPos,
  computeGlobeScreenRadius,
  computeSpinDrag,
  computeTiltDrag,
  computeTouchSpread,
  projectWorldToScreen,
} from './globeScreen';

export interface GlobeInputState {
  grabbing: boolean;
  spinning: boolean;
  grabPointer: number;
  pinchDistance: number;
  readonly last: THREE.Vector2;
  readonly touches: Map<number, THREE.Vector2>;
}

export interface GlobeInputHost {
  readonly canvas: HTMLCanvasElement;
  readonly camera: THREE.PerspectiveCamera;
  readonly center: THREE.Vector3;
  readonly pivot: THREE.Vector3;
  readonly tmp: THREE.Vector3;
  readonly tmp2: THREE.Vector3;
  readonly outerRadius: number;
  readonly maxTilt: number;
  readonly spinLead: number;
  readonly zoomEnabled: boolean;
  getAngles(): {
    theta: number;
    lean: number;
    twist: number;
    targetTheta: number;
    targetLean: number;
    targetTwist: number;
  };
  setTargets(targetTheta: number, targetLean: number, targetTwist: number): void;
  zoomBy(factor: number): void;
}

export interface GlobeInputBindings {
  dispose(): void;
  endGrab(): void;
}

/** Attaches pointer, touch-pinch, context-menu, and wheel listeners to the globe canvas. */
export function attachGlobeInput(host: GlobeInputHost, state: GlobeInputState): GlobeInputBindings {
  const { canvas } = host;
  const toScreen = (world: THREE.Vector3, out: THREE.Vector2) =>
    projectWorldToScreen(world, host.camera, canvas, host.tmp, out);
  const globeScreenRadius = (centerPx: THREE.Vector2) =>
    computeGlobeScreenRadius(host.center, centerPx, host.outerRadius, host.camera, canvas, host.tmp, host.tmp2);
  const overGlobe = (p: THREE.Vector2) => {
    const c = toScreen(host.center, new THREE.Vector2());
    return p.distanceTo(c) <= globeScreenRadius(c) * 1.06;
  };
  const syncTargetsToCurrent = () => {
    const a = host.getAngles();
    host.setTargets(a.theta, a.lean, a.twist);
  };

  const endGrab = (): void => {
    if (!state.grabbing) return;
    if (canvas.hasPointerCapture(state.grabPointer)) canvas.releasePointerCapture(state.grabPointer);
    state.grabbing = false;
    state.spinning = false;
    state.grabPointer = -1;
    canvas.style.cursor = '';
  };

  const onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  const onPointerDown = (e: PointerEvent): void => {
    const p = canvasPointerPos(canvas, e, new THREE.Vector2());
    if (e.pointerType === 'touch') {
      state.touches.set(e.pointerId, p.clone());
      if (state.touches.size === 2) {
        endGrab();
        state.pinchDistance = computeTouchSpread(state.touches);
        return;
      }
    }
    if (state.grabbing || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (!overGlobe(p)) return;

    state.grabbing = true;
    state.grabPointer = e.pointerId;
    state.spinning = e.ctrlKey;
    syncTargetsToCurrent();
    state.last.copy(p);
    canvas.setPointerCapture(e.pointerId);
    canvas.style.cursor = 'grabbing';
    e.preventDefault();
  };

  const onPointerMove = (e: PointerEvent): void => {
    const p = canvasPointerPos(canvas, e, new THREE.Vector2());
    if (e.pointerType === 'touch' && state.touches.has(e.pointerId)) {
      state.touches.get(e.pointerId)!.copy(p);
      if (state.touches.size === 2) {
        const spread = computeTouchSpread(state.touches);
        if (host.zoomEnabled && state.pinchDistance > 0 && spread > 0) host.zoomBy(state.pinchDistance / spread);
        state.pinchDistance = spread;
        return;
      }
    }

    if (state.grabbing && e.pointerId === state.grabPointer) {
      if (e.ctrlKey !== state.spinning) {
        state.spinning = e.ctrlKey;
        syncTargetsToCurrent();
      }
      const a = host.getAngles();
      if (state.spinning) {
        const r = globeScreenRadius(toScreen(host.center, new THREE.Vector2()));
        const next = computeSpinDrag(
          a.targetTwist, a.targetLean, a.twist, p.x - state.last.x, p.y - state.last.y,
          r, host.maxTilt, host.spinLead,
        );
        host.setTargets(a.targetTheta, next.targetLean, next.targetTwist);
        state.last.copy(p);
        return;
      }
      const pivot = toScreen(host.pivot, new THREE.Vector2());
      const centerPx = toScreen(host.center, new THREE.Vector2());
      const nextTheta = computeTiltDrag(
        a.targetTheta, p.x, p.y, state.last.x, state.last.y,
        pivot.x, pivot.y, globeScreenRadius(centerPx), host.maxTilt,
      );
      host.setTargets(nextTheta, a.targetLean, a.targetTwist);
      state.last.copy(p);
      return;
    }

    if (e.pointerType === 'mouse') canvas.style.cursor = overGlobe(p) ? 'grab' : '';
  };

  const onPointerUp = (e: PointerEvent): void => {
    state.touches.delete(e.pointerId);
    if (state.touches.size < 2) state.pinchDistance = 0;
    if (e.pointerId === state.grabPointer) endGrab();
  };

  const onWheel = (e: WheelEvent): void => {
    if (!host.zoomEnabled) return;
    e.preventDefault();
    const scale = e.deltaMode === 1 ? 0.04 : e.deltaMode === 2 ? 0.8 : 0.0012;
    host.zoomBy(Math.exp(e.deltaY * scale));
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', onContextMenu);

  return {
    endGrab,
    dispose(): void {
      endGrab();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.style.cursor = '';
    },
  };
}
