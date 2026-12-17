// The clownfish's shape (Amphiprion ocellaris) as a signed distance field, and its colours, for
// the reef globe's ray tracer. Two fish share one pose texture (a row each, written every frame
// by Clownfish.ts, laid out like the koi's: KOI_TEXEL) and one baked field (clown_bake.wgsl: the
// two fields stacked along z).
//
// As for the koi, the body is swept along the spine: a point near the fish is mapped to body
// coordinates (u along, v to the right, w up) on the nearest stretch of spine, and there the body
// is an egg-shaped section; the median fins are membranes that bend with it, the paired fins
// membranes in their own frames. A clownfish is short and deep, round-headed and blunt-nosed,
// with a large eye high on the head; its fins are rounded: a low spiny dorsal and a taller soft
// one behind it, a rounded anal fin, a fan of a tail, big round pectorals it rows with.
//
// Colours: bright orange, three white bars (one curving behind the eye, one at mid-body bulging
// forward in the middle, a narrow one before the tail), each edged with a thin black line; the
// fins orange with black margins.

import { KOI_SPINE, KOI_TEXEL } from './koiWGSL';
export { clownShadeWGSL } from './clownShadeWGSL';
import { CLOWN_BODY_WGSL } from './clownBodyWGSL';
import { CLOWN_FINS_WGSL } from './clownFinsWGSL';

/** The pose texture: one row per fish. */
export const CLOWN_FISH = 2;
/** Voxels of each fish's baked field (along the fish, its up, its right); the texture stacks
 *  them along the last axis. */
export const CLOWN_FIELD = [96, 64, 48] as const;

/** Proportions, in units of the body length (snout to tail base). */
export const CLOWN_SHAPE = {
  tail: 0.33, // tail fin beyond the body
  pectoral: 0.27,
  pelvic: 0.17,
  pectoralAt: [0.27, -0.06, 0.07], // base: along, up, out (fractions of body length)
  pelvicAt: [0.36, -0.17, 0.03],
  /** Half width and half height of the body at its widest and deepest (for collisions). */
  halfWidth: 0.098,
  halfHeight: 0.22,
} as const;

/** Where the body's sweep starts (body lengths from the snout's tip; see clown_body). */
const NOSE = 0.06;

/** The body's section over the head (s < 0.3, as clown_section): half width, half height, centre
 *  height (body lengths). */
function headSection(s: number): [number, number, number] {
  const rise = (m: number, p: number, blunt: number): number => {
    const x = s / p;
    return m * Math.max(x * (2 - x), 1e-5) ** blunt;
  };
  const top = rise(0.235, 0.37, 0.36);
  const bot = rise(0.205, 0.43, 0.4);
  return [rise(0.098, 0.3, 0.42), 0.5 * (top + bot), 0.5 * (top - bot)];
}

