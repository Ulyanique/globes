// Paired-fin dynamics, barbel trailing, pose texture packing, and baking box for Koi.

import { KOI_FIELD, KOI_SHAPE, KOI_SPINE, KOI_TEXEL } from './koiWGSL';
import { add, approach, clamp, cross, dot, len, mul, norm, rotate, sub, type Vec3 } from '../math/vec3';
import { fishBoxAxes, spineFrameAt, writeBoxFromAxes, writePairedFins, writeSpineCore } from './pose';

export interface KoiPairedFin {
  side: number; // -1 left, +1 right
  at: readonly number[]; // base: along, up, out (body lengths)
  length: number;
  spread: number;
  feather: number;
  droop: number;
  origin: Vec3;
  span: Vec3;
  chord: Vec3;
  flex: number;
  flexV: number;
  prevMid: Vec3 | null;
  phase: number;
}

/** Updates paired pectoral/pelvic fin postures and damped spring membrane flex for one frame. */
export function updateKoiPairedFins(
  paired: KoiPairedFin[],
  spine: Vec3[],
  up: Vec3,
  tl: number,
  lb: number,
  dt: number,
  state: string,
  time: number,
  speed: number,
  yawRate: number,
  activity: number,
): void {
  const seg = tl / (KOI_SPINE - 1);
  const braking = state !== 'glide' && speed > 0.25 * tl && activity < 0.1;
  const turn = clamp(yawRate / 1.5, -1, 1);
  const hoverK = state === 'hover' ? 1 : 0;
  const sculling = Math.sin(time * 2 * Math.PI * 1.25);

  for (let k = 0; k < 4; k++) {
    const fin = paired[k];
    const pect = k < 2;
    const s = fin.side;
    let spread = 0.6;
    let feather = 0.9;
    let droop = 0.3;
    if (pect) {
      if (state === 'burst' || state === 'escape') { spread = 0.22; feather = 0.25; droop = 0.12; }
      else if (state === 'glide') { spread = 1.05; feather = 1.25; droop = 0.32; }
      else if (state === 'hover') {
        const sc = sculling * s;
        spread = 1.15 + 0.15 * sc;
        feather = 0.75 + 0.45 * Math.sin(time * 2 * Math.PI * 1.25 + (s > 0 ? Math.PI : 0) + 1.2);
        droop = 0.45;
      } else { spread = 0.55 + 0.1 * Math.sin(time * 0.8 + k); feather = 0.95; droop = 0.3; }
      if (braking) { spread = 1.35; feather = 0.15; droop = 0.3; }
      spread = clamp(spread + 0.35 * turn * -s, 0.15, 1.45);
    } else {
      spread = state === 'burst' ? 0.25 : state === 'hover' ? 0.7 : 0.5;
      feather = 0.6;
      droop = 0.75;
    }
    const tau = state === 'burst' || state === 'escape' ? 0.08 : 0.22;
    fin.spread = approach(fin.spread, spread, dt, tau);
    fin.feather = approach(fin.feather, feather, dt, tau);
    fin.droop = approach(fin.droop, droop, dt, tau);

    const f = spineFrameAt(spine, up, seg, fin.at[0] * lb, [0, 1, 0]);
    const back = f.t;
    const out = mul(f.r, s);
    const origin = add(add(f.p, mul(out, fin.at[2] * lb)), mul(f.u, fin.at[1] * lb));
    let span = norm(add(mul(back, Math.cos(fin.spread)), mul(out, Math.sin(fin.spread))));
    let chord = norm(add(mul(f.u, -Math.cos(fin.feather)), mul(back, Math.sin(fin.feather))));
    chord = norm(sub(chord, mul(span, dot(chord, span))));
    span = rotate(span, f.t, -s * fin.droop);
    chord = rotate(chord, f.t, -s * fin.droop);
    fin.origin = origin;
    fin.span = span;
    fin.chord = chord;

    const F = fin.length * lb;
    const nrm = cross(span, chord);
    const mid = add(origin, mul(span, 0.6 * F));
    const vMid = fin.prevMid && dt > 0 ? mul(sub(mid, fin.prevMid), 1 / dt) : ([0, 0, 0] as Vec3);
    fin.prevMid = mid;
    const vn = dot(mul(vMid, -1), nrm);
    const omega = 2 * Math.PI * (pect ? 2.4 : 3.0);
    const zeta = 0.28;
    const drive = (pect ? 26 : 18) * vn * Math.abs(vn) / F + (pect ? 5 : 3) * vn / F;
    const steps = Math.max(1, Math.ceil(dt * 480));
    const h = dt / steps;
    for (let n = 0; n < steps; n++) {
      const acc = -omega * omega * fin.flex - 2 * zeta * omega * fin.flexV + drive;
      fin.flexV += acc * h;
      fin.flex += fin.flexV * h;
    }
    fin.flex = clamp(fin.flex, -0.6, 0.6);
    fin.phase += 2 * Math.PI * (0.9 + 1.5 * speed / tl + 0.8 * hoverK) * dt;
  }
}

