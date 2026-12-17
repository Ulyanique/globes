// Koi and clownfish appearance, sphere tracing, and near-hit checks for the globe shader.

export { fishLookWGSL } from './fishLook';

/** Koi sphere trace against the baked distance field and surface shading. */
export function fishTraceWGSL(): string {
  return /* wgsl */ `// The koi along a stretch of ray [t0, t1] (its own sphere trace, kept out of the main march):
// where it first meets the body, and up to three translucent fin crossings before that.
struct KoiHits {
  body: f32,
  n: i32,
  f0: f32,
  f1: f32,
  f2: f32,
  graze: f32, // closest pass without a hit, in hit tolerances (small: near an edge)
};

// Stepping through the koi's baked field (koi_bake.wgsl), shared by both passes so they agree
// exactly on which rays come near the fish: within KOI_BAND voxels, only the exact shape will
// do. (The field is exact at voxel centres and out by at most 0.87 voxels between them; the
// shape's distance may overstate by up to 20% where the body bends, hence the step.)
const KOI_BAND: f32 = 2.5;
fn globes_koiStep(g: f32, vox: f32) -> f32 {
  return max(0.8 * g - 0.8 * vox, vox);
}

// eps0, epsK: the hit tolerance grows with distance (a fraction of a pixel).
// Away from the fish it steps through the field (one texture read a step); near it, it
// evaluates the exact shape, starting its search along the spine where the field says.
fn globes_koiTrace(pose: texture_2d<f32>, field: texture_3d<f32>, fieldSamp: sampler, p: vec3f, dir: vec3f, t0: f32, t1: f32, eps0: f32, epsK: f32) -> KoiHits {
  var h = KoiHits(1e9, 0, 1e9, 1e9, 1e9, 1e9);
  let b = koi_box(pose);
  let vox = b.c.w;
  var t = t0;
  var lastFin = -1.0;
  var exact = 0;
  var prev = 1e9;
  var prevRatio = 1e9;
  for (var i = 0; i < 192; i++) {
    if (t > t1 || exact >= 64) { break; }
    let g = textureSampleLevel(field, fieldSamp, koi_boxUVW(b, p + dir * t), 0.0);
    if (g.x > KOI_BAND * vox) {
      t += globes_koiStep(g.x, vox);
      prev = 1e9;
      continue;
    }
    koiHint = i32(g.z);
    let f = koi_map(pose, p + dir * t);
    exact++;
    let eps = max(3e-4, eps0 + epsK * t);
    if (f.x < eps) {
      if (f.y > 1.5 && f.y < 2.5) {
        if (h.n == 0) { h.f0 = t; } else if (h.n == 1) { h.f1 = t; } else if (h.n == 2) { h.f2 = t; }
        h.n = min(h.n + 1, 3);
        lastFin = t;
        t += 0.004;
        prev = 1e9;
        continue;
      }
      h.body = t;
      break;
    }
    // A near miss: the distance came down and went up again (not the final approach to a hit).
    if (f.x > prev && t > lastFin + 0.01) { h.graze = min(h.graze, prevRatio); }
    prev = f.x;
    prevRatio = f.x / eps;
    t += max(0.9 * f.x, 2.5e-4);
  }
  return h;
}

fn globes_koiFinAt(h: KoiHits, k: i32) -> f32 {
  return select(select(h.f2, h.f1, k == 1), h.f0, k == 0);
}

// Light leaving the koi at x (normal n, seen along rd). lit.x: water level.
// Returns (radiance, opacity): skin and eyes are opaque, fins translucent.
fn globes_koiShade(pose: texture_2d<f32>, x: vec3f, n: vec3f, rd: vec3f, mat: f32, inWater: bool, lit: vec4f, lightTex: texture_3d<f32>, lightSamp: sampler, foot: f32) -> vec4f {
  let L = select(GLOBES_SUN_DIR, GLOBES_SUN_DIR_WATER, inWater);
  var E = GLOBES_SUN_IRR * 0.86;
  // In the water: what actually reaches this side of the fish (sampled just off the skin).
  if (inWater) { E = globes_sunIn(lightTex, lightSamp, x + n * 0.022, lit); }
  let amb = select(vec3f(0.42, 0.42, 0.46), mix(vec3f(0.05, 0.055, 0.045), vec3f(0.17, 0.28, 0.34), 0.5 + 0.5 * n.y), inWater);
  let v = -rd;
  let ndl = dot(n, L);
  if (mat > 1.5 && mat < 2.5) {
    let fin = globes_koiFin(pose, x);
    let light = E * (0.55 * abs(ndl) + 0.2) + amb;
    return vec4f(fin.rgb * light / 3.14159265, fin.a);
  }
  if (mat < 0.5) {
    return vec4f(globes_koiSkin(pose, x, n, rd, inWater, E, L, amb, foot), 1.0);
  }
  let root = koi_tex(pose, KOI_ROOT);
  let upl = koi_tex(pose, KOI_UP);
  let lb = upl.w;
  let c = koi_coord(pose, x - root.xyz, upl.xyz, root.w / f32(KOI_N - 1));
  var albedo = vec3f(0.9, 0.86, 0.8);
  var gloss = 0.05;
  if (mat > 0.5 && mat < 1.5) {
    // Eye: black pupil in a golden iris, looking out sideways.
    let sec = koi_section(0.115) * lb;
    let side = select(-1.0, 1.0, c.v > 0.0);
    let e = normalize(vec3f(c.u - 0.11 * lb, c.v - side * (sec.x * 0.92 - 0.3 * 0.022 * lb), c.w - 0.036 * lb));
    let k = e.y * side;
    albedo = select(select(vec3f(0.16, 0.14, 0.11), vec3f(0.58, 0.42, 0.12), k > 0.35), vec3f(0.01, 0.01, 0.014), k > 0.62);
    gloss = 0.9;
  }
  let diff = max((ndl + 0.35) / 1.35, 0.0);
  let hv = normalize(L + v);
  let spec = pow(max(dot(n, hv), 0.0), mix(30.0, 400.0, gloss)) * mix(0.05, 1.2, gloss);
  let rim = pow(1.0 - max(dot(n, v), 0.0), 3.0) * 0.18;
  return vec4f(albedo * (E * diff + amb * (1.0 + rim)) / 3.14159265 + E * spec, 1.0);
}
`;
}

