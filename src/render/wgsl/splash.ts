import { SPLASH_DROPS_WGSL } from './splashDrops';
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
${SPLASH_DROPS_WGSL}`;
}
