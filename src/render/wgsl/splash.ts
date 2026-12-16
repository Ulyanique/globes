// WGSL for every globe's splash: clear bubbles, spray, and drops/trails on the glass.

import { DROP_MAP_N, DROP_ROW, SPLASH_GRID, SPLASH_K } from '../../sim/Splash';

export function splashWGSL(): string {
  return /* wgsl */ `// ---- the splash (src/sim/Splash.ts): clear bubbles, spray, drops on the glass ----------------

const GLOBES_SPLASH_G: i32 = ${SPLASH_GRID};
const GLOBES_SPLASH_K: i32 = ${SPLASH_K};
const GLOBES_DROP_N: i32 = ${DROP_MAP_N};
const GLOBES_DROP_ROW: i32 = ${DROP_ROW};

// The octahedral map of the glass's directions (in the globe's frame: splash.wgsl sp_oct).
fn globes_oct(n: vec3f) -> vec2f {
  let p = n.xy / (abs(n.x) + abs(n.y) + abs(n.z));
  if (n.z >= 0.0) { return p; }
  return (1.0 - abs(p.yx)) * select(vec2f(-1.0), vec2f(1.0), p >= vec2f(0.0));
}

// What a bubble mirrors, looking along w in the water: the bright window of the sky overhead
// (brighter where the sun's shafts reach the bubble: E, the light there), the water's glow round
// about, the dark of the depths below; and the sun, where its shafts fall.
fn globes_waterAround(w: vec3f, E: vec3f) -> vec3f {
  var c = mix(GLOBES_WATER_DEEP * 0.5, GLOBES_WATER_GLOW * 3.0, smoothstep(-0.7, 0.35, w.y));
  c += smoothstep(0.45, 0.8, w.y) * (vec3f(0.22, 0.32, 0.42) + 0.15 * E);
  return c + E * (2.0 * pow(max(dot(w, GLOBES_SUN_DIR_WATER), 0.0), 48.0));
}

// What a drop of spray (or a bubble's dome) mirrors or shows, looking along w from x in the air:
// the room beyond the glass, or, below, the water.
fn globes_airAround(bgTex: texture_2d<f32>, bgSamp: sampler, x: vec3f, w: vec3f) -> vec3f {
  let room = globes_bg(bgTex, bgSamp, x, w);
  let water = GLOBES_WATER_DEEP * 2.0 + 0.04 * globes_bg(bgTex, bgSamp, x, reflect(w, vec3f(0.0, 1.0, 0.0)));
  return mix(water, room, smoothstep(-0.3, 0.05, w.y));
}

// A bubble the ray meets in the water (at x, its normal n there, outwards): it mirrors the water
// round it, wholly towards its rim (past the critical angle the light is turned back: the bright
// ring), and lets the rest through.
fn globes_bubbleShade(x: vec3f, n: vec3f, dir: vec3f, E: vec3f) -> vec4f {
  let F = globes_fresnel(clamp(-dot(dir, n), 0.0, 1.0), GLOBES_IOR_WATER, 1.0);
  return vec4f(F * globes_waterAround(reflect(dir, n), E), (1.0 - F) * (1.0 - F));
}

// A drop of spray the ray meets in the air (at x, its normal n there; its middle c, radius r): it
// mirrors the air round it, the more towards its rim, and shows through it, as a ball lens does,
// the world round it upside down.
fn globes_sprayShade(bgTex: texture_2d<f32>, bgSamp: sampler, x: vec3f, n: vec3f, dir: vec3f, c: vec3f, r: f32) -> vec4f {
  let F = globes_fresnel(clamp(-dot(dir, n), 0.0, 1.0), 1.0, GLOBES_IOR_WATER);
  let d1 = refract(dir, n, 1.0 / GLOBES_IOR_WATER);
  let x2 = x + d1 * (2.0 * r * max(-dot(d1, n), 0.0));
  let n2 = normalize(x2 - c);
  var d2 = refract(d1, -n2, GLOBES_IOR_WATER);
  if (dot(d2, d2) < 0.5) { d2 = reflect(d1, -n2); }
  let thru = (1.0 - F) * (1.0 - F) * exp(-GLOBES_WATER_EXT * (2.0 * r)) * globes_airAround(bgTex, bgSamp, x2, d2);
  let glint = GLOBES_SUN_IRR * (F * 4.0 * pow(max(dot(reflect(dir, n), GLOBES_SUN_DIR), 0.0), 60.0));
  return vec4f(F * globes_airAround(bgTex, bgSamp, x, reflect(dir, n)) + thru + glint, 0.0);
}

// A bubble too small to make out, as it shows on the whole: a silvery speck (its rim turns back
// the bright water overhead and round about), letting half through.
fn globes_bubbleWhole(E: vec3f) -> vec4f {
  let around = 0.5 * (globes_waterAround(vec3f(0.0, 0.8, 0.6), E) + globes_waterAround(vec3f(0.0, 0.0, 1.0), E));
  return vec4f(0.45 * around + 0.02 * E, 0.5);
}

// A drop of spray too small to make out, as it shows on the whole: the air round it, and the sun
// it catches (a glint).
fn globes_sprayWhole(bgTex: texture_2d<f32>, bgSamp: sampler, x: vec3f) -> vec4f {
  let env = 0.5 * (globes_bg(bgTex, bgSamp, x, vec3f(0.0, 1.0, 0.0)) + globes_bg(bgTex, bgSamp, x, vec3f(0.0, -0.3, 0.95)));
  return vec4f(0.6 * env + 0.05 * GLOBES_SUN_IRR, 0.0);
}

// A bubble's dome over the water, met from the air: a film of water, mirroring the air round it
// (from both its faces).
fn globes_domeShade(bgTex: texture_2d<f32>, bgSamp: sampler, x: vec3f, n: vec3f, dir: vec3f) -> vec4f {
  let F1 = globes_fresnel(clamp(-dot(dir, n), 0.0, 1.0), 1.0, GLOBES_IOR_WATER);
  let F = 2.0 * F1 / (1.0 + F1);
  return vec4f(F * globes_airAround(bgTex, bgSamp, x, reflect(dir, n)), 1.0 - F);
}

// The splash's spheres along the stretch [a, b) of a ray (p + dir t): in the water, the bubbles;
// in the air, the spray and the bubbles' domes over the water. (Only within the box round them; a
// walk through the cells of their grid.) Each is met where the ray first meets it (in the cell
// that falls in, so a sphere listed in several is met once), its edge smoothed over the ray's
// pixel (one smaller than a pixel, a faint speck). Returns the light they add (rgb, dimmed by the
// water between p and each) and how much of what lies beyond still shows (a).
fn globes_splashAlong(splashTex: texture_3d<f32>, p: vec3f, dir: vec3f, a: f32, b: f32, inWater: bool, path0: f32, lit: vec4f, lightTex: texture_3d<f32>, lightSamp: sampler, bgTex: texture_2d<f32>, bgSamp: sampler) -> vec4f {
  let row = GLOBES_SPLASH_G * (GLOBES_SPLASH_K + 1);
  var lo = textureLoad(splashTex, vec3i(row, 0, 0), 0).xyz;
  var hi = textureLoad(splashTex, vec3i(row + 1, 0, 0), 0).xyz;
  if (!inWater) {
    lo = min(lo, textureLoad(splashTex, vec3i(row + 2, 0, 0), 0).xyz);
    hi = max(hi, textureLoad(splashTex, vec3i(row + 3, 0, 0), 0).xyz);
  }
  var out = vec4f(0.0, 0.0, 0.0, 1.0);
  // (None of them: the box turned inside out.)
  if (any(lo > hi)) { return out; }
  let dd = select(dir, vec3f(1e-6), abs(dir) < vec3f(1e-6));
  let t0 = (lo - p) / dd;
  let t1 = (hi - p) / dd;
  let ta = max(max(max(min(t0.x, t1.x), min(t0.y, t1.y)), min(t0.z, t1.z)), a);
  let tb = min(min(min(max(t0.x, t1.x), max(t0.y, t1.y)), max(t0.z, t1.z)), b);
  if (tb <= ta) { return out; }
  let cs = 2.0 * GLOBES_R_IN / f32(GLOBES_SPLASH_G);
  let g = (p + dir * ta + vec3f(GLOBES_R_IN)) / cs;
  var v = vec3i(floor(g));
  let pos = dir > vec3f(0.0);
  let stepDir = vec3i(select(vec3f(-1.0), vec3f(1.0), pos));
  let tDelta = cs / max(abs(dir), vec3f(1e-6));
  let fr = g - floor(g);
  var tNext = vec3f(ta) + select(fr, 1.0 - fr, pos) * tDelta;
  for (var k = 0; k < 96; k++) {
    if (all(v >= vec3i(0)) && all(v < vec3i(GLOBES_SPLASH_G))) {
      let base = v.x * (GLOBES_SPLASH_K + 1);
      let n = i32(textureLoad(splashTex, vec3i(base + GLOBES_SPLASH_K, v.y, v.z), 0).r + 0.5);
      for (var j = 0; j < n; j++) {
        let s = textureLoad(splashTex, vec3i(base + j, v.y, v.z), 0);
        let spray = s.w < 0.0;
        if (spray && inWater) { continue; }
        let r = abs(s.w);
        let oc = s.xyz - p;
        let tc = dot(oc, dir);
        let d = sqrt(max(dot(oc, oc) - tc * tc, 0.0));
        let pix = max(lit.z * (path0 + tc), 1e-5);
        if (d > r + pix) { continue; }
        // (Where the ray meets it; or, just missing it, passes closest.)
        let tm = select(tc, tc - sqrt(max(r * r - d * d, 0.0)), d < r);
        if (tm < a || tm >= b) { continue; }
        let x = p + dir * tm;
        if (any(vec3i(floor((x + vec3f(GLOBES_R_IN)) / cs)) != v)) { continue; }
        let cover = smoothstep(r + 0.5 * pix, r - 0.5 * pix, d) * min(1.0, 3.14159 * r * r / (pix * pix));
        let nrm = normalize(x - s.xyz);
        // (Smaller than the pixel, it shows as it does on the whole: a speck.)
        let whole = clamp(pix / (2.0 * r) - 0.25, 0.0, 1.0);
        var sh: vec4f;
        if (inWater) {
          let E = globes_sunIn(lightTex, lightSamp, s.xyz, lit);
          sh = mix(globes_bubbleShade(x, nrm, dir, E), globes_bubbleWhole(E), whole);
          sh = vec4f(sh.rgb * exp(-GLOBES_WATER_EXT * tm), sh.a);
        } else if (spray) {
          sh = mix(globes_sprayShade(bgTex, bgSamp, x, nrm, dir, s.xyz, r), globes_sprayWhole(bgTex, bgSamp, s.xyz), whole);
        } else {
          sh = globes_domeShade(bgTex, bgSamp, x, nrm, dir);
        }
        out = vec4f(out.rgb + out.a * cover * sh.rgb, out.a * (1.0 - cover * (1.0 - sh.a)));
      }
    }
    if (min(tNext.x, min(tNext.y, tNext.z)) >= tb) { break; }
    if (tNext.x <= tNext.y && tNext.x <= tNext.z) { v.x += stepDir.x; tNext.x += tDelta.x; }
    else if (tNext.y <= tNext.z) { v.y += stepDir.y; tNext.y += tDelta.y; }
    else { v.z += stepDir.z; tNext.z += tDelta.z; }
  }
  return out;
}

// A drop on the glass (Splash.ts), in the globe's frame: a streak from its tail to its head
// (round, its tail is its head), its width (half, at its head; 0: none), its contact angle's
// cosine, a seed for its edge's wavering; running, the width of the trail it draws behind it
// (against its own; its tail where the trail starts; -1: it is a trail line, laid down); and how
// far the point it was found for is inside its edge (negative outside).
struct GlobesDrop {
  c: vec3f,
  t: vec3f,
  w: f32,
  cosT: f32,
  seed: f32,
  line: f32,
  edge: f32,
};

// A drop's water over the glass at x (the globe's frame): its depth there (0 off it), the slope
// of its surface along the glass, and how far x is inside its edge. Across the streak the water
// stands as a cap at the drop's contact angle; its edge wavers (pinned on the glass here and
// there) - into lobes, for a larger drop; a small one stays nearly round.
struct GlobesDropH {
  h: f32,
  slope: vec3f,
  inside: f32,
};

// The water at xs of a streak from p0 to p1, we wide (half) there, standing as a cap at the
// contact angle (its cosine cosT) across it.
fn globes_capH(xs: vec3f, p0: vec3f, p1: vec3f, we: f32, cosT: f32) -> GlobesDropH {
  let seg = p1 - p0;
  let k = clamp(dot(xs - p0, seg) / max(dot(seg, seg), 1e-12), 0.0, 1.0);
  let off = xs - (p0 + seg * k);
  let dist = length(off);
  var out = GlobesDropH(0.0, vec3f(0.0), we - dist);
  if (dist >= we) { return out; }
  let rho = dist / we;
  let rc = 1.0 / sqrt(max(1.0 - cosT * cosT, 1e-4));
  let root = sqrt(max(rc * rc - rho * rho, 1e-6));
  out.h = we * (root - rc * cosT);
  out.slope = off * (-rho / (max(dist, 1e-9) * root));
  return out;
}

// A trail's width wavers along it as the glass held its water, here and there: where on the glass
// (the same as it is drawn and once it is laid down). Its edge stands lower than a drop's (the
// cosine of its contact angle).
fn globes_trailW(xs: vec3f) -> f32 {
  return 1.0 + 0.3 * (2.0 * globes_noise3(xs * 140.0) - 1.0) + 0.12 * (2.0 * globes_noise3(xs * 420.0 + 7.0) - 1.0);
}
const GLOBES_TRAIL_COS: f32 = 0.788;

fn globes_dropH(d: GlobesDrop, x: vec3f) -> GlobesDropH {
  let xs = normalize(x) * length(d.c);
  if (d.line < 0.0) { return globes_capH(xs, d.t, d.c, d.w * globes_trailW(xs), GLOBES_TRAIL_COS); }
  let big = smoothstep(0.0015, 0.01, d.w);
  let f = 1.0 / max(d.w, 0.003);
  let n1 = 2.0 * globes_noise3((xs - d.c) * (0.9 * f) + d.seed * 61.0) - 1.0;
  let n2 = 2.0 * globes_noise3((xs - d.c) * (2.6 * f) + d.seed * 37.0 + 11.0) - 1.0;
  let we = d.w * (1.0 + mix(0.05, 0.28, big) * n1 + mix(0.03, 0.09, big) * n2);
  if (d.line <= 0.0) { return globes_capH(xs, d.t, d.c, we, d.cosT); }
  // (Running: round, and the line of its water it draws behind it, back to where it last laid
  // one down.)
  let blob = globes_capH(xs, d.c, d.c, we, d.cosT);
  var out = globes_capH(xs, d.t, d.c, d.w * d.line * globes_trailW(xs), GLOBES_TRAIL_COS);
  let inside = max(out.inside, blob.inside);
  if (blob.h >= out.h) { out = blob; }
  out.inside = inside;
  return out;
}

// The drop on the glass at p (on its inner face, the sim frame), if any: the one whose water
// stands deepest there; and how far p is from the nearest drop's edge.
fn globes_dropAt(dropTex: texture_2d<f32>, rot: mat3x3f, p: vec3f) -> GlobesDrop {
  let pb = transpose(rot) * p;
  let uv = globes_oct(normalize(pb)) * 0.5 + 0.5;
  let tx = clamp(vec2i(floor(uv * f32(GLOBES_DROP_N))), vec2i(0), vec2i(GLOBES_DROP_N - 1));
  let ids = textureLoad(dropTex, tx, 0);
  var out = GlobesDrop(vec3f(0.0), vec3f(0.0), 0.0, 1.0, 0.0, 0.0, 1e9);
  var edge = 1e9;
  var deepest = 0.0;
  for (var k = 0; k < 4; k++) {
    let id = i32(ids[k] + 0.5) - 1;
    if (id < 0) { break; }
    let at = vec2i(id % GLOBES_DROP_ROW, GLOBES_DROP_N + 2 * (id / GLOBES_DROP_ROW));
    let r0 = textureLoad(dropTex, at, 0);
    let w = fract(r0.w);
    if (w <= 0.0) { continue; }
    let r1 = textureLoad(dropTex, at + vec2i(0, 1), 0);
    let d = GlobesDrop(r0.xyz, r1.xyz, w, cos(radians(floor(r0.w))), fract(r1.w), floor(r1.w) / 100.0, 0.0);
    let H = globes_dropH(d, pb);
    if (abs(H.inside) < abs(edge)) { edge = H.inside; }
    if (H.h > deepest) {
      deepest = H.h;
      out = d;
    }
  }
  out.edge = edge;
  return out;
}

// Out of a drop on the glass: the ray in its water at q (heading away from the glass, d), up to
// its surface (where the water over the glass stands as high as the ray has risen) and out. Where
// it leaves, which way, and how much the surface turns back (F); towards its edge the surface
// turns it back wholly (F = 1, dir the way it turns).
struct GlobesLens {
  p: vec3f,
  dir: vec3f,
  F: f32,
};

fn globes_dropOut(drop: GlobesDrop, rot: mat3x3f, q: vec3f, d: vec3f) -> GlobesLens {
  let nIn = -normalize(q);
  let rise = max(dot(d, nIn), 0.05);
  let qb = transpose(rot) * q;
  let db = transpose(rot) * d;
  var H = globes_dropH(drop, qb);
  var tt = H.h / rise;
  for (var k = 0; k < 2; k++) {
    H = globes_dropH(drop, qb + db * tt);
    tt = H.h / rise;
  }
  let x = q + d * tt;
  let n = normalize(nIn - rot * H.slope);
  let o = refract(d, -n, GLOBES_IOR_WATER);
  if (dot(o, o) < 0.5) { return GlobesLens(x, reflect(d, -n), 1.0); }
  return GlobesLens(x + o * 1e-4, o, globes_fresnel(clamp(dot(d, n), 0.0, 1.0), GLOBES_IOR_WATER, 1.0));
}`;
}
