// Pose texture layout, spine frame lookup, and signed-distance helpers for koiWGSL.

import type { KOI_FIELD, KOI_SHAPE, KOI_SPINE, KOI_TEXEL } from './koiWGSL';

export function koiPoseWGSL(
  spine: typeof KOI_SPINE,
  t: typeof KOI_TEXEL,
  shape: typeof KOI_SHAPE,
  field: typeof KOI_FIELD,
): string {
  return /* wgsl */ `
const KOI_N: i32 = ${spine};
const KOI_ROOT: i32 = ${t.root};
const KOI_UP: i32 = ${t.up};
const KOI_BOUND: i32 = ${t.bound};
const KOI_DORSAL: i32 = ${t.dorsal};
const KOI_CAUDAL: i32 = ${t.caudal};
const KOI_ANAL: i32 = ${t.anal};
const KOI_MISC: i32 = ${t.misc};
const KOI_FINS: i32 = ${t.fins};
const KOI_BARBELS: i32 = ${t.barbels};
const KOI_TAIL: f32 = ${shape.tail.toFixed(4)};
const KOI_EYE_OUT: f32 = 0.078448; // body half-width at the eye (s = 0.115), x 0.92
const KOI_BOX: i32 = ${t.box};
const KOI_FIELD_N: vec3u = vec3u(${field.join('u, ')}u);

fn koi_tex(pose: texture_2d<f32>, i: i32) -> vec4f {
  return textureLoad(pose, vec2i(i, 0), 0);
}

// The box the shape is baked into (koi_bake.wgsl): its centre (w: largest voxel size) and
// axes (w: half extents).
struct KoiBox {
  c: vec4f,
  x: vec4f,
  y: vec4f,
  z: vec4f,
};

fn koi_box(pose: texture_2d<f32>) -> KoiBox {
  return KoiBox(koi_tex(pose, KOI_BOX), koi_tex(pose, KOI_BOX + 1), koi_tex(pose, KOI_BOX + 2), koi_tex(pose, KOI_BOX + 3));
}

// The stretch [x, y] of the ray p + dir t inside the box (x > y: it misses).
fn koi_boxClip(b: KoiBox, p: vec3f, dir: vec3f) -> vec2f {
  let r = p - b.c.xyz;
  let o = vec3f(dot(r, b.x.xyz), dot(r, b.y.xyz), dot(r, b.z.xyz));
  let d = vec3f(dot(dir, b.x.xyz), dot(dir, b.y.xyz), dot(dir, b.z.xyz));
  let e = vec3f(b.x.w, b.y.w, b.z.w);
  let inv = 1.0 / select(d, vec3f(1e-12), abs(d) < vec3f(1e-12));
  let ta = (-e - o) * inv;
  let tb = (e - o) * inv;
  let lo = min(ta, tb);
  let hi = max(ta, tb);
  return vec2f(max(max(lo.x, lo.y), lo.z), min(min(hi.x, hi.y), hi.z));
}

// Where x falls in the baked field (texture coordinates).
fn koi_boxUVW(b: KoiBox, x: vec3f) -> vec3f {
  let r = x - b.c.xyz;
  return vec3f(dot(r, b.x.xyz) / b.x.w, dot(r, b.y.xyz) / b.y.w, dot(r, b.z.xyz) / b.z.w) * 0.5 + 0.5;
}

// The stretch of spine nearest a point (root relative), found over the whole spine:
// x = segment index + how far along it, y = distance.
fn koi_nearest(pose: texture_2d<f32>, q: vec3f) -> vec2f {
  var best = 1e20;
  var bs = 0.0;
  var a = koi_tex(pose, 0).xyz;
  for (var i = 0; i < KOI_N - 1; i++) {
    let b = koi_tex(pose, i + 1).xyz;
    let ab = b - a;
    let t = clamp(dot(q - a, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
    let d = q - (a + ab * t);
    let dd = dot(d, d);
    if (dd < best) { best = dd; bs = f32(i) + min(t, 0.999); }
    a = b;
  }
  return vec2f(bs, sqrt(best));
}

// Body coordinates of a point (root relative) on the nearest stretch of spine.
struct KoiCoord {
  u: f32,   // arc length from the snout
  v: f32,   // lateral, towards the fish's right
  w: f32,   // up
  lat: f32, // lateral speed of the spine there (for the fins' lag)
};

// Where to look for the nearest stretch of spine: -1 searches the whole spine; otherwise only
// the segments round this one. Set it from the baked field (its z) or to -1 before evaluating
// at a new place; successive evaluations close together then follow on from each other.
var<private> koiHint: i32 = -1;
// How far its lips are pushed out and open (misc.x: feeding, 0..1), for koi_lips.
var<private> koiGape: f32 = 0.0;

fn koi_coord(pose: texture_2d<f32>, q: vec3f, up: vec3f, seg: f32) -> KoiCoord {
  var best = 1e20;
  var bi = 0;
  var bt = 0.0;
  let lo = select(0, max(koiHint - 2, 0), koiHint >= 0);
  let n = select(KOI_N - 1, min(koiHint + 2, KOI_N - 2) - lo + 1, koiHint >= 0);
  for (var k = 0; k < n; k++) {
    let i = lo + k;
    let a = koi_tex(pose, i).xyz;
    let b = koi_tex(pose, i + 1).xyz;
    let ab = b - a;
    let t = clamp(dot(q - a, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
    let d = q - (a + ab * t);
    let dd = dot(d, d);
    if (dd < best) { best = dd; bi = i; bt = t; }
  }
  koiHint = bi;
  let p0 = koi_tex(pose, bi);
  let p1 = koi_tex(pose, bi + 1);
  let ts = normalize(p1.xyz - p0.xyz);
  var t0 = ts;
  var t1 = ts;
  if (bi > 0) { t0 = normalize(ts + normalize(p0.xyz - koi_tex(pose, bi - 1).xyz)); }
  if (bi < KOI_N - 2) { t1 = normalize(ts + normalize(koi_tex(pose, bi + 2).xyz - p1.xyz)); }
  let T = normalize(mix(t0, t1, bt));
  let c = mix(p0.xyz, p1.xyz, bt);
  let U = normalize(up - dot(up, T) * T);
  let N = cross(U, T); // T runs tailwards, so this is the fish's right
  let r = q - c;
  return KoiCoord((f32(bi) + bt) * seg + dot(r, T), dot(r, N), dot(r, U), mix(p0.w, p1.w, bt));
}

// Direction along the spine (towards the tail) nearest a point (root relative).
fn koi_tangent(pose: texture_2d<f32>, q: vec3f) -> vec3f {
  var best = 1e20;
  var bi = 0;
  var a = koi_tex(pose, 0).xyz;
  for (var i = 0; i < KOI_N - 1; i++) {
    let b = koi_tex(pose, i + 1).xyz;
    let ab = b - a;
    let t = clamp(dot(q - a, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
    let d = q - (a + ab * t);
    let dd = dot(d, d);
    if (dd < best) { best = dd; bi = i; }
    a = b;
  }
  return normalize(koi_tex(pose, bi + 1).xyz - koi_tex(pose, bi).xyz);
}

`;
}
