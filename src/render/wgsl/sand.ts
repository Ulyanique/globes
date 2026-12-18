// Procedural sand bed height-field sampling, ripples, grain, and shading for the globe shader.

export function sandWGSL(): string {
  return /* wgsl */ `// ---- sand ---------------------------------------------------------------------------

fn globes_hash3(p: vec3f) -> f32 {
  var q = fract(p * vec3f(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.x + q.y) * q.z);
}

fn globes_noise3(x: vec3f) -> f32 {
  let i = floor(x);
  let f = fract(x);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(globes_hash3(i), globes_hash3(i + vec3f(1.0, 0.0, 0.0)), u.x),
        mix(globes_hash3(i + vec3f(0.0, 1.0, 0.0)), globes_hash3(i + vec3f(1.0, 1.0, 0.0)), u.x), u.y),
    mix(mix(globes_hash3(i + vec3f(0.0, 0.0, 1.0)), globes_hash3(i + vec3f(1.0, 0.0, 1.0)), u.x),
        mix(globes_hash3(i + vec3f(0.0, 1.0, 1.0)), globes_hash3(i + vec3f(1.0, 1.0, 1.0)), u.x), u.y),
    u.z);
}

// The sand bed is a height field with columns along gravity (it is carried round with the
// glass, then slumps), over the disc x^2 + z^2 < R^2. Its map holds the height of the sand
// surface; beyond the rim the surface carries on below the glass, so it is smooth everywhere
// and the sand is simply everything in the glass below it.
fn globes_sandUV(q: vec3f) -> vec2f {
  return q.xz / (2.0 * GLOBES_R_IN) + vec2f(0.5);
}

fn globes_sandTop(tex: texture_2d<f32>, smp: sampler, q: vec3f) -> f32 {
  return textureSampleLevel(tex, smp, globes_sandUV(q), 0.0).r;
}

// Height of q above the sand surface in its column (negative inside the sand).
fn globes_aboveSand(tex: texture_2d<f32>, smp: sampler, q: vec3f) -> f32 {
  return q.y - globes_sandTop(tex, smp, q);
}

// For points inside the glass.
fn globes_inSand(tex: texture_2d<f32>, smp: sampler, q: vec3f) -> bool {
  return q.y < globes_sandTop(tex, smp, q);
}

// Is the inner glass at p covered by sand? Compare with the bed surface a little inside the
// wall: near the globe's widest point the columns at the wall itself are cut by the disc's
// edge (and sand banked against the glass above it fills them to the glass, whose curve the
// interpolation cuts across), which would turn the sand line on the glass into a staircase.
fn globes_sandAgainstGlass(tex: texture_2d<f32>, smp: sampler, p: vec3f) -> bool {
  let hr = length(p.xz);
  let k = 1.0 - min(0.02, 0.5 * hr) / max(hr, 1e-5);
  return p.y < globes_sandTop(tex, smp, vec3f(p.x * k, p.y, p.z * k));
}

// Upward normal of the sand surface at q.
fn globes_sandNormal(tex: texture_2d<f32>, smp: sampler, q: vec3f) -> vec3f {
  let e = 0.016; // ~1.5 bed columns: smooth across the flat facets between columns
  let gx = (globes_sandTop(tex, smp, q + vec3f(e, 0.0, 0.0)) - globes_sandTop(tex, smp, q - vec3f(e, 0.0, 0.0))) / (2.0 * e);
  let gz = (globes_sandTop(tex, smp, q + vec3f(0.0, 0.0, e)) - globes_sandTop(tex, smp, q - vec3f(0.0, 0.0, e))) / (2.0 * e);
  return normalize(vec3f(-gx, 1.0, -gz));
}

// Sand colour at a point in the globe's frame: light beach sand with patchy variation,
// fine grain, dark mineral specks and pale shell fragments.
fn globes_sandAlbedo(pb: vec3f) -> vec3f {
  let patches = globes_noise3(pb * 9.0) * 0.6 + globes_noise3(pb * 23.0) * 0.4;
  var c = vec3f(0.77, 0.58, 0.34) * (0.86 + 0.28 * patches);
  c *= 0.82 + 0.36 * globes_noise3(pb * 210.0);
  let speck = globes_noise3(pb * 470.0 + vec3f(17.0));
  c *= mix(1.0, 0.42, smoothstep(0.80, 0.92, speck));
  let shell = globes_noise3(pb * 360.0 - vec3f(31.0));
  c = mix(c, vec3f(0.93, 0.89, 0.82), 0.8 * smoothstep(0.86, 0.96, shell));
  return c;
}

// Height of the small wave-formed ripples on the bed (globe frame).
fn globes_sandRipple(pb: vec3f) -> f32 {
  let ph = dot(pb.xz, vec2f(0.94, 0.34)) * 52.0 + 3.0 * globes_noise3(pb * 5.0);
  return 0.0035 * (sin(ph) + 0.25 * sin(2.0 * ph + 1.3)) + 0.0009 * (globes_noise3(pb * 140.0) - 0.5);
}

fn globes_sandDetailNormal(pb: vec3f, nb: vec3f) -> vec3f {
  let e = 0.0015;
  let h0 = globes_sandRipple(pb);
  let g = vec3f(
    globes_sandRipple(pb + vec3f(e, 0.0, 0.0)) - h0,
    globes_sandRipple(pb + vec3f(0.0, e, 0.0)) - h0,
    globes_sandRipple(pb + vec3f(0.0, 0.0, e)) - h0) / e;
  return normalize(nb - (g - dot(g, nb) * nb));
}

// Light leaving the top of the sand bed at p: sunlight that actually reached it through the
// glass and the water (the photon-traced caustic map, tilted by the ripples) plus soft fill.
fn globes_sandShade(p: vec3f, inWater: bool, rot: mat3x3f, sandTex: texture_2d<f32>, sandSamp: sampler, causticTex: texture_2d<f32>, causticSamp: sampler) -> vec3f {
  // Grain and ripples are fixed to the sand, which turns with the globe: texture it there.
  let rotT = transpose(rot);
  let n = globes_sandNormal(sandTex, sandSamp, p);
  let pb = rotT * p;
  var nd = rot * globes_sandDetailNormal(pb, rotT * n);
  var albedo = globes_sandAlbedo(pb);
  if (GLOBES_REEF) {
    // (Coral sand; and the reef rock, where it is bare: the bed's texture says how much.)
    albedo = reef_sand(albedo);
    let rock = textureSampleLevel(sandTex, sandSamp, globes_sandUV(p), 0.0).g;
    if (rock > 0.002) {
      albedo = mix(albedo, reef_rockAlbedo(pb), rock);
      nd = normalize(mix(nd, rot * reef_rockNormal(pb, rotT * n), rock));
    }
  }
  if (inWater) { albedo *= vec3f(0.62, 0.64, 0.68); }
  let sun = textureSampleLevel(causticTex, causticSamp, globes_sandUV(p), 0.0).rgb;
  let towards = select(GLOBES_SUN_DIR, GLOBES_SUN_DIR_WATER, inWater);
  let tilt = clamp(max(dot(nd, towards), 0.0) / max(dot(n, towards), 0.12), 0.0, 2.0);
  let fill = select(GLOBES_SAND_AMBIENT_AIR, GLOBES_SAND_AMBIENT_WATER, inWater);
  return albedo * (sun * tilt + fill) / 3.14159265;
}

// The sand layer seen from outside, where it is pressed against the glass: lit through the
// glass by the room around it (a few cosine-weighted looks at the studio), the sun where it
// faces it, and a soft fill standing in for light bounced off nearby surfaces.
fn globes_sandAtGlass(p: vec3f, rot: mat3x3f) -> vec3f {
  var albedo = globes_sandAlbedo(transpose(rot) * p) * vec3f(0.74, 0.74, 0.76);
  if (GLOBES_REEF) { albedo = reef_sand(albedo); }
  let n = normalize(p);
  let up = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(n.y) > 0.9);
  let t1 = normalize(cross(n, up));
  let t2 = cross(n, t1);
  let room = 0.4 * globes_sky(n) + 0.15 * (globes_sky(n + t1) + globes_sky(n - t1) + globes_sky(n + t2) + globes_sky(n - t2));
  let light = 3.14159265 * room + GLOBES_SUN_IRR * max(dot(n, GLOBES_SUN_DIR), 0.0) * 0.85 + vec3f(0.95, 0.90, 0.84);
  return albedo * light / 3.14159265;
}
`;
}
