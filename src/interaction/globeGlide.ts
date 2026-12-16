// Pure minimum-jerk glide profile helpers for GlobeController stage and camera motion.

// Minimum-jerk position profile (rest to rest) and its derivative, over u = 0..1.
export const minimumJerk = (u: number): number => u * u * u * (10 - 15 * u + 6 * u * u);
export const minimumJerkRate = (u: number): number => 30 * u * u * (1 - u) * (1 - u);

export interface Glide {
  /** The globe's stage position, and the camera's pan, from where to where. */
  from: number;
  delta: number;
  panFrom: number;
  panDelta: number;
  seconds: number;
  t: number;
  /** Jumps applied halfway, while off-screen: the globe leaves one side and comes back in from
   *  the other (its velocity carries on, so the water never feels the jump). */
  wrap: number;
  panWrap: number;
  wrapped: boolean;
  onWrap?: () => void;
  onDone?: () => void;
}

/** Advances an active glide by dt, firing onWrap at midpoint and onDone upon completion. */
export function advanceGlobeGlide(
  g: Glide,
  dt: number,
): { stageX: number; pan: number; stageVel: number; wrappedDelta: number; done: boolean } {
  g.t = Math.min(g.t + dt, g.seconds);
  const u = g.t / g.seconds;
  let wrappedDelta = 0;
  if (!g.wrapped && g.wrap !== 0 && u >= 0.5) {
    g.wrapped = true;
    wrappedDelta = g.panWrap;
    g.onWrap?.();
  }
  const stageX = g.from + g.delta * minimumJerk(u) + (g.wrapped ? g.wrap : 0);
  const pan = g.panFrom + g.panDelta * minimumJerk(u) + (g.wrapped ? g.panWrap : 0);
  const stageVel = (g.delta * minimumJerkRate(u)) / g.seconds;
  const done = g.t >= g.seconds;
  if (done) g.onDone?.();
  return { stageX, pan, stageVel: done ? 0 : stageVel, wrappedDelta, done };
}