/** Updates the two trailing pairs of koi barbels relative to the snout frame. */
export function updateKoiBarbels(
  spine: Vec3[],
  up: Vec3,
  tl: number,
  lb: number,
  dt: number,
  prevTips: Vec3[],
): { base: Vec3[]; tips: Vec3[] } {
  const seg = tl / (KOI_SPINE - 1);
  const base: Vec3[] = [];
  const rest: Vec3[] = [];
  for (const [along, out, upw, l] of [[0.025, 0.03, -0.03, 0.05], [0.04, 0.042, -0.035, 0.07]] as const) {
    for (const sd of [-1, 1]) {
      const f = spineFrameAt(spine, up, seg, along * lb, [0, 1, 0]);
      const b = add(add(f.p, mul(f.r, sd * out * lb)), mul(f.u, upw * lb));
      const dir = norm(add(add(mul(f.t, -0.6), mul(f.u, -0.8)), mul(f.r, sd * 0.35)));
      base.push(b);
      rest.push(add(b, mul(dir, l * lb)));
    }
  }
  const source = prevTips.length === 4 ? prevTips : rest;
  const tips = source.map((tip, i) => {
    const t = add(tip, mul(sub(rest[i], tip), 1 - Math.exp(-dt / 0.07)));
    return add(base[i], mul(norm(sub(t, base[i])), len(sub(rest[i], base[i]))));
  });
  return { base, tips };
}

/** Packs the koi's spine, fins, barbels, and baking box into its KOI_TEX_WIDTH pose row. */
export function writeKoiPoseRow(
  d: Float32Array,
  spine: Vec3[],
  lateral: number[],
  up: Vec3,
  tl: number,
  lb: number,
  seg: number,
  hover: number,
  dorsal: { raise: number; phase: number },
  caudal: { spread: number; phase: number },
  anal: { raise: number },
  gape: number,
  visible: boolean,
  time: number,
  paired: KoiPairedFin[],
  barbelBase: Vec3[],
  barbelTips: Vec3[],
): void {
  const T = KOI_TEXEL;
  const root = writeSpineCore(d, 0, spine, lateral, up, tl, lb, 0.45);
  d.set([dorsal.raise, 0.12, dorsal.phase, 0.006 + 0.01 * hover], 4 * T.dorsal);
  d.set([caudal.spread, 0.1, caudal.phase, 0.005 + 0.004 * hover], 4 * T.caudal);
  d.set([anal.raise, 0.1, dorsal.phase + 1.3, 0.004 + 0.006 * hover], 4 * T.anal);
  d.set([gape, visible ? 1 : 0, time % 1000, 0], 4 * T.misc);
  writePairedFins(d, 0, root, lb, paired);
  for (let k = 0; k < 4; k++) {
    const b = sub(barbelBase[k] ?? spine[0], root);
    const t = sub(barbelTips[k] ?? spine[0], root);
    d.set([b[0], b[1], b[2], 0], 4 * (T.barbels + 2 * k));
    d.set([t[0], t[1], t[2], 0], 4 * (T.barbels + 2 * k + 1));
  }
  const axes = fishBoxAxes(spine, up, [0, 1, 0]);
  const R = 0.5 * lb;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < KOI_SPINE; i++) {
    const t = norm(sub(spine[Math.min(i + 1, KOI_SPINE - 1)], spine[Math.max(i - 1, 0)]));
    for (let a = 0; a < 3; a++) {
      const c = dot(spine[i], axes[a]);
      const ta = Math.abs(dot(t, axes[a]));
      const pad = R * Math.max(Math.sqrt(Math.max(0, 1 - ta * ta)), 0.35) + 0.5 * seg;
      lo[a] = Math.min(lo[a], c - pad);
      hi[a] = Math.max(hi[a], c + pad);
    }
  }
  writeBoxFromAxes(d, 0, axes, lo, hi, KOI_FIELD);
}

/** Creates the four paired fins (left/right pectoral and pelvic) with randomized initial phase. */
export function createKoiPairedFins(rand: () => number): KoiPairedFin[] {
  const mk = (side: number, at: readonly number[], length: number): KoiPairedFin => ({
    side, at, length, spread: 0.6, feather: 0.9, droop: 0.3, flex: 0, flexV: 0, phase: rand() * 6.28,
    span: [0, 0, 0], chord: [0, 0, 0], origin: [0, 0, 0], prevMid: null,
  });
  return [
    mk(-1, KOI_SHAPE.pectoralAt, KOI_SHAPE.pectoral),
    mk(1, KOI_SHAPE.pectoralAt, KOI_SHAPE.pectoral),
    mk(-1, KOI_SHAPE.pelvicAt, KOI_SHAPE.pelvic),
    mk(1, KOI_SHAPE.pelvicAt, KOI_SHAPE.pelvic),
  ];
}

/** Advances dorsal, caudal, and anal fin posture and flutter phases for one frame. */
export function stepKoiMedianFins(
  state: string,
  dt: number,
  freq: number,
  dorsal: { raise: number; phase: number },
  caudal: { spread: number; phase: number },
  anal: { raise: number },
): void {
  const hoverK = state === 'hover' ? 1 : 0;
  const dorsalTarget = state === 'burst' ? 0.35 : state === 'escape' ? 0.5 : state === 'hover' ? 1 : 0.88;
  dorsal.raise = approach(dorsal.raise, dorsalTarget, dt, 0.3);
  dorsal.phase += 2 * Math.PI * (1.1 + 0.6 * hoverK) * dt;
  caudal.spread = approach(caudal.spread, state === 'burst' || state === 'escape' ? 1 : state === 'glide' ? 0.55 : 0.8, dt, 0.25);
  caudal.phase += 2 * Math.PI * (1.3 + freq) * dt;
  anal.raise = approach(anal.raise, state === 'burst' ? 0.5 : 0.9, dt, 0.3);
}
