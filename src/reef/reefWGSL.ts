// The reef in the globe's ray tracer. The anemone: each stretch of a ray near it walks the grid
// its primitives are listed in (built every frame, reef_build.wgsl) and tests them exactly:
// tentacles are chains of round cones along a smooth curve, tapering all the way to a rounded
// tip, the body bilinear patches with smooth normals, the mouth a flattened spheroid.
// The rock and the sand under it: coral sand, and reef rock grown over with coralline algae.
//
// The anemone is an iridescent, translucent purple: its tissue lets the light through (it glows
// where the sun is behind it, most at the thin edges of each finger), and a thin film on its
// surface sends the light back in shifting colours (violet, blue, magenta, a touch of gold) as
// the angle changes, so it shimmers as it sways. Its tentacles pale towards their tips, which
// glow faintly.

import { BODY_AROUND } from './anemone';
import { BODY_HEIGHT } from './anemoneShape';
import { BRAIN, PERCH, rockHeight } from './rock';
import { REEF_GRID, REEF_PRIM_TEXELS, REEF_PRIMS_PER_ROW, REEF_REF_WIDTH } from './reefShared';
import { reefShadeWGSL } from './reefShadeWGSL';

const f = (v: number): string => v.toFixed(6);

/** The anemone's bounding sphere in the globe's frame: round its foot and crown, wide enough for
 *  its tentacles however the water bends them. */
const BOUND_CENTRE = [PERCH[0], rockHeight(PERCH[0], PERCH[1]) + BODY_HEIGHT * 0.8, PERCH[1]];
const BOUND_RADIUS = 0.56;