export function clownWGSL(): string {
  const t = KOI_TEXEL;
  return /* wgsl */ `
const CLOWN_N: i32 = ${KOI_SPINE};
const CLOWN_TAIL: f32 = ${CLOWN_SHAPE.tail.toFixed(4)};
const CLOWN_END: f32 = 1.12;
// Where the body's sweep starts (body lengths from the snout's tip): the snout is a cap in front.
const CLOWN_NOSE: f32 = ${NOSE};
// The body's section there and at the eye (as clown_section: half width, half height, centre).
const CLOWN_NOSE_SEC: vec3f = vec3f(${headSection(NOSE).map((v) => v.toFixed(6)).join(', ')});
const CLOWN_EYE_SEC: vec3f = vec3f(${headSection(0.13).map((v) => v.toFixed(6)).join(', ')});
const CLOWN_FIELD_N: vec3u = vec3u(${CLOWN_FIELD.join('u, ')}u);
const CLOWN_FISH: i32 = ${CLOWN_FISH};
const CLOWN_ROOT: i32 = ${t.root};
const CLOWN_UP: i32 = ${t.up};
const CLOWN_BOUND: i32 = ${t.bound};
const CLOWN_DORSAL: i32 = ${t.dorsal};
const CLOWN_CAUDAL: i32 = ${t.caudal};
const CLOWN_ANAL: i32 = ${t.anal};
const CLOWN_MISC: i32 = ${t.misc};
const CLOWN_FINS: i32 = ${t.fins};
const CLOWN_BOX: i32 = ${t.box};

fn clown_tex(pose: texture_2d<f32>, row: i32, i: i32) -> vec4f {
  return textureLoad(pose, vec2i(i, row), 0);
}

fn clown_box(pose: texture_2d<f32>, row: i32) -> KoiBox {
  return KoiBox(clown_tex(pose, row, CLOWN_BOX), clown_tex(pose, row, CLOWN_BOX + 1), clown_tex(pose, row, CLOWN_BOX + 2), clown_tex(pose, row, CLOWN_BOX + 3));
}

// Where x falls in fish row's part of the stacked field (texture coordinates).
fn clown_fieldUVW(b: KoiBox, x: vec3f, row: i32) -> vec3f {
  let f = koi_boxUVW(b, x);
  let half = 0.5 / f32(CLOWN_FIELD_N.z);
  return vec3f(f.xy, (f32(row) + clamp(f.z, half, 1.0 - half)) / f32(CLOWN_FISH));
}

// The stretch of spine nearest a point (root relative), over the whole spine: x = segment +
// how far along it, y = distance.
fn clown_nearest(pose: texture_2d<f32>, row: i32, q: vec3f) -> vec2f {
  var best = 1e20;
  var bs = 0.0;
  var a = clown_tex(pose, row, 0).xyz;
  for (var i = 0; i < CLOWN_N - 1; i++) {
    let b = clown_tex(pose, row, i + 1).xyz;
    let ab = b - a;
    let t = clamp(dot(q - a, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
    let d = q - (a + ab * t);
    let dd = dot(d, d);
    if (dd < best) { best = dd; bs = f32(i) + min(t, 0.999); }
    a = b;
  }
  return vec2f(bs, sqrt(best));
}

// Where to look for the nearest stretch of spine (as koiHint): -1 searches the whole spine.
var<private> clownHint: i32 = -1;
// The body's frame where clown_coord last placed a point: along the spine (towards the tail),
// and up (for the scales' relief).
var<private> clownT: vec3f;
var<private> clownU: vec3f;

fn clown_coord(pose: texture_2d<f32>, row: i32, q: vec3f, up: vec3f, seg: f32) -> KoiCoord {
  var best = 1e20;
  var bi = 0;
  var bt = 0.0;
  let lo = select(0, max(clownHint - 2, 0), clownHint >= 0);
  let n = select(CLOWN_N - 1, min(clownHint + 2, CLOWN_N - 2) - lo + 1, clownHint >= 0);
  for (var k = 0; k < n; k++) {
    let i = lo + k;
    let a = clown_tex(pose, row, i).xyz;
    let b = clown_tex(pose, row, i + 1).xyz;
    let ab = b - a;
    let t = clamp(dot(q - a, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
    let d = q - (a + ab * t);
    let dd = dot(d, d);
    if (dd < best) { best = dd; bi = i; bt = t; }
  }
  clownHint = bi;
  let p0 = clown_tex(pose, row, bi);
  let p1 = clown_tex(pose, row, bi + 1);
  let ts = normalize(p1.xyz - p0.xyz);
  var t0 = ts;
  var t1 = ts;
  if (bi > 0) { t0 = normalize(ts + normalize(p0.xyz - clown_tex(pose, row, bi - 1).xyz)); }
  if (bi < CLOWN_N - 2) { t1 = normalize(ts + normalize(clown_tex(pose, row, bi + 2).xyz - p1.xyz)); }
  let T = normalize(mix(t0, t1, bt));
  let c = mix(p0.xyz, p1.xyz, bt);
  let U = normalize(up - dot(up, T) * T);
  let N = cross(U, T);
  clownT = T;
  clownU = U;
  let r = q - c;
  return KoiCoord((f32(bi) + bt) * seg + dot(r, T), dot(r, N), dot(r, U), mix(p0.w, p1.w, bt));
}
${CLOWN_BODY_WGSL}
${CLOWN_FINS_WGSL}fn clown_map(pose: texture_2d<f32>, row: i32, x: vec3f) -> vec2f {
  let root = clown_tex(pose, row, CLOWN_ROOT);
  let upl = clown_tex(pose, row, CLOWN_UP);
  let q = x - root.xyz;
  let bnd = clown_tex(pose, row, CLOWN_BOUND);
  let db = length(q - bnd.xyz) - bnd.w;
  if (db > 0.02) { return vec2f(db, 0.0); }
  let lb = upl.w;
  let seg = root.w / f32(CLOWN_N - 1);
  let c = clown_coord(pose, row, q, upl.xyz, seg);
  let secN = clown_section(clamp(c.u / lb, CLOWN_NOSE, CLOWN_END));
  var d = clown_body(c, lb, secN, clown_tex(pose, row, CLOWN_MISC).x);
  var m = 0.0;
  // The eye: big, set high on the side of the head.
  if (c.u < 0.24 * lb) {
    let er = 0.047 * lb;
    let se = CLOWN_EYE_SEC * lb;
    let de = length(vec3f(c.u - 0.13 * lb, abs(c.v) - (se.x * 0.9 - 0.35 * er), c.w - se.z - 0.42 * se.y)) - er;
    if (de < d) { d = de; m = 1.0; }
  }
  let dcf = clown_caudal(pose, row, c, lb, d).x;
  var df = min(clown_dorsal(pose, row, c, lb, secN, d).x, clown_anal(pose, row, c, lb, secN, d).x);
  for (var i = 0; i < 4; i++) { df = min(df, clown_paired(pose, row, q, i, min(d, df)).x); }
  let isFin = min(df, dcf) < d;
  let body = koi_smin(d, dcf, 0.025 * lb);
  return vec2f(koi_smin(body, df, 0.008 * lb), select(m, 2.0, isFin));
}

fn clown_normal(pose: texture_2d<f32>, row: i32, x: vec3f) -> vec3f {
  let e = 0.0005;
  let k = vec2f(1.0, -1.0);
  return normalize(
    k.xyy * clown_map(pose, row, x + k.xyy * e).x + k.yyx * clown_map(pose, row, x + k.yyx * e).x +
    k.yxy * clown_map(pose, row, x + k.yxy * e).x + k.xxx * clown_map(pose, row, x + k.xxx * e).x);
}

// Distance (in body lengths) from s to the white of a bar centred at c with half widths front
// and back (negative inside the white).
fn clown_bar(s: f32, c: f32, front: f32, back: f32) -> f32 {
  return max(c - front - s, s - (c + back));
}

// The colour of the skin at body coordinates c (h: -1 belly .. 1 back), or of a fin.
fn clown_paint(c: KoiCoord, lb: f32, s: f32, h: f32, fin: f32, edge: f32, foot: f32) -> vec3f {
  let orange = mix(vec3f(1.0, 0.27, 0.006), vec3f(1.0, 0.38, 0.03), smoothstep(-0.2, -0.9, h));
  let white = vec3f(0.93, 0.93, 0.9);
  let black = vec3f(0.025, 0.02, 0.02);
  // The bars: behind the eye (curving back at its ends), mid-body (bulging forward in the
  // middle), before the tail.
  let b1 = clown_bar(s, 0.215 + 0.03 * h * h, 0.032, 0.036);
  let bulge = 0.055 * max(0.0, 1.0 - abs(h - 0.05) / 0.55);
  let b2 = clown_bar(s, 0.53, 0.042 + bulge, 0.04);
  let b3 = clown_bar(s, 0.925, 0.022, 0.024);
  let bar = min(min(b1, b2), b3);
  // (Lines finer than a pixel fade to the colours either side, so they never shimmer.)
  let line = 0.0095;
  let aa = max(foot / lb, 0.002);
  var col = orange;
  col = mix(col, black, smoothstep(line + aa, line - aa, bar) * (1.0 - fin));
  col = mix(col, white, smoothstep(aa, -aa, bar) * (1.0 - fin));
  // Fins: orange, with a black margin (the mid-body bar runs up into the dorsal fin's notch).
  if (fin > 0.5) {
    col = orange * 0.95;
    col = mix(col, white, smoothstep(aa, -aa, b2) * step(0.0, h));
    col = mix(col, black, smoothstep(0.017 + aa, 0.017 - aa, edge));
  }
  return col;
}
`;
}
