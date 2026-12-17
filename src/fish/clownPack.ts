// Pose, bounding-box, anemone-collision body, and paired-fin helpers for Clownfish.

import { clownSection } from './clownShape';
import { CLOWN_FIELD, CLOWN_SHAPE } from './clownWGSL';
import { KOI_SPINE, KOI_TEX_WIDTH, KOI_TEXEL } from './koiWGSL';
import { add, approach, clamp, dot, len, mul, norm, rotate, sub, type Vec3 } from '../math/vec3';
import { fishBoxAxes, spineFrameAt, writeBoxFromAxes, writePairedFins, writeSpineCore } from './pose';
import { FISH_POINTS, FISH_TEXELS } from '../reef/reefShared';

export interface ClownPairedFin {
  pectoral: boolean;
  side: number;
  at: readonly number[];
  length: number;
  spread: number;
  feather: number;
  origin: Vec3;
  span: Vec3;
  chord: Vec3;
  flex: number;
  phase: number;
}

export function updateClownPairedFins(
  paired: ClownPairedFin[],
  spine: Vec3[],
  up: Vec3,
  tl: number,
  lb: number,
  finPhase: number,
  dt: number,
  hover: number,
  effort: number,
): void {
  const seg = tl / (KOI_SPINE - 1);
  for (const fin of paired) {
    // Pectorals row (alternately) when it hovers and fold back when it darts; pelvics hang.
    const row = Math.sin(finPhase + (fin.side > 0 ? Math.PI : 0) + fin.phase * 0.1);
    const spreadWant = fin.pectoral
      ? clamp(1.05 + 0.4 * row * (0.4 + 0.6 * hover) - 0.6 * Math.max(effort - 0.8, 0), 0.25, 1.5)
      : 0.55 - 0.2 * effort;
    const featherWant = fin.pectoral
      ? 0.75 + 0.45 * Math.cos(finPhase + (fin.side > 0 ? Math.PI : 0)) * (0.3 + 0.7 * hover)
      : 0.6;
    fin.spread = approach(fin.spread, spreadWant, dt, 0.05);
    fin.feather = approach(fin.feather, featherWant, dt, 0.05);
    const f = spineFrameAt(spine, up, seg, fin.at[0] * lb, [1, 0, 0]);
    const out = mul(f.r, fin.side);
    fin.origin = add(add(f.p, mul(out, fin.at[2] * lb)), mul(f.u, fin.at[1] * lb));
    let span = norm(add(mul(f.t, Math.cos(fin.spread)), mul(out, Math.sin(fin.spread))));
    let chord = norm(add(mul(f.u, -Math.cos(fin.feather)), mul(f.t, Math.sin(fin.feather))));
    chord = norm(sub(chord, mul(span, dot(chord, span))));
    const droop = fin.pectoral ? 0.25 : 0.8;
    span = rotate(span, f.t, -fin.side * droop);
    chord = rotate(chord, f.t, -fin.side * droop);
    fin.span = span;
    fin.chord = chord;
    fin.flex = 0.12 * row * (fin.pectoral ? 1 : 0.3);
  }
}

/** Writes one clownfish's pose row and baking box into the shared pose texture buffer. */
export function writeClownPoseRow(
  d: Float32Array,
  row: number,
  spine: Vec3[],
  lateral: number[],
  up: Vec3,
  tl: number,
  lb: number,
  hover: number,
  finPhase: number,
  mouth: number,
  eye: readonly [number, number] | number[],
  time: number,
  paired: ClownPairedFin[],
): void {
  const T = KOI_TEXEL;
  const o = 4 * KOI_TEX_WIDTH * row;
  const root = writeSpineCore(d, o, spine, lateral, up, tl, lb, 0.5);
  d.set([0.95, 0.1, finPhase * 0.5, 0.004 + 0.006 * hover], o + 4 * T.dorsal);
  d.set([0.9, 0.08, finPhase * 0.6, 0.004 + 0.004 * hover], o + 4 * T.caudal);
  d.set([0.95, 0.08, finPhase * 0.5 + 1.3, 0.003 + 0.004 * hover], o + 4 * T.anal);
  d.set([mouth, eye[0], time % 1000, eye[1]], o + 4 * T.misc);
  writePairedFins(
    d,
    o,
    root,
    lb,
    paired.map((f, k) => ({
      origin: f.origin,
      length: f.length,
      span: f.span,
      flex: f.flex,
      chord: f.chord,
      phase: finPhase + k,
    })),
  );
  const axes = fishBoxAxes(spine, up, [1, 0, 0]);
  const pad = [0.12 * lb, 0.5 * lb, 0.36 * lb];
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < KOI_SPINE; i++) {
    for (let a = 0; a < 3; a++) {
      const v = dot(spine[i], axes[a]);
      lo[a] = Math.min(lo[a], v - pad[a]);
      hi[a] = Math.max(hi[a], v + pad[a]);
    }
  }
  writeBoxFromAxes(d, o, axes, lo, hi, CLOWN_FIELD);
}

/** Packs one clownfish's ellipsoid spine capsules for anemone tentacle collision. */
export function writeClownBody(
  out: Float32Array,
  o: number,
  spine: Vec3[],
  up: Vec3,
  tl: number,
  lb: number,
): void {
  const seg = tl / (KOI_SPINE - 1);
  let lo: Vec3 = [Infinity, Infinity, Infinity];
  let hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  let maxH = 0;
  for (let i = 0; i < FISH_POINTS; i++) {
    const s = i / (FISH_POINTS - 1);
    const f = spineFrameAt(spine, up, seg, s * lb, [1, 0, 0]);
    const [hw, hh, zc] = clownSection(Math.min(Math.max(s, 0.04), 0.98));
    const p = add(f.p, mul(f.u, zc * lb));
    out.set([p[0], p[1], p[2], hw * lb], o + 4 * i);
    out.set([f.u[0], f.u[1], f.u[2], hh * lb], o + 4 * (FISH_POINTS + i));
    lo = [Math.min(lo[0], p[0]), Math.min(lo[1], p[1]), Math.min(lo[2], p[2])];
    hi = [Math.max(hi[0], p[0]), Math.max(hi[1], p[1]), Math.max(hi[2], p[2])];
    maxH = Math.max(maxH, hh * lb);
  }
  const c = mul(add(lo, hi), 0.5);
  out.set([c[0], c[1], c[2], 0.5 * len(sub(hi, lo)) + maxH], o + 4 * (FISH_TEXELS - 1));
}

/** Creates the four clownfish paired fins (left/right pectoral and pelvic). */
export function createClownPairedFins(rand: () => number): ClownPairedFin[] {
  const mk = (side: number, pectoral: boolean): ClownPairedFin => ({
    side,
    pectoral,
    at: pectoral ? CLOWN_SHAPE.pectoralAt : CLOWN_SHAPE.pelvicAt,
    length: pectoral ? CLOWN_SHAPE.pectoral : CLOWN_SHAPE.pelvic,
    phase: rand() * 6.28,
    spread: 0.8,
    feather: 0.8,
    span: [0, 0, 0],
    chord: [0, 0, 0],
    origin: [0, 0, 0],
    flex: 0,
  });
  return [mk(-1, true), mk(1, true), mk(-1, false), mk(1, false)];
}