export function reefRenderWGSL(): string {
  return /* wgsl */ `
const REEF_GRID: i32 = ${REEF_GRID};
const REEF_REF_WIDTH: u32 = ${REEF_REF_WIDTH}u;
const REEF_PRIM_TEXELS: u32 = ${REEF_PRIM_TEXELS}u;
const REEF_PRIMS_PER_ROW: u32 = ${REEF_PRIMS_PER_ROW}u;
const REEF_RADIUS_STEP: f32 = 0.0004;
const REEF_AROUND: f32 = ${BODY_AROUND}.0;
const REEF_BOUND_C: vec3f = vec3f(${BOUND_CENTRE.map(f).join(', ')});
const REEF_BOUND_R: f32 = ${f(BOUND_RADIUS)};
const REEF_BRAIN: vec3f = vec3f(${BRAIN.map(f).join(', ')});
// How near an outline (in pixels) a ray must pass for the pixel to go to the edge pass.
const EDGE_MARGIN: f32 = 0.85;

struct ReefHit {
  t: f32,
  prim: i32,
  u: f32, // capsule: along it (0..1); patch: round the axis
  v: f32, // patch: up the column / in towards the mouth
  rim: f32, // 1: the hit is within a pixel and a half of its tentacle's outline
  near: f32, // the nearest place along the ray it passed a tentacle by within that (1e9: none)
  nearBody: f32, // the nearest place it passed a patch of the body by (1e9: none)
};

fn reef_texel(primTex: texture_2d<f32>, prim: i32, k: i32) -> vec4f {
  let i = u32(prim);
  return textureLoad(primTex, vec2i(i32((i % REEF_PRIMS_PER_ROW) * REEF_PRIM_TEXELS) + k + 1, i32(i / REEF_PRIMS_PER_ROW)), 0);
}

// The distance between the ray o + d t and the segment a-b at their closest, and how far along
// a-b that is.
fn reef_raySegment(o: vec3f, d: vec3f, a: vec3f, b: vec3f) -> vec2f {
  let ab = b - a;
  let w = o - a;
  let A = dot(ab, ab);
  let B = dot(ab, d);
  let C = dot(ab, w);
  let D = dot(d, w);
  let den = max(A - B * B, 1e-12);
  let s = clamp((C - B * D) / den, 0.0, 1.0);
  let t = max(B * s - D, 0.0);
  return vec2f(length(o + d * t - (a + ab * s)), s);
}

// Ray (o + d t, d a unit vector) against a round cone, the hull of the sphere at a (radius ra)
// and the one at b (radius rb) (Quilez): (t, how far along a-b), t < 0 on a miss.
fn reef_roundCone(o: vec3f, d: vec3f, a: vec3f, b: vec3f, ra: f32, rb: f32) -> vec2f {
  let ba = b - a;
  let oa = o - a;
  let ob = o - b;
  let rr = ra - rb;
  let m0 = dot(ba, ba);
  let m1 = dot(ba, oa);
  let m2 = dot(ba, d);
  let m3 = dot(d, oa);
  let m5 = dot(oa, oa);
  let m6 = dot(ob, d);
  let m7 = dot(ob, ob);
  // The cone between the spheres.
  let d2 = m0 - rr * rr;
  let k2 = d2 - m2 * m2;
  let k1 = d2 * m3 - m1 * m2 + m2 * rr * ra;
  let k0 = d2 * m5 - m1 * m1 + m1 * rr * ra * 2.0 - m0 * ra * ra;
  let h = k1 * k1 - k0 * k2;
  if (h < 0.0) { return vec2f(-1.0, 0.0); }
  if (abs(k2) > 1e-14) {
    let t = (-sqrt(h) - k1) / k2;
    let y = m1 - ra * rr + t * m2;
    if (y > 0.0 && y < d2) { return vec2f(t, clamp((m1 + t * m2) / m0, 0.0, 1.0)); }
  }
  // The spheres at its ends.
  let h1 = m3 * m3 - m5 + ra * ra;
  let h2 = m6 * m6 - m7 + rb * rb;
  if (max(h1, h2) < 0.0) { return vec2f(-1.0, 0.0); }
  var r = vec2f(1e20, 0.0);
  if (h1 > 0.0) { r = vec2f(-m3 - sqrt(h1), 0.0); }
  if (h2 > 0.0) {
    let tb = -m6 - sqrt(h2);
    if (tb < r.x) { r = vec2f(tb, 1.0); }
  }
  return r;
}

// The outward normal of that round cone at a point x of its surface: on the cone between the
// spheres it leans towards the thinner end by the cone's slope; past them it is a sphere's.
fn reef_coneNormal(x: vec3f, a: vec3f, b: vec3f, ra: f32, rb: f32) -> vec3f {
  let ba = b - a;
  let l = max(length(ba), 1e-9);
  let u = ba / l;
  let sn = clamp((ra - rb) / l, -0.95, 0.95);
  let q = x - a;
  let y = dot(q, u);
  if (y < ra * sn) { return normalize(q); }
  if (y > l + rb * sn) { return normalize(x - b); }
  let rad = q - u * y;
  return normalize(rad / max(length(rad), 1e-9) * sqrt(1.0 - sn * sn) + u * sn);
}

// One primitive (of the given kind) against the ray; keeps the nearest hit beyond tMin. m: a
// margin (EDGE_MARGIN pixels there). The pixel's other rays could see something else where the
// ray passes within m of a tentacle's outline, outside it (near) or inside it (the hit's rim), or
// passes the body by (nearBody): reef_trace's caller marks it for the edge pass then, but only
// where that is in front of what the ray ends on (in a dense crown most tentacles a ray passes
// by are hidden behind the one it hits).
fn reef_test(primTex: texture_2d<f32>, prim: i32, kind: f32, o: vec3f, d: vec3f, tMin: f32, m: f32, h: ptr<function, ReefHit>) {
  let t0 = reef_texel(primTex, prim, 0);
  let t1 = reef_texel(primTex, prim, 1);
  if (kind < 0.5) {
    // A piece of tentacle: a round cone (its radius at b in its third texel).
    let rb = reef_texel(primTex, prim, 2).w;
    let r = reef_roundCone(o, d, t0.xyz, t1.xyz, t0.w, rb);
    if (r.x > tMin && r.x < (*h).t) {
      let q = reef_raySegment(o, d, t0.xyz, t1.xyz);
      let rim = select(0.0, 1.0, mix(t0.w, rb, q.y) - q.x < m);
      *h = ReefHit(r.x, prim, r.y, 0.0, rim, (*h).near, (*h).nearBody);
    } else {
      let te = reef_roundCone(o, d, t0.xyz, t1.xyz, t0.w + m, rb + m).x;
      if (te > tMin) { (*h).near = min((*h).near, te); }
    }
  } else if (kind > 2.5) {
    // A coral's branch: a capsule.
    let r = kelp_capsule(o, d, t0.xyz, t1.xyz, t0.w);
    if (r.x > tMin && r.x < (*h).t) {
      let rim = select(0.0, 1.0, t0.w - reef_raySegment(o, d, t0.xyz, t1.xyz).x < m);
      *h = ReefHit(r.x, prim, r.y, 0.0, rim, (*h).near, (*h).nearBody);
    } else {
      let te = kelp_capsule(o, d, t0.xyz, t1.xyz, t0.w + m).x;
      if (te > tMin) { (*h).near = min((*h).near, te); }
    }
  } else if (kind < 1.5) {
    let t2 = reef_texel(primTex, prim, 2);
    let t = kelp_spheroid(o, d, t0.xyz, t1.xyz, t2.x, t0.w);
    if (t > tMin && t < (*h).t) {
      // (How close to its outline: from the normal there, as for a sphere of its width.)
      let q = o + d * t - t0.xyz;
      let qa = dot(q, t1.xyz);
      let nn = normalize((q - t1.xyz * qa) / (t0.w * t0.w) + t1.xyz * qa / (t2.x * t2.x));
      let c = dot(nn, d);
      let rim = select(0.0, 1.0, t0.w * (1.0 - sqrt(max(1.0 - c * c, 0.0))) < m);
      *h = ReefHit(t, prim, 0.0, 0.0, rim, (*h).near, (*h).nearBody);
    } else {
      let te = kelp_spheroid(o, d, t0.xyz, t1.xyz, t2.x + m, t0.w + m);
      if (te > tMin) { (*h).near = min((*h).near, te); }
    }
  } else {
    let t2 = reef_texel(primTex, prim, 2);
    let t3 = reef_texel(primTex, prim, 3);
    let r = kelp_patch(o, d, t0.xyz, t1.xyz, t2.xyz, t3.xyz);
    if (r.x > tMin && r.x < (*h).t) { *h = ReefHit(r.x, prim, r.y, r.z, 0.0, (*h).near, (*h).nearBody); }
    else { (*h).nearBody = min((*h).nearBody, max(dot(0.25 * (t0.xyz + t1.xyz + t2.xyz + t3.xyz) - o, d), tMin)); }
  }
}

// The anemone along the stretch (tMin, tMax) of the ray p + dir t: the nearest hit (prim -1:
// none), walking the grid cells it passes through in order (only within the anemone's bounding
// sphere) and stopping at the first that holds a hit. rot: the globe's orientation. foot0,
// footK: a pixel's size at the start of the stretch and its growth per unit along it.
fn reef_trace(cellTex: texture_3d<f32>, refTex: texture_2d<f32>, primTex: texture_2d<f32>, rot: mat3x3f, p: vec3f, dir: vec3f, tMin: f32, tMax: f32, foot0: f32, footK: f32) -> ReefHit {
  var h = ReefHit(tMax, -1, 0.0, 0.0, 0.0, 1e9, 1e9);
  let bc = rot * REEF_BOUND_C;
  let oc = p - bc;
  let b = dot(oc, dir);
  let disc = b * b - (dot(oc, oc) - REEF_BOUND_R * REEF_BOUND_R);
  if (disc <= 0.0) { return h; }
  let sq = sqrt(disc);
  let ta = max(tMin, -b - sq);
  let tb = min(tMax, -b + sq);
  if (ta >= tb) { return h; }
  let cs = 2.0 * GLOBES_R_IN / f32(REEF_GRID);
  let g = (p + dir * ta + vec3f(GLOBES_R_IN)) / cs;
  var c = clamp(vec3i(floor(g)), vec3i(0), vec3i(REEF_GRID - 1));
  let pos = dir > vec3f(0.0);
  let stepDir = vec3i(select(vec3f(-1.0), vec3f(1.0), pos));
  let tDelta = cs / max(abs(dir), vec3f(1e-6));
  let fr = clamp(g - vec3f(c), vec3f(0.0), vec3f(1.0));
  var tNext = vec3f(ta) + select(fr, 1.0 - fr, pos) * tDelta;
  for (var k = 0; k < 3 * REEF_GRID; k++) {
    let cell = textureLoad(cellTex, c, 0).xy;
    let start = i32(cell.x);
    let n = i32(cell.y);
    for (var j = 0; j < n; j++) {
      let slot = start + j;
      let rf = textureLoad(refTex, vec2i(slot % i32(REEF_REF_WIDTH), slot / i32(REEF_REF_WIDTH)), 0);
      let packed = u32(rf.w);
      let rad = f32(packed & 255u) * REEF_RADIUS_STEP;
      let ocp = rf.xyz - p;
      let tc = dot(ocp, dir);
      // (A pixel's rays all lie within ~0.7 pixels of its middle: an outline farther than that
      // from the middle ray cannot cross the pixel.)
      let m = EDGE_MARGIN * (foot0 + footK * max(tc, 0.0));
      let rm = rad + m;
      if (dot(ocp, ocp) - tc * tc > rm * rm || tc + rm < tMin || tc - rm > h.t) { continue; }
      reef_test(primTex, i32(packed >> 10u), f32((packed >> 8u) & 3u), p, dir, tMin, m, &h);
    }
    let tExit = min(tNext.x, min(tNext.y, tNext.z));
    if (h.t <= tExit || tExit >= tb) { break; }
    if (tNext.x <= tNext.y && tNext.x <= tNext.z) { c.x += stepDir.x; tNext.x += tDelta.x; }
    else if (tNext.y <= tNext.z) { c.y += stepDir.y; tNext.y += tDelta.y; }
    else { c.z += stepDir.z; tNext.z += tDelta.z; }
    if (any(c < vec3i(0)) || any(c >= vec3i(REEF_GRID))) { break; }
  }
  return h;
}

// Whether a hit is squarely on the anemone's body (a patch facing the ray, not grazing it).
fn reef_squarely(primTex: texture_2d<f32>, h: ReefHit, dir: vec3f) -> bool {
  let t1 = reef_texel(primTex, h.prim, 1);
  if (t1.w < 1.5 || t1.w > 2.5) { return false; }
  let t0 = reef_texel(primTex, h.prim, 0);
  let t2 = reef_texel(primTex, h.prim, 2);
  let n = normalize(cross(t1.xyz - t0.xyz, t2.xyz - t0.xyz) + vec3f(1e-9));
  return abs(dot(n, dir)) > 0.35;
}

// Thin-film interference: what a film of thickness d (nm) and index nf sends back of each colour
// (red, green, blue) at the angle whose cosine is c (0..1 per channel).
fn reef_film(c: f32, d: f32, nf: f32) -> vec3f {
  let ct = sqrt(max(1.0 - (1.0 - c * c) / (nf * nf), 0.0));
  let opd = 2.0 * nf * d * ct;
  return 0.5 + 0.5 * cos(6.2831853 * opd / vec3f(650.0, 540.0, 455.0));
}

` + reefShadeWGSL();
}
