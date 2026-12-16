// Spine trail dynamics, swimming wave, and eye saccade helpers for Clownfish.

import { KOI_SPINE } from './koiWGSL';
import { add, approach, cross, dot, len, mul, norm as normVec, rotate, sub, type Vec3 } from '../math/vec3';

/** The rigid head: spine nodes 0..HEAD_NODES. */
const HEAD_NODES = 3;
/** The body's swing after the head: damped spring frequency (rad/s) and damping ratios. */
const BODY_FREQ = 14;
const BODY_DAMP = 0.5;
const TAIL_DAMP = 0.9;
/** The most a joint bends (rad). */
const MAX_JOINT = 0.3;

const norm = (a: Vec3, fallback: Vec3 = [1, 0, 0]): Vec3 => normVec(a, fallback);

/** Initializes the trailing body chain straight behind the head. */
export function straightenClownBody(head: Vec3, facing: Vec3, tl: number): {
  trail: Vec3[];
  bodyDir: Vec3[];
  bodySpin: Vec3[];
} {
  const back = mul(facing, -1);
  const seg = tl / (KOI_SPINE - 1);
  const trail: Vec3[] = [];
  const bodyDir: Vec3[] = [];
  const bodySpin: Vec3[] = [];
  for (let i = 0; i < KOI_SPINE; i++) {
    trail.push(add(head, mul(back, seg * i)));
    bodyDir.push(back);
    bodySpin.push([0, 0, 0]);
  }
  return { trail, bodyDir, bodySpin };
}

/** Advances the trailing damped-spring spine and adds the travelling swimming wave. */
export function buildClownSpine(opts: {
  dt: number;
  head: Vec3;
  swing: Vec3;
  lastHead: Vec3;
  facing: Vec3;
  up: Vec3;
  tl: number;
  phase: number;
  amp: number;
  freq: number;
  trail: Vec3[];
  bodyDir: Vec3[];
  bodySpin: Vec3[];
}): { spine: Vec3[]; lateral: number[]; lastHead: Vec3 } {
  const N = KOI_SPINE;
  const seg = opts.tl / (N - 1);
  const back = mul(opts.facing, -1);
  const B = opts.trail;
  const D = opts.bodyDir;
  const W = opts.bodySpin;
  const head = add(opts.head, opts.swing);

  // Only swimming forwards leaves the body trailing behind; backing up or drifting sideways moves as one.
  const moved = sub(opts.head, opts.lastHead);
  const asOne = sub(moved, mul(opts.facing, Math.max(dot(moved, opts.facing), 0)));
  for (let i = HEAD_NODES + 1; i < N; i++) B[i] = add(B[i], asOne);
  for (let i = 0; i <= HEAD_NODES; i++) {
    B[i] = add(head, mul(back, seg * i));
    D[i] = back;
    W[i] = [0, 0, 0];
  }
  for (let i = HEAD_NODES + 1; i < N; i++) {
    const d = norm(sub(B[i], B[i - 1]), D[i]);
    if (dot(d, D[i]) > 0.5) D[i] = d;
    B[i] = add(B[i - 1], mul(D[i], seg));
  }
  if (opts.dt > 0) {
    const n = Math.ceil((opts.dt * BODY_FREQ) / 0.3);
    const h = opts.dt / n;
    for (let k = 0; k < n; k++) {
      for (let i = HEAD_NODES + 1; i < N; i++) {
        const zeta = BODY_DAMP + (TAIL_DAMP - BODY_DAMP) * ((i - HEAD_NODES - 1) / (N - HEAD_NODES - 2)) ** 1.5;
        const pull = mul(cross(D[i], D[i - 1]), BODY_FREQ * BODY_FREQ);
        W[i] = add(W[i], mul(sub(pull, mul(W[i], 2 * zeta * BODY_FREQ)), h));
        const a = len(W[i]);
        if (a > 1e-9) D[i] = norm(rotate(D[i], mul(W[i], 1 / a), a * h));
      }
    }
  }
  for (let i = HEAD_NODES + 1; i < N; i++) {
    if (dot(D[i], D[i - 1]) < Math.cos(MAX_JOINT)) {
      D[i] = rotate(D[i - 1], norm(cross(D[i - 1], D[i]), opts.up), MAX_JOINT);
      W[i] = mul(W[i], 0.5);
    }
    B[i] = add(B[i - 1], mul(D[i], seg));
  }

  const spine: Vec3[] = [head];
  const lateral: number[] = [0];
  const lambda = 0.95;
  for (let i = 1; i < N; i++) {
    const s = i / (N - 1);
    const right = norm(cross(mul(D[i], -1), opts.up), [1, 0, 0]);
    const env = Math.max(0, (s - 0.2) / 0.8) ** 1.4;
    const arg = opts.phase - (2 * Math.PI * s) / lambda;
    const off = opts.amp * env * Math.sin(arg);
    spine.push(add(B[i], mul(right, off)));
    lateral.push(opts.amp * env * Math.cos(arg) * 2 * Math.PI * opts.freq);
  }
  return { spine, lateral, lastHead: opts.head };
}

/** Updates eye saccade targets and eases gaze angles toward the target. */
export function updateClownEyes(
  eye: number[],
  eyeTo: number[],
  eyeHold: number,
  hovering: boolean,
  dt: number,
  rand: () => number,
): { eyeTo: number[]; eyeHold: number } {
  let nextTo = eyeTo;
  let nextHold = eyeHold - dt;
  if (nextHold <= 0) {
    if (!hovering) {
      nextTo = [0.3 + (rand() - 0.5) * 0.3, (rand() - 0.5) * 0.15];
      nextHold = 0.7 + rand();
    } else if (rand() < 0.25) {
      nextTo = [0.1 * (rand() - 0.5), 0.05];
      nextHold = 0.6 + 1.4 * rand();
    } else {
      nextTo = [(rand() - 0.35) * 1.15, (rand() - 0.45) * 0.55];
      nextHold = 0.3 + 1.6 * rand() ** 1.6;
    }
  }
  for (let a = 0; a < 2; a++) eye[a] = approach(eye[a], nextTo[a], dt, 0.022);
  return { eyeTo: nextTo, eyeHold: nextHold };
}
