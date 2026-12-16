// Tissue, tentacle, and brain coral shading WGSL for reefRenderWGSL.

export function reefShadeWGSL(): string {
  return /* wgsl */ `// The light leaving translucent, iridescent tissue at x (normal n, seen along dir): lit by the
// sun through the water (the light volume: its shafts and the shade of everything above),
// wrapped round (soft tissue), let through from behind (most at thin edges), and a thin-film
// sheen. film: the film's thickness there (nm); rough: the sheen's roughness; sheen: its strength.
fn reef_tissue(x: vec3f, n: vec3f, dir: vec3f, inWater: bool, lit: vec4f, lightTex: texture_3d<f32>, lightSamp: sampler, albedo: vec3f, trans: vec3f, film: f32, rough: f32, sheen: f32) -> vec3f {
  let L = select(GLOBES_SUN_DIR, GLOBES_SUN_DIR_WATER, inWater);
  var E = GLOBES_SUN_IRR * 0.86;
  if (inWater) { E = globes_sunIn(lightTex, lightSamp, x + n * 0.012, lit); }
  let amb = select(vec3f(0.42, 0.42, 0.46), mix(vec3f(0.03, 0.045, 0.06), vec3f(0.13, 0.21, 0.26), 0.5 + 0.5 * n.y), inWater);
  let v = -dir;
  let ndl = dot(n, L);
  let cv = clamp(dot(n, v), 0.0, 1.0);
  var c = albedo * (E * max((ndl + 0.45) / 1.45, 0.0) + amb) / 3.14159265;
  // Through the tissue from behind: looking towards the light, brightest where the tissue is
  // thinnest (its edges as we see it).
  let back = pow(max(dot(dir, L), 0.0), 3.0);
  c += trans * E * (0.1 * max(-ndl, 0.0) + 0.55 * back * (0.3 + 0.7 * (1.0 - cv))) / 3.14159265;
  // And the light it soaks up and gives back from within, its own colour deepened: it glows
  // softly, most towards its edges, where we look through the most of it.
  let edge = 1.0 - cv;
  c += trans * (0.3 * E + 1.4 * amb) * (0.12 + 0.4 * edge * edge) / 3.14159265;
  // The sheen: the sun's glint and the bright surface above, in the film's colours.
  let col = clamp(vec3f(0.5) + (reef_film(cv, film, 1.42) - vec3f(0.5)) * 1.5, vec3f(0.0), vec3f(1.0));
  let F = 0.025 + 0.975 * pow(1.0 - cv, 5.0);
  let hv = normalize(L + v);
  let a2 = rough * rough * rough * rough;
  let nh = max(dot(n, hv), 0.0);
  let dd = nh * nh * (a2 - 1.0) + 1.0;
  let D = a2 / (3.14159265 * dd * dd);
  c += sheen * E * D * col * (0.08 + F) * max(ndl, 0.0) / max(4.0 * cv, 0.2);
  let r = reflect(dir, n);
  var env = mix(vec3f(0.02, 0.045, 0.065), vec3f(0.3, 0.42, 0.5), smoothstep(-0.2, 0.75, r.y));
  if (!inWater) { env = globes_env(r); }
  c += sheen * env * col * (0.06 + F) * 0.9;
  return c;
}

// Light leaving the anemone at a hit (seen along dir from p). foot: a pixel's size there.
fn reef_shade(primTex: texture_2d<f32>, h: ReefHit, p: vec3f, dir: vec3f, inWater: bool, lit: vec4f, lightTex: texture_3d<f32>, lightSamp: sampler, foot: f32) -> vec3f {
  let x = p + dir * h.t;
  let t0 = reef_texel(primTex, h.prim, 0);
  let t1 = reef_texel(primTex, h.prim, 1);
  let t2 = reef_texel(primTex, h.prim, 2);
  let kind = t1.w;
  if (kind > 2.5) {
    // A coral branch: pale lilac stone under a skin of polyps, its growing tips a brighter blue.
    let ab = t1.xyz - t0.xyz;
    let y = clamp(dot(x - t0.xyz, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
    var n = normalize(x - (t0.xyz + ab * y));
    if (dot(n, dir) > 0.0) { n = -n; }
    let s = mix(t2.y, t2.z, y);
    var albedo = mix(vec3f(0.5, 0.42, 0.56), vec3f(0.62, 0.6, 0.86), smoothstep(0.45, 0.95, s));
    albedo = mix(albedo, vec3f(0.55, 0.75, 1.0), smoothstep(0.88, 1.0, s) * smoothstep(0.75, 1.0, y));
    // (The polyps: a fine stipple, gone before it would shimmer.)
    let polyps = globes_noise3(x * 900.0) * (1.0 - smoothstep(0.0008, 0.002, foot));
    albedo *= 0.88 + 0.24 * polyps + 0.1 * (t2.w - 0.5);
    return reef_tissue(x, n, dir, inWater, lit, lightTex, lightSamp, albedo, albedo * 0.35, 420.0, 0.6, 0.25);
  }
  if (kind > 1.5) {
    // The body: its column (deep violet, satin, pleated), its oral disc (lined with the
    // tentacles' rows) and the margin between, thin enough to glow.
    let t3 = reef_texel(primTex, h.prim, 3);
    let t4 = reef_texel(primTex, h.prim, 4);
    let t5 = reef_texel(primTex, h.prim, 5);
    let t6 = reef_texel(primTex, h.prim, 6);
    let t7 = reef_texel(primTex, h.prim, 7);
    let t8 = reef_texel(primTex, h.prim, 8);
    var n = normalize(mix(mix(t4.xyz, t5.xyz, h.u), mix(t6.xyz, t7.xyz, h.u), h.v));
    if (dot(n, dir) > 0.0) { n = -n; }
    let coord = mix(mix(t0.w, t8.x, h.u), mix(t2.w, t3.w, h.u), h.v);
    let th = 6.2831853 * mix(t8.y, t8.z, h.u) / REEF_AROUND;
    var albedo: vec3f;
    var trans: vec3f;
    var film: f32;
    if (coord < 1.0) {
      let u = coord;
      albedo = mix(vec3f(0.26, 0.04, 0.36), vec3f(0.58, 0.1, 0.7), smoothstep(0.0, 0.5, u));
      albedo = mix(albedo, vec3f(0.72, 0.24, 0.84), smoothstep(0.7, 1.0, u));
      // Fine lengthwise lines, and a soft mottling.
      let fine = 1.0 - smoothstep(0.6, 1.4, foot * 140.0 / 6.2832 / 0.25);
      albedo *= 0.93 + 0.07 * sin(th * 140.0 + 3.0 * sin(u * 9.0 + th * 3.0)) * fine;
      albedo *= 0.88 + 0.24 * globes_noise3(vec3f(th * 3.0, u * 6.0, 1.7));
      trans = mix(vec3f(0.5, 0.06, 0.62), vec3f(0.95, 0.3, 1.0), smoothstep(0.45, 1.0, u));
      film = 330.0 + 170.0 * sin(th * 4.0 + u * 5.0 + 1.3) + 60.0 * sin(th * 11.0 - u * 3.0);
    } else {
      let d = coord - 1.0; // 0 at the margin .. 1 at the mouth
      albedo = vec3f(0.4, 0.12, 0.5);
      // Radial lines where the tentacles' rows run in to the mouth.
      albedo *= 0.82 + 0.18 * smoothstep(-0.3, 0.9, sin(th * 52.0 + 1.3 * sin(th * 7.0)));
      albedo = mix(albedo, vec3f(0.6, 0.36, 0.6), smoothstep(0.78, 1.0, d));
      trans = vec3f(0.55, 0.22, 0.75);
      film = 300.0 + 140.0 * sin(th * 6.0 + d * 8.0);
    }
    return reef_tissue(x, n, dir, inWater, lit, lightTex, lightSamp, albedo, trans, film, 0.3, 1.7);
  }
  if (kind > 0.5) {
    // The mouth: pale, fleshy lips round a dark slit.
    let q = x - t0.xyz;
    let qa = dot(q, t1.xyz);
    let rs = t0.w;
    let rl = t2.x;
    var n = normalize((q - t1.xyz * qa) / (rs * rs) + t1.xyz * qa / (rl * rl));
    if (dot(n, dir) > 0.0) { n = -n; }
    let across = normalize(cross(t1.xyz, vec3f(0.0, 0.0, 1.0)) + vec3f(1e-5));
    let slit = smoothstep(0.32 * rs, 0.12 * rs, abs(dot(q, across))) * smoothstep(-0.2 * rl, 0.5 * rl, qa) * smoothstep(0.95 * rs, 0.55 * rs, length(q - t1.xyz * qa));
    let albedo = mix(vec3f(0.74, 0.46, 0.6), vec3f(0.12, 0.03, 0.07), slit);
    return reef_tissue(x, n, dir, inWater, lit, lightTex, lightSamp, albedo, vec3f(0.8, 0.4, 0.6), 380.0, 0.3, 0.8);
  }
  // A piece of tentacle (a round cone: its radius at b in t2.w).
  let ab = t1.xyz - t0.xyz;
  let y = clamp(dot(x - t0.xyz, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
  var n = reef_coneNormal(x, t0.xyz, t1.xyz, t0.w, t2.w);
  let s = mix(t2.y, t2.z, y);
  let look = reef_texel(primTex, h.prim, 3);
  if (dot(n, dir) > 0.0) { n = -n; }
  let seed = look.x;
  let tint = look.y;
  let glow = look.z;
  // Deep violet at the root, purple along the finger, paling gradually to a lighter orchid
  // purple at the tip; each its own tint.
  var albedo = mix(vec3f(0.22, 0.03, 0.32), vec3f(0.54, 0.09, 0.66), smoothstep(0.0, 0.4, s));
  albedo = mix(albedo, vec3f(0.74, 0.3, 0.84), smoothstep(0.45, 1.0, s));
  albedo *= mix(vec3f(1.0), select(vec3f(0.84, 0.92, 1.18), vec3f(1.16, 0.88, 0.94), tint > 0.0), abs(tint) * 0.55);
  albedo *= 0.86 + 0.28 * seed;
  let trans = mix(vec3f(0.62, 0.08, 0.82), vec3f(1.0, 0.42, 0.98), smoothstep(0.3, 1.0, s));
  let film = 290.0 + 150.0 * sin(s * 7.0 + seed * 31.0) + 50.0 * sin(s * 23.0 + seed * 7.0);
  var c = reef_tissue(x, n, dir, inWater, lit, lightTex, lightSamp, albedo, trans, film, 0.36, 1.3);
  // The tips glow faintly (fluorescent), so they show even in the crown's own shade.
  c += vec3f(0.03, 0.006, 0.045) * glow * smoothstep(0.8, 1.0, s);
  return c;
}

// Reef sand: coral sand, paler and cooler than the beach sand of the other globes.
fn reef_sand(c: vec3f) -> vec3f {
  return mix(c, vec3f(0.86, 0.83, 0.76) * (0.75 + 0.25 * dot(c, vec3f(0.6))), 0.55);
}

// Reef rock (pb: globe frame): pale limestone grown over with coralline algae (rose, mauve,
// purple) in crusts and patches, tufts of green turf, dark pits and crevices.
fn reef_rockAlbedo(pb: vec3f) -> vec3f {
  let n1 = globes_noise3(pb * 9.0);
  let n2 = globes_noise3(pb * 23.0 + vec3f(5.1));
  let n3 = globes_noise3(pb * 57.0 + vec3f(2.3));
  var c = vec3f(0.56, 0.5, 0.42) * (0.85 + 0.3 * n3);
  let coralline = smoothstep(0.22, 0.5, n1 + 0.35 * (n2 - 0.5));
  let crust = mix(mix(vec3f(0.84, 0.22, 0.36), vec3f(0.56, 0.2, 0.62), smoothstep(0.3, 0.7, n2)), vec3f(0.92, 0.42, 0.58), smoothstep(0.65, 0.9, n3));
  c = mix(c, crust, coralline);
  let turf = smoothstep(0.68, 0.84, globes_noise3(pb * 14.0 + vec3f(7.7)));
  c = mix(c, vec3f(0.24, 0.32, 0.13) * (0.8 + 0.4 * n3), turf * 0.7);
  let pit = smoothstep(0.78, 0.88, globes_noise3(pb * 140.0 + vec3f(1.9)));
  c *= 1.0 - 0.4 * pit;
  // The brain coral: pale olive ridges over deep green-brown valleys.
  let ridge = reef_brainRidge(pb);
  let brain = mix(vec3f(0.2, 0.26, 0.12), vec3f(0.62, 0.62, 0.36), smoothstep(0.25, 0.85, ridge));
  return mix(c, brain, reef_brainAt(pb));
}

// How much of the bed at pb is the brain coral's dome (0..1).
fn reef_brainAt(pb: vec3f) -> f32 {
  return smoothstep(REEF_BRAIN.z, REEF_BRAIN.z - 0.018, length(pb.xz - REEF_BRAIN.xy));
}

// The brain coral's meandering ridges (1 on a ridge, 0 down in a valley): close-packed contours
// of a slow, wandering field.
fn reef_brainRidge(pb: vec3f) -> f32 {
  let n = 0.6 * globes_noise3(pb * 13.0) + 0.4 * globes_noise3(pb * 29.0 + vec3f(4.1));
  return 0.5 + 0.5 * cos(n * 52.0);
}

// The rock's craggy relief (a few scales of bumps), as a height; on the brain coral, its ridges.
fn reef_rockBump(pb: vec3f) -> f32 {
  let crag = 0.5 * globes_noise3(pb * 31.0) + 0.25 * globes_noise3(pb * 77.0 + vec3f(3.1)) + 0.12 * globes_noise3(pb * 181.0 + vec3f(8.3));
  return mix(crag, 0.6 * reef_brainRidge(pb), reef_brainAt(pb));
}

// The rock's normal with its relief (pb, nb: globe frame).
fn reef_rockNormal(pb: vec3f, nb: vec3f) -> vec3f {
  let e = 0.002;
  let h0 = reef_rockBump(pb);
  let g = vec3f(reef_rockBump(pb + vec3f(e, 0.0, 0.0)) - h0, reef_rockBump(pb + vec3f(0.0, e, 0.0)) - h0, reef_rockBump(pb + vec3f(0.0, 0.0, e)) - h0) / e;
  return normalize(nb - 0.012 * (g - dot(g, nb) * nb));
}
`;
}
