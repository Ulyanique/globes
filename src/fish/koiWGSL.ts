// The koi's shape, as a signed distance field, shared by the renderer (ray traced through the
// glass and the water) and the photon tracer (the fish's shadow in the light and on the sand).
//
//
// Pose texture layout and helpers live in ./koiPoseWGSL.

import { KOI_FINS_WGSL } from './koiFinsWGSL';
import { koiPoseWGSL } from './koiPoseWGSL';

export const KOI_SPINE = 16;
export const KOI_TEX_WIDTH = 64;
/** Texel indices in the pose texture (after the spine points 0..15). */
export const KOI_TEXEL = {
  root: 16, // xyz: root position (sim frame); w: total length
  up: 17, // xyz: the fish's up; w: body length (snout to tail base)
  bound: 18, // xyz: bounding sphere centre (root relative); w: radius
  dorsal: 19, // x: raise 0..1, y: lean gain, z: ripple phase, w: ripple amplitude
  caudal: 20, // x: spread 0..1, y: lean gain, z: ripple phase, w: ripple amplitude
  anal: 21, // x: raise, y: lean gain, z: ripple phase, w: ripple amplitude
  misc: 22, // x: mouth (0..1), y: visible (0/1), z: time (s)
  fins: 24, // 4 paired fins x 3 texels: origin (w: length), span dir (w: flex), chord dir (w: ripple phase)
  barbels: 36, // 4 barbels x 2 texels: base, tip (root relative)
  box: 44, // the box the shape is baked into: centre (w: largest voxel size), then 3 axes (w: half extent)
} as const;

/** Voxels of the shape field baked every frame over the box (koi_bake.wgsl): along the fish,
 *  its up, its right. */
export const KOI_FIELD = [128, 64, 64] as const;

/** Body proportions, in units of the body length (snout to tail base). */
export const KOI_SHAPE = {
  tail: 0.6, // caudal fin length beyond the body
  pectoral: 0.34, // fin lengths
  pelvic: 0.18,
  pectoralAt: [0.25, -0.055, 0.07], // base: along, up, out (fractions of body length)
  pelvicAt: [0.5, -0.1, 0.035],
} as const;

