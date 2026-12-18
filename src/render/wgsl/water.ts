// Underwater sunlight attenuation, light-shaft marching, and suspended motes for the globe shader.

export function waterLightWGSL(): string {
  return /* wgsl */ `// Sunlight in the water at x (rgb irradiance): the photon-traced light volume (focused by the
// wavy surface, shadowed by the koi and the sand) times the sun's colour after the water has
// absorbed it on the way down (path length from the depth below the resting level).
fn globes_sunIn(lightTex: texture_3d<f32>, lightSamp: sampler, x: vec3f, lit: vec4f) -> vec3f {
  let f = textureSampleLevel(lightTex, lightSamp, x / (2.0 * GLOBES_R_IN) + vec3f(0.5), 0.0).r;
  let path = max(lit.x - x.y, 0.0) / max(abs(GLOBES_SUN_DIR_WATER.y), 0.3);
  return GLOBES_SUN_IRR * f * exp(-GLOBES_WATER_EXT * path);
}

// Henyey-Greenstein phase function.
fn globes_hg(c: f32, g: f32) -> f32 {
  let d = 1.0 + g * g - 2.0 * g * c;
  return (1.0 - g * g) / (12.566371 * d * sqrt(d));
}

// Motes: fine particles suspended in the water, binned into a coarse grid (see
// motes_grid.wgsl). For one grid cell, the motes whose nearest approach to the ray falls in
// that cell (and before tMax): tiny specks lit by the light volume, so they sparkle where the
// sun's shafts pass, drawn with the ray's pixel footprint so they stay crisp at any zoom.
// Returns their light, already dimmed by the water between p and each mote.
const GLOBES_MOTE_K: i32 = 4;
fn globes_motes(moteTex: texture_3d<f32>, cell: vec3i, p: vec3f, dir: vec3f, tMin: f32, tMax: f32, path0: f32, lit: vec4f, lightTex: texture_3d<f32>, lightSamp: sampler, time: f32) -> vec3f {
  let G = i32(lit.w);
  if (any(cell < vec3i(0)) || any(cell >= vec3i(G))) { return vec3f(0.0); }
  let cs = 2.0 * GLOBES_R_IN / f32(G);
  let n = i32(textureLoad(moteTex, vec3i(cell.x * (GLOBES_MOTE_K + 1) + GLOBES_MOTE_K, cell.y, cell.z), 0).r + 0.5);
  let ph = 0.6 * globes_hg(dot(GLOBES_SUN_DIR_WATER, dir), 0.55) + 0.4 * 0.0796;
  var out = vec3f(0.0);
  for (var k = 0; k < n; k++) {
    let m = textureLoad(moteTex, vec3i(cell.x * (GLOBES_MOTE_K + 1) + k, cell.y, cell.z), 0);
    let tc = dot(m.xyz - p, dir);
    if (tc < tMin || tc >= tMax) { continue; }
    let c = p + dir * tc;
    if (any(vec3i(floor((c + vec3f(GLOBES_R_IN)) / cs)) != cell)) { continue; }
    let d2 = dot(m.xyz - c, m.xyz - c);
    let rm = 0.00065 * m.w;
    let foot = lit.z * (path0 + tc) * 0.5;
    let s2 = rm * rm + foot * foot;
    if (d2 > 9.0 * s2) { continue; }
    let cover = (rm * rm / s2) * exp(-0.5 * d2 / s2);
    let E = globes_sunIn(lightTex, lightSamp, m.xyz, lit);
    // Flakes tumble as they drift: now and then one turns its face to the light and glints.
    let spin = fract(m.w * 137.31) * 6.283 + time * (0.7 + fract(m.w * 71.7) * 1.6);
    let glint = 0.18 + 3.0 * pow(max(sin(spin), 0.0), 12.0);
    out += exp(-GLOBES_WATER_EXT * tc) * cover * vec3f(0.92, 0.9, 0.84) * (E * ph * 2.2 * glint + vec3f(0.03, 0.05, 0.06));
  }
  return out;
}

// The motes along the stretch [a, b) of a ray (p + dir t): a walk through the grid cells it
// crosses.
fn globes_motesAlong(moteTex: texture_3d<f32>, p: vec3f, dir: vec3f, a: f32, b: f32, path0: f32, lit: vec4f, lightTex: texture_3d<f32>, lightSamp: sampler, time: f32) -> vec3f {
  let cs = 2.0 * GLOBES_R_IN / lit.w;
  let g = (p + dir * a + vec3f(GLOBES_R_IN)) / cs;
  var v = vec3i(floor(g));
  let pos = dir > vec3f(0.0);
  let stepDir = vec3i(select(vec3f(-1.0), vec3f(1.0), pos));
  let tDelta = cs / max(abs(dir), vec3f(1e-6));
  let fr = g - floor(g);
  var tNext = vec3f(a) + select(fr, 1.0 - fr, pos) * tDelta;
  var out = vec3f(0.0);
  for (var k = 0; k < 128; k++) {
    out += globes_motes(moteTex, v, p, dir, a, b, path0, lit, lightTex, lightSamp, time);
    if (min(tNext.x, min(tNext.y, tNext.z)) >= b) { break; }
    if (tNext.x <= tNext.y && tNext.x <= tNext.z) { v.x += stepDir.x; tNext.x += tDelta.x; }
    else if (tNext.y <= tNext.z) { v.y += stepDir.y; tNext.y += tDelta.y; }
    else { v.z += stepDir.z; tNext.z += tDelta.z; }
  }
  return out;
}

// Light gathered along the stretch [a, b) of a ray in the water: sunlight scattered towards
// the camera off the light volume (the shafts; scat = scattering coefficient x phase), and
// the motes. Already dimmed by the water between p and each point.
fn globes_waterLight(p: vec3f, dir: vec3f, a: f32, b: f32, path0: f32, scat: f32, lit: vec4f, lightTex: texture_3d<f32>, lightSamp: sampler, moteTex: texture_3d<f32>, time: f32) -> vec3f {
  if (b <= a) { return vec3f(0.0); }
  var acc = vec3f(0.0);
  if (scat > 0.0) {
    let n = clamp(i32(ceil((b - a) / 0.028)), 1, 90);
    let h = (b - a) / f32(n);
    for (var i = 0; i < n; i++) {
      let tm = a + (f32(i) + 0.5) * h;
      acc += exp(-GLOBES_WATER_EXT * tm) * globes_sunIn(lightTex, lightSamp, p + dir * tm, lit);
    }
    acc *= scat * h;
  }
  return acc + globes_motesAlong(moteTex, p, dir, a, b, path0, lit, lightTex, lightSamp, time);
}
`;
}