/** Main-pass proximity tests for koi/clownfish and clownfish sphere trace. */
export function fishNearWGSL(): string {
  return /* wgsl */ `// Main pass: whether the stretch [0, t1] of a ray comes near enough the koi that the koi pass
// must draw the pixel: the same steps through the field as the koi pass, until one lands
// within KOI_BAND voxels of the fish (where the koi pass would start evaluating it exactly).
fn globes_koiNear(pose: texture_2d<f32>, field: texture_3d<f32>, fieldSamp: sampler, p: vec3f, dir: vec3f, t1: f32) -> bool {
  let b = koi_box(pose);
  let kc = koi_boxClip(b, p, dir);
  var t = max(kc.x, 0.0);
  let tEnd = min(kc.y, t1);
  let vox = b.c.w;
  for (var i = 0; i < 192; i++) {
    if (t > tEnd) { return false; }
    let g = textureSampleLevel(field, fieldSamp, koi_boxUVW(b, p + dir * t), 0.0).x;
    if (g <= KOI_BAND * vox) { return true; }
    t += globes_koiStep(g, vox);
  }
  return true;
}

// The clownfish (the reef globe; poseTex and fieldTex hold theirs, a row and a slice each): as for
// the koi, steps through each one's baked field, and the exact shape within CLOWN_BAND voxels.
const CLOWN_BAND: f32 = 2.5;

// Whether the stretch [0, t1] of a ray comes near either fish (the first pass: the second must
// draw the pixel).
fn globes_clownNear(pose: texture_2d<f32>, field: texture_3d<f32>, fieldSamp: sampler, p: vec3f, dir: vec3f, t1: f32) -> bool {
  for (var row = 0; row < CLOWN_FISH; row++) {
    let b = clown_box(pose, row);
    let kc = koi_boxClip(b, p, dir);
    var t = max(kc.x, 0.0);
    let tEnd = min(kc.y, t1);
    let vox = b.c.w;
    for (var i = 0; i < 160; i++) {
      if (t > tEnd) { break; }
      let g = textureSampleLevel(field, fieldSamp, clown_fieldUVW(b, p + dir * t, row), 0.0).x;
      if (g <= CLOWN_BAND * vox) { return true; }
      t += globes_koiStep(g, vox);
    }
  }
  return false;
}

// Where the stretch [t0, t1] of a ray first meets fish row (1e9: it does not). eps0, epsK: the hit
// tolerance, growing with distance.
fn globes_clownTrace(pose: texture_2d<f32>, field: texture_3d<f32>, fieldSamp: sampler, row: i32, p: vec3f, dir: vec3f, t0: f32, t1: f32, eps0: f32, epsK: f32) -> f32 {
  let b = clown_box(pose, row);
  let kc = koi_boxClip(b, p, dir);
  var t = max(kc.x, t0);
  let tEnd = min(kc.y, t1);
  let vox = b.c.w;
  var exact = 0;
  for (var i = 0; i < 192; i++) {
    if (t > tEnd || exact >= 64) { break; }
    let g = textureSampleLevel(field, fieldSamp, clown_fieldUVW(b, p + dir * t, row), 0.0);
    if (g.x > CLOWN_BAND * vox) {
      t += globes_koiStep(g.x, vox);
      continue;
    }
    clownHint = i32(g.z);
    let f = clown_map(pose, row, p + dir * t);
    exact++;
    if (f.x < max(3e-4, eps0 + epsK * t)) { return t; }
    t += max(0.9 * f.x, 2.5e-4);
  }
  return 1e9;
}
`;
}