export function koiWGSL(): string {
  const head = koiPoseWGSL(KOI_SPINE, KOI_TEXEL, KOI_SHAPE, KOI_FIELD);
  return head + /* wgsl */ `// A smooth profile along the body (s = 0 snout .. 1 tail base): a blunt rise from the snout
// to its peak m at s = p, a cosine fall to e at the tail base, then the tail stalk running on
// into the root of the tail fin, easing down to tip times e by KOI_END. (It flattens sideways
// faster than it narrows, so the body thins smoothly into the fin, which is fleshy and opaque
// at its root, rather than ending in a cap.) Returns (value, d value / ds).
const KOI_END: f32 = 1.16;
fn koi_prof(s: f32, m: f32, p: f32, e: f32, tip: f32) -> vec2f {
  if (s <= 0.0) { return vec2f(0.0, 0.0); }
  if (s < p) {
    let x = s / p;
    let q = max(x * (2.0 - x), 1e-5);
    let r = pow(q, 0.42);
    return vec2f(m * r, m * 0.42 * pow(q, -0.58) * (2.0 - 2.0 * x) / p);
  }
  if (s < 1.0) {
    let y = (s - p) / (1.0 - p);
    return vec2f(e + (m - e) * 0.5 * (1.0 + cos(3.14159265 * y)), -(m - e) * 1.5707963 * sin(3.14159265 * y) / (1.0 - p));
  }
  let z = clamp((s - 1.0) / (KOI_END - 1.0), 0.0, 1.0);
  let k = 1.0 - tip;
  return vec2f(e * (1.0 - k * z * z * (3.0 - 2.0 * z)), -e * k * 6.0 * z * (1.0 - z) / (KOI_END - 1.0));
}

// Body outline at s: x = half width, y = half height, z = centre height, w = steepest slope.
fn koi_section(s: f32) -> vec4f {
  let top = koi_prof(s, 0.152, 0.36, 0.052, 0.4);
  let bot = koi_prof(s, 0.122, 0.44, 0.048, 0.4);
  let wid = koi_prof(s, 0.102, 0.28, 0.024, 0.1);
  return vec4f(wid.x, 0.5 * (top.x + bot.x), 0.5 * (top.x - bot.x), max(max(abs(top.y), abs(bot.y)), abs(wid.y)));
}

fn koi_ellipse(p: vec2f, r: vec2f) -> f32 {
  let k0 = length(p / r);
  let k1 = length(p / (r * r));
  return k0 * (k0 - 1.0) / max(k1, 1e-6);
}

// Smooth minimum (quadratic; exact min beyond k apart, so a far-away 1e9 stays harmless).
fn koi_smin(a: f32, b: f32, k: f32) -> f32 {
  let h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}

// The body, in body coordinates (lb: body length).
fn koi_body(c: KoiCoord, lb: f32, secN: vec4f) -> f32 {
  let s = c.u / lb;
  let sec = secN * vec4f(lb, lb, lb, 1.0);
  let A = max(sec.x, 1e-4);
  let B = max(sec.y, 1e-4);
  // An egg-shaped oval: taller than wide, fuller towards the belly, narrower over the back.
  let wn = clamp((c.w - sec.z) / B, -1.0, 1.0);
  let egg = 1.0 - 0.13 * wn;
  var d = koi_ellipse(vec2f(c.v / egg, c.w - sec.z), vec2f(A, B)) * min(egg, 1.0) / sqrt(1.0 + sec.w * sec.w);
  // Snout and the end of the tail stalk (inside the tail fin's root).
  let ax = max(-c.u, c.u - KOI_END * lb);
  if (ax > 0.0) { d = length(vec2f(max(d, 0.0), ax)) + min(d, 0.0); }
  // Lips: a fleshy ring round the mouth at the front of the snout, opening forward and a
  // little down.
  if (s > 0.09) { return d; }
  return koi_smin(d, koi_lips(c, lb).x, 0.016 * lb);
}

// The lips (x: distance) and how far into the mouth's opening a point is (y: 0..1).
// Feeding (koiGape), the lips push forward into a short open tube (a carp's mouth protrudes)
// and the opening widens.
fn koi_lips(c: KoiCoord, lb: f32) -> vec2f {
  let g = koiGape;
  let axis = vec3f(-0.9, 0.0, -0.44);
  let mp = vec3f(c.u - 0.012 * lb, c.v * 1.15, c.w + 0.036 * lb) - axis * (0.022 * lb * g);
  let along = dot(mp, axis);
  let radial = length(mp - axis * along);
  let ring = 0.018 * lb * (1.0 + 0.45 * g);
  // (Pushed out, the ring is drawn back along the axis into a short tube to the snout.)
  let back = clamp(along, -0.024 * lb * g, 0.0);
  let lip = length(vec2f(radial - ring, (along - back) * 1.3)) - 0.0085 * lb * (1.0 - 0.15 * g);
  let open = ring - 0.002 * lb;
  return vec2f(lip, smoothstep(open, open - 0.008 * lb, radial) * smoothstep(-0.006 * lb - 0.024 * lb * g, 0.004 * lb, along));
}
${KOI_FINS_WGSL}
// Distance to the koi from a point in the sim frame, and what was hit:
// x = distance, y = material (0 skin, 1 eye, 2 fin, 3 barbel).
fn koi_map(pose: texture_2d<f32>, x: vec3f) -> vec2f {
  let root = koi_tex(pose, KOI_ROOT);
  let upl = koi_tex(pose, KOI_UP);
  let q = x - root.xyz;
  let bnd = koi_tex(pose, KOI_BOUND);
  let db = length(q - bnd.xyz) - bnd.w;
  if (db > 0.02) { return vec2f(db, 0.0); }
  let lb = upl.w;
  let seg = root.w / f32(KOI_N - 1);
  let c = koi_coord(pose, q, upl.xyz, seg);
  koiGape = koi_tex(pose, KOI_MISC).x;

  let secN = koi_section(clamp(c.u / lb, 0.0, KOI_END));
  var d = koi_body(c, lb, secN);
  var m = 0.0;

  // Eyes: slightly domed, set into the sides of the head.
  if (c.u < 0.2 * lb) {
    let er = 0.022 * lb;
    let de = length(vec3f(c.u - 0.11 * lb, abs(c.v) - (KOI_EYE_OUT * lb - 0.3 * er), c.w - 0.036 * lb)) - er;
    if (de < d) { d = de; m = 1.0; }
  }

  // Barbels: two pairs of short whiskers at the corners of the mouth.
  for (var i = 0; i < select(0, 4, c.u < 0.16 * lb); i++) {
    let a = koi_tex(pose, KOI_BARBELS + 2 * i);
    let b = koi_tex(pose, KOI_BARBELS + 2 * i + 1);
    let dbb = koi_capsule(q, a.xyz, b.xyz, mix(0.0045, 0.0025, 0.5) * lb);
    if (dbb < d) { d = dbb; m = 3.0; }
  }

  // Fins (translucent): blended onto the body at their roots; the tail fin with a broader
  // fillet, so the stalk flows into it.
  let dcf = koi_caudal(pose, c, lb, d);
  var df = min(koi_dorsal(pose, c, lb, secN, d), koi_anal(pose, c, lb, secN, d));
  for (var i = 0; i < 4; i++) { df = min(df, koi_paired(pose, q, i, min(d, df))); }
  let isFin = min(df, dcf) < d;
  let body = koi_smin(d, dcf, 0.02 * lb);
  return vec2f(koi_smin(body, df, 0.006 * lb), select(m, 2.0, isFin));
}

fn koi_normal(pose: texture_2d<f32>, x: vec3f) -> vec3f {
  let e = 0.0006;
  let k = vec2f(1.0, -1.0);
  return normalize(
    k.xyy * koi_map(pose, x + k.xyy * e).x + k.yyx * koi_map(pose, x + k.yyx * e).x +
    k.yxy * koi_map(pose, x + k.yxy * e).x + k.xxx * koi_map(pose, x + k.xxx * e).x);
}
`;
}

