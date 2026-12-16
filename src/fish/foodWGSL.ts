// WGSL shaders for tracing and shading fish food flakes stored in the pose texture.

/** Most flakes at once (a right-click past this is ignored). */
export const FOOD_MAX = 7;
/** Where the flakes are in the pose texture's first row: a header (x: count), then two texels a
 *  flake. */
export const FOOD_TEXEL = 48;
export const FOOD_TEXELS = 1 + 2 * FOOD_MAX;

/** The flakes for the renderer: food_trace (the nearest flake a ray meets) and food_shade. */
export function foodWGSL(): string {
  return /* wgsl */ `
const FOOD_TEXEL: i32 = ${FOOD_TEXEL};
const FOOD_MAX: i32 = ${FOOD_MAX};

struct FoodHit {
  t: f32,
  k: i32,
  near: bool, // passing within a couple of pixels of one (its outline: an edge)
}

fn food_tex(pose: texture_2d<f32>, i: i32) -> vec4f {
  return textureLoad(pose, vec2i(i, 0), 0);
}

// A flake's ragged outline: its radius (fraction of the full one) at angle a round it.
fn food_outline(a: f32, seed: f32) -> f32 {
  return 0.8 + 0.1 * sin(3.0 * a + seed * 6.1) + 0.06 * sin(5.0 * a + seed * 13.7) + 0.04 * sin(9.0 * a + seed * 29.3) + 0.025 * sin(14.0 * a + seed * 41.9);
}

// Two directions across a flake with face normal n.
fn food_across(n: vec3f) -> mat2x3f {
  let t = normalize(cross(n, select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), abs(n.x) > 0.8)));
  return mat2x3f(t, cross(n, t));
}

// The nearest flake along p + dir t, t in (0, tMax). foot: a pixel's size per unit distance;
// path0: the distance to p.
fn food_trace(pose: texture_2d<f32>, p: vec3f, dir: vec3f, tMax: f32, foot: f32, path0: f32) -> FoodHit {
  var hit = FoodHit(1e9, -1, false);
  let n = min(i32(food_tex(pose, FOOD_TEXEL).x + 0.5), FOOD_MAX);
  for (var k = 0; k < n; k++) {
    let A = food_tex(pose, FOOD_TEXEL + 1 + 2 * k);
    let B = food_tex(pose, FOOD_TEXEL + 2 + 2 * k);
    let r = A.w;
    let oc = A.xyz - p;
    let tc = dot(oc, dir);
    if (tc < -r || tc - r > min(tMax, hit.t)) { continue; }
    let miss2 = max(dot(oc, oc) - tc * tc, 0.0);
    let px = foot * (path0 + max(tc, 0.0));
    if (miss2 > (r + 2.0 * px) * (r + 2.0 * px)) { continue; }
    hit.near = true;
    let bl = length(B.xyz);
    let nrm = B.xyz / bl;
    let dn = dot(dir, nrm);
    if (abs(dn) < 1e-5) { continue; }
    let t = dot(oc, nrm) / dn;
    if (t <= 0.0 || t >= min(tMax, hit.t)) { continue; }
    let q = p + dir * t - A.xyz;
    let ax = food_across(nrm);
    let uv = vec2f(dot(q, ax[0]), dot(q, ax[1]));
    let a = atan2(uv.y, uv.x) - (bl - 1.0) * 6.2831853;
    if (length(uv) < r * food_outline(a, B.w)) {
      hit.t = t;
      hit.k = k;
    }
  }
  return hit;
}

// A flake's colour: the usual flake-food mix (red, orange, yellow, green, brown, tan), each a
// little different.
fn food_colour(seed: f32) -> vec3f {
  let i = i32(floor(seed * 6.0)) % 6;
  var c = vec3f(0.6, 0.12, 0.06);
  if (i == 1) { c = vec3f(0.8, 0.36, 0.07); }
  if (i == 2) { c = vec3f(0.82, 0.64, 0.16); }
  if (i == 3) { c = vec3f(0.3, 0.46, 0.12); }
  if (i == 4) { c = vec3f(0.42, 0.23, 0.09); }
  if (i == 5) { c = vec3f(0.72, 0.55, 0.34); }
  let j = fract(seed * 37.17);
  let h = fract(seed * 91.3);
  return c * (0.82 + 0.3 * j) * mix(vec3f(1.0), vec3f(1.08, 0.96, 0.9), h);
}

// The flake k's light at x (on it), seen along dir.
fn food_shade(pose: texture_2d<f32>, k: i32, x: vec3f, dir: vec3f, inWater: bool, lit: vec4f, lightTex: texture_3d<f32>, lightSamp: sampler) -> vec3f {
  let A = food_tex(pose, FOOD_TEXEL + 1 + 2 * k);
  let B = food_tex(pose, FOOD_TEXEL + 2 + 2 * k);
  var n = B.xyz / length(B.xyz);
  if (dot(n, dir) > 0.0) { n = -n; }
  // Mottled: the crumbs it is pressed from, darker and lighter, a few pale specks.
  let q = (x - A.xyz) / max(A.w, 1e-4);
  let mott = globes_noise3(q * 3.1 + vec3f(B.w * 17.0));
  let fine = globes_noise3(q * 9.0 + vec3f(B.w * 5.0));
  var albedo = food_colour(B.w) * (0.75 + 0.35 * mott) * (0.9 + 0.2 * fine);
  albedo = mix(albedo, vec3f(0.85, 0.8, 0.62), 0.5 * smoothstep(0.78, 0.9, fine));
  // Thinner, paler and more translucent towards its edge.
  let rim = smoothstep(0.55, 1.0, length(q));
  albedo *= 1.0 + 0.15 * rim;
  let trans = albedo * (0.45 + 0.35 * rim);
  let L = select(GLOBES_SUN_DIR, GLOBES_SUN_DIR_WATER, inWater);
  var E = GLOBES_SUN_IRR * 0.86;
  if (inWater) { E = globes_sunIn(lightTex, lightSamp, x + L * 0.02, lit); }
  let amb = select(vec3f(0.42, 0.42, 0.46), mix(vec3f(0.035, 0.05, 0.045), vec3f(0.15, 0.25, 0.28), 0.5 + 0.5 * n.y), inWater);
  let ndl = dot(n, L);
  var c = (albedo * (E * max(ndl, 0.0) + amb) + trans * E * max(-ndl, 0.0)) / 3.14159265;
  // A faint waxy sheen.
  let hv = normalize(L - dir);
  c += E * 0.04 * pow(max(dot(n, hv), 0.0), 24.0) * max(ndl, 0.0);
  return c;
}
`;
}
