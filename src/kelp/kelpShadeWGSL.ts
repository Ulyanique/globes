// Blade relief, bryozoan patches, and wet tissue shading WGSL for kelpRenderWGSL.

export function kelpShadeWGSL(): string {
  return /* wgsl */ `// The blade's surface: crinkled into ridges that run out from its middle towards the edges in
// chevrons (the bullate relief of giant kelp), with a finer wrinkle over them. s, w: along the
// blade and across it (world units); foot: a pixel's size there (each band fades out before it
// would shimmer). Returns the slope of the relief (d/ds, d/dw).
fn kelp_bladeRelief(s: f32, w: f32, seed: f32, foot: f32) -> vec2f {
  let k = 380.0;
  // (The ridges wander: their spacing and slant drift along the blade.)
  let wob = 0.004 * sin(s * 61.0 + seed * 6.0) + 0.0025 * sin(w * 140.0 + s * 23.0 + seed * 3.0);
  let ph = k * (s - 0.62 * abs(w) + wob) + seed * 11.0;
  let kf = 1300.0;
  let fine = kf * (s + 0.3 * w) + seed * 3.0;
  let dw = select(-1.0, 1.0, w >= 0.0);
  let strength = 0.55 + 0.45 * sin(s * 37.0 + w * 90.0 + seed * 5.0);
  let g = 0.18 * strength * cos(ph) * (1.0 - smoothstep(0.35, 1.2, foot * k / 6.2832));
  let g2 = 0.08 * cos(fine) * (1.0 - smoothstep(0.35, 1.2, foot * kf / 6.2832));
  return vec2f(g + g2, -0.62 * dw * g + 0.3 * g2);
}

// Pale flecks of epiphytes (bryozoan colonies) on older blades: 0 or up to 1.
fn kelp_flecks(s: f32, w: f32, seed: f32) -> f32 {
  let cell = 0.008;
  let q = vec2f(s, w) / cell + vec2f(seed * 37.0, seed * 11.0);
  let i = floor(q);
  let f = fract(q) - 0.5;
  let rnd = globes_hash3(vec3f(i, seed * 5.0));
  let off = vec2f(globes_hash3(vec3f(i, 1.7)), globes_hash3(vec3f(i, 4.3))) - 0.5;
  let r = length(f - off * 0.55);
  // (Colonies come in patches: more where a slow noise is high, and of varied size.)
  let clump = globes_noise3(vec3f(s * 40.0, w * 40.0, seed * 9.0));
  let size = 0.08 + 0.14 * globes_hash3(vec3f(i, 7.9));
  return select(0.0, smoothstep(size, size * 0.5, r), rnd > 0.97 - 0.12 * clump);
}

// Light leaving the kelp at a hit (seen along dir from p). foot: a pixel's size there, so
// fine relief fades out before it would shimmer. lit.x: the water level at rest.
fn kelp_shade(primTex: texture_2d<f32>, h: KelpHit, p: vec3f, dir: vec3f, inWater: bool, lit: vec4f, lightTex: texture_3d<f32>, lightSamp: sampler, foot: f32) -> vec3f {
  let x = p + dir * h.t;
  let t0 = kelp_texel(primTex, h.prim, 0);
  let t1 = kelp_texel(primTex, h.prim, 1);
  let t2 = kelp_texel(primTex, h.prim, 2);
  let kind = t1.w;
  var n = vec3f(0.0, 1.0, 0.0);
  var albedo = vec3f(0.0);
  var trans = vec3f(0.0); // sunlight let through from behind (thin tissue)
  var shine = 0.0;        // strength of the sheen
  var rough = 0.4;
  if (kind < 0.5) {
    // Stipe (or a blade's stalk): golden amber, browner towards the holdfast, faintly banded.
    let ab = t1.xyz - t0.xyz;
    let y = clamp(dot(x - t0.xyz, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
    n = normalize(x - (t0.xyz + ab * y));
    let along = select((t2.y + y * t2.w) / (KELP_STIPE_NODES - 1.0), 0.8, t2.z > 0.5);
    let frond = t2.x;
    albedo = mix(vec3f(0.22, 0.1, 0.02), vec3f(0.62, 0.32, 0.045), smoothstep(0.0, 0.35, along));
    albedo *= 0.85 + 0.3 * globes_hash3(vec3f(frond, 3.1, 7.7));
    albedo *= 0.92 + 0.08 * sin((t2.y + y * t2.w) * 9.0 + frond);
    trans = albedo * 0.5;
    shine = 0.35;
    rough = 0.32;
  } else if (kind < 1.5) {
    // Bladder: a golden, gas-filled bulb, glossy, glowing when lit through.
    let q = x - t0.xyz;
    let qa = dot(q, t1.xyz);
    let rs = t0.w;
    let rl = t2.x;
    n = normalize((q - t1.xyz * qa) / (rs * rs) + t1.xyz * qa / (rl * rl));
    let toStalk = smoothstep(0.2, -0.9, qa / rl);
    albedo = mix(vec3f(0.75, 0.42, 0.06), vec3f(0.4, 0.2, 0.03), toStalk) * (0.8 + 0.4 * t2.z);
    trans = vec3f(0.7, 0.42, 0.07);
    shine = 0.9;
    rough = 0.18;
  } else {
    // Blade: its cloth's normals, blended across the patch.
    let t3 = kelp_texel(primTex, h.prim, 3);
    let t4 = kelp_texel(primTex, h.prim, 4);
    let t5 = kelp_texel(primTex, h.prim, 5);
    let t6 = kelp_texel(primTex, h.prim, 6);
    let t7 = kelp_texel(primTex, h.prim, 7);
    let t8 = kelp_texel(primTex, h.prim, 8);
    let t9 = kelp_texel(primTex, h.prim, 9);
    let seed = t9.z;
    let station = t9.y; // where on its frond (0 at the holdfast .. 1 at the tip)
    let ub = mix(t0.w, t2.w, h.v);
    let s = ub * t8.y;
    let w = kelp_patchAcross(t0, t1, t2, t3, h.u, h.v);
    let nSmooth = normalize(mix(mix(t4.xyz, t5.xyz, h.u), mix(t6.xyz, t7.xyz, h.u), h.v));
    let alongDir = normalize((t2.xyz + t3.xyz) - (t0.xyz + t1.xyz));
    let acrossDir = normalize((t1.xyz + t3.xyz) - (t0.xyz + t2.xyz));
    let fade = 1.0 - smoothstep(0.35, 1.2, foot / 0.0165);
    let rel = kelp_bladeRelief(s, w, seed, foot);
    n = normalize(nSmooth - alongDir * rel.x - acrossDir * rel.y);
    // Young blades (towards the tip) golden olive; older ones darker, browner, flecked.
    let age = 1.0 - station;
    albedo = mix(vec3f(0.44, 0.25, 0.045), vec3f(0.2, 0.1, 0.022), smoothstep(0.1, 0.8, age));
    albedo *= 0.75 + 0.5 * seed;
    // Darker along the middle, paler towards the thin edges.
    let edge = abs(w) / max(t8.x * kelp_bladeShape(ub, t8.z, t8.w), 1e-4);
    albedo *= 0.85 + 0.25 * smoothstep(0.5, 1.0, edge);
    let crease = 0.5 + 0.5 * sin(380.0 * (s - 0.62 * abs(w)) + seed * 11.0);
    albedo *= 1.0 - 0.04 * crease * fade;
    let fleck = kelp_flecks(s, w, seed) * smoothstep(0.25, 0.7, age) * (1.0 - smoothstep(0.6, 1.5, foot / 0.009));
    albedo = mix(albedo, vec3f(0.62, 0.6, 0.52), 0.8 * fleck);
    trans = mix(vec3f(0.62, 0.42, 0.07), vec3f(0.34, 0.2, 0.03), smoothstep(0.2, 0.9, age)) * (1.0 - 0.7 * fleck);
    trans *= 0.75 + 0.5 * smoothstep(0.4, 1.0, edge);
    shine = 0.3;
    rough = 0.38;
  }

  // Facing us.
  if (dot(n, dir) > 0.0) { n = -n; }
  let L = select(GLOBES_SUN_DIR, GLOBES_SUN_DIR_WATER, inWater);
  var E = GLOBES_SUN_IRR * 0.86;
  if (inWater) { E = globes_sunIn(lightTex, lightSamp, x + L * 0.03, lit); }
  let amb = select(vec3f(0.42, 0.42, 0.46), mix(vec3f(0.035, 0.05, 0.045), vec3f(0.15, 0.25, 0.28), 0.5 + 0.5 * n.y), inWater);
  let ndl = dot(n, L);
  let lightFront = E * max(ndl, 0.0);
  let lightBack = E * max(-ndl, 0.0);
  var c = (albedo * (lightFront + amb) + trans * lightBack) / 3.14159265;
  // Wet sheen (weak in the water, where the tissue barely differs from it).
  let v = -dir;
  let hv = normalize(L + v);
  let a2 = rough * rough * rough * rough;
  let nh = max(dot(n, hv), 0.0);
  let dd = nh * nh * (a2 - 1.0) + 1.0;
  let D = a2 / (3.14159265 * dd * dd);
  let F = select(0.04, 0.012, inWater) * shine + (1.0 - select(0.04, 0.012, inWater) * shine) * pow(1.0 - max(dot(n, v), 0.0), 5.0) * 0.2 * shine;
  c += E * D * F * max(ndl, 0.0) / max(4.0 * max(dot(n, v), 0.05), 0.2);
  return c;
}
`;
}
