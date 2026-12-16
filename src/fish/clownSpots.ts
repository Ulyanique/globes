// Anemone-crown coordinate transforms, nesting spot selection, and swim-loop planning for Clownfish.

import type { Crown } from './clownShape';
import { clamp, type Vec3 } from '../math/vec3';

export interface ClownSpot {
  rho: number;
  theta: number;
  yaw: number;
  pitch: number;
}

/** Transforms a globe-frame point into the simulation frame using a column-major 3x3 rotation. */
export function globeToSim(m: ArrayLike<number>, g: Vec3): Vec3 {
  return [
    m[0] * g[0] + m[3] * g[1] + m[6] * g[2],
    m[1] * g[0] + m[4] * g[1] + m[7] * g[2],
    m[2] * g[0] + m[5] * g[1] + m[8] * g[2],
  ];
}

/** Point around the anemone crown in the globe frame. */
export function aroundCrown(crown: Crown, rho: number, theta: number, h: number): Vec3 {
  const f = crown.foot;
  return [f[0] + rho * Math.cos(theta), f[1] + h, f[2] + rho * Math.sin(theta)];
}

/** Picks a new nesting spot on the crown, keeping clear of the partner's spot when possible. */
export function pickClownSpot(
  current: ClownSpot,
  other: ClownSpot | undefined,
  anywhere: boolean,
  near: boolean,
  rand: () => number,
): ClownSpot {
  for (let k = 0; k < 12; k++) {
    const theta = near
      ? current.theta + (rand() - 0.5) * 0.9
      : Math.PI / 2 + (rand() - 0.5) * (anywhere || rand() < 0.2 ? 5.5 : 2.4);
    const rho = near ? clamp(current.rho + (rand() - 0.5) * 0.08, 0.07, 0.25) : 0.08 + 0.17 * rand();
    if (other) {
      const d = Math.hypot(
        rho * Math.cos(theta) - other.rho * Math.cos(other.theta),
        rho * Math.sin(theta) - other.rho * Math.sin(other.theta),
      );
      if (d < 0.12) continue;
    }
    return { rho, theta, yaw: (rand() - 0.5) * 1.1, pitch: 0.32 + 0.3 * rand() };
  }
  return current;
}

/** Plans a short loop of globe-frame waypoints out and around the front of the anemone. */
export function planClownSwim(crown: Crown, startTheta: number, rand: () => number): Vec3[] {
  const dir = rand() < 0.5 ? -1 : 1;
  const n = 2 + Math.floor(rand() * 3);
  const path: Vec3[] = [];
  let theta = startTheta + dir * (0.3 + 0.4 * rand());
  for (let k = 0; k < n; k++) {
    const rho = 0.3 + 0.2 * rand();
    const h = crown.height(0.1) + 0.04 + 0.2 * rand();
    if (Math.abs(Math.atan2(Math.sin(theta - Math.PI / 2), Math.cos(theta - Math.PI / 2))) > 1.3) {
      theta = Math.PI / 2 + Math.sign(Math.sin(theta)) * 1.2 * dir;
    }
    path.push(aroundCrown(crown, rho, theta, h));
    theta += dir * (0.5 + 0.7 * rand());
  }
  return path;
}
