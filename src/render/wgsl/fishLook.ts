// Koi colouring, scales, skin shading, and translucent fin lookup WGSL.

/** Koi colouring, scales, skin shading, and translucent fin lookup. */
export function fishLookWGSL(): string {
  return /* wgsl */ `fn globes_koiPatch(s: f32, ang: f32, nz: f32, s0: f32, a0: f32, rs: f32, ra: f32) -> f32 {
  let d = length(vec2f((s - s0) / rs, (ang - a0) / ra));
  return smoothstep(1.0, 0.8, d + 0.45 * nz);
}

// Kohaku colouring: white, with soft-edged red (hi) patches over the head and back (the
// belly stays white). Returns (albedo, red amount). ang: around the body (-pi/2 belly .. pi/2
// back), at s along it.
fn globes_koiPattern(c: KoiCoord, lb: f32, s: f32, ang: f32) -> vec4f {
  let side = select(-1.0, 1.0, c.v > 0.0);
  let x = vec3f(c.u, c.v, c.w) / lb;
  let nz = (globes_noise3(x * 9.0 + vec3f(3.1, 0.0, 0.0)) - 0.5) + 0.5 * (globes_noise3(x * 23.0) - 0.5);
  var hi = globes_koiPatch(s, ang, nz, 0.10, 1.35, 0.07, 0.95);
  hi = max(hi, globes_koiPatch(s, ang, nz, 0.40, 1.0 + 0.25 * side, 0.15, 1.25));
  hi = max(hi, globes_koiPatch(s, ang, nz, 0.735, 1.05 - 0.4 * side, 0.095, 1.0));
  hi *= smoothstep(-0.65, -0.25, ang) * smoothstep(0.025, 0.07, s) * smoothstep(1.03, 0.95, s);
  return vec4f(mix(vec3f(0.93, 0.92, 0.88), vec3f(0.93, 0.2, 0.035), hi), hi);
}

// The scale over a point of the skin. Scales are round, slightly domed plates on a staggered
// lattice (rows along the body, columns around it), each overlapping the ones behind it: at
// any point the front-most scale covering it is on top, so what shows of each is a crescent
// ending in a free, rounded edge towards the tail. Each has a small tilt of its own, so a
// highlight breaks up into glints scale by scale.
// Returns (tilt along the body, tilt around it, nearness to the free edge, random).
fn globes_koiScale(s: f32, ang: f32) -> vec4f {
  let a = s * 38.0; // rows along the body
  let b = ang * 4.6; // columns around it
  let r0 = floor(a);
  for (var dr = -1; dr <= 0; dr++) {
    let r = r0 + f32(dr);
    let off = 0.5 * (r - 2.0 * floor(r * 0.5));
    let cb = floor(b - off) + off;
    var best = 2.0;
    var bd = vec2f(0.0);
    var bc = 0.0;
    for (var dc = 0; dc <= 1; dc++) {
      let c = cb + f32(dc);
      let d = vec2f(a - (r + 0.45), (b - (c + 0.5)) * 0.92) / 0.98;
      let dd = dot(d, d);
      if (dd < best) { best = dd; bd = d; bc = c; }
    }
    if (best < 1.0) {
      let rnd = globes_hash3(vec3f(r, bc, 1.7));
      let rnd2 = globes_hash3(vec3f(bc, r, 5.3));
      let rr = sqrt(best);
      // Dome: the surface leans away from the scale's centre, more towards its rim.
      let dome = bd * (0.45 + 0.35 * rr);
      return vec4f(dome.x + (rnd - 0.5) * 0.24, dome.y + (rnd2 - 0.5) * 0.24, smoothstep(0.8, 0.99, rr), rnd);
    }
  }
  return vec4f(0.0, 0.0, 0.0, 0.5);
}

// Koi skin at x (smooth normal n): the colour pattern, scales, the gill cover and the
// lateral line, lit as a pearlescent surface. Guanine platelets in the scales reflect strongly
// (more in the white than the red, varying scale to scale), tinted by thin-film interference
// that shifts with the viewing angle; under that, a softly lit, slightly translucent body.
// foot: size of a pixel at x (the scale relief fades out before it would alias).
fn globes_koiSkin(pose: texture_2d<f32>, x: vec3f, n: vec3f, rd: vec3f, inWater: bool, E: vec3f, L: vec3f, amb: vec3f, foot: f32) -> vec3f {
  let root = koi_tex(pose, KOI_ROOT);
  let upl = koi_tex(pose, KOI_UP);
  let lb = upl.w;
  let q = x - root.xyz;
  let c = koi_coord(pose, q, upl.xyz, root.w / f32(KOI_N - 1));
  let s = c.u / lb;
  let sec = koi_section(clamp(s, 0.0, 1.0));
  let ang = atan2((c.w / lb - sec.z) / max(sec.y, 1e-3), abs(c.v / lb) / max(sec.x, 1e-3));
  let pat = globes_koiPattern(c, lb, s, ang);
  var albedo = pat.rgb;
  let hi = pat.a;

  // Scales (fading in from where a scale spans a couple of pixels), the gill cover's edge
  // just behind the eye, and the line of pores along each side.
  let sc = globes_koiScale(s, ang);
  // The gill cover (behind the eye, back to its curved edge) and the head are smooth: no scales.
  let gillEdge = 0.235 - 0.035 * ang * ang;
  let onHead = smoothstep(gillEdge + 0.01, gillEdge - 0.005, s);
  let fade = (1.0 - smoothstep(0.4, 1.2, foot / (lb / 38.0))) * (1.0 - onHead);
  let T = koi_tangent(pose, q);
  let ts = normalize(T - n * dot(n, T));
  let ta = cross(n, ts);
  let gill = smoothstep(0.012, 0.0, abs(s - gillEdge)) * smoothstep(1.35, 0.9, abs(ang));
  let nb = normalize(n + (ts * sc.x + ta * sc.y) * 0.35 * fade + ts * 0.25 * gill);
  albedo *= 1.0 - mix(0.03, 0.07, hi) * sc.z * fade - 0.12 * gill;
  let mouth = koi_lips(c, lb).y;
  albedo = mix(albedo, vec3f(0.25, 0.12, 0.12), 0.85 * mouth);
  albedo = mix(albedo, vec3f(0.95, 0.86, 0.84), 0.5 * smoothstep(0.03, 0.0, koi_lips(c, lb).x / lb) * (1.0 - mouth));
  let pores = smoothstep(0.035, 0.0, abs(ang - 0.08)) * smoothstep(0.45, 0.3, abs(fract(s * 38.0) - 0.5)) * smoothstep(0.24, 0.3, s) * smoothstep(0.98, 0.9, s);
  albedo *= 1.0 - 0.18 * pores * fade;

  let v = -rd;
  let ndl = dot(nb, L);
  let diffuse = albedo * (E * max((ndl + 0.3) / 1.3, 0.0) + amb) / 3.14159265;

  let cv = clamp(dot(nb, v), 0.0, 1.0);
  let irid = 0.5 + 0.5 * cos(6.2832 * (vec3f(0.0, 0.33, 0.67) + 1.4 * cv + 0.4 * sc.w));
  let tint = mix(vec3f(1.0), irid, 0.45);
  let refl = mix(mix(mix(0.1, 0.04, hi), mix(0.16, 0.06, hi) * (0.55 + 0.9 * sc.w), fade), mix(0.2, 0.08, hi), onHead);
  let fres = refl + (1.0 - refl) * pow(1.0 - cv, 5.0) * 0.25;
  // The sun's glint: fairly sharp, so each scale catches it at its own angle.
  let hv = normalize(L + v);
  let nh = max(dot(nb, hv), 0.0);
  let a2 = 0.0025;
  let dd = nh * nh * (a2 - 1.0) + 1.0;
  let D = a2 / (3.14159265 * dd * dd);
  let glint = E * D * fres * tint * max(ndl, 0.0) / max(4.0 * cv, 0.2);
  // The surroundings mirrored: the bright window of the surface above, dim water below.
  let r = reflect(rd, nb);
  var env = mix(vec3f(0.02, 0.05, 0.07), vec3f(0.36, 0.5, 0.58), smoothstep(-0.2, 0.7, r.y));
  if (!inWater) { env = globes_env(r); }
  return diffuse + glint + env * fres * tint;
}

// Which fin is at x, and its colour: pale, translucent membrane over denser rays.
// Returns (albedo, opacity).
fn globes_koiFin(pose: texture_2d<f32>, x: vec3f) -> vec4f {
  let root = koi_tex(pose, KOI_ROOT);
  let upl = koi_tex(pose, KOI_UP);
  let lb = upl.w;
  let q = x - root.xyz;
  let c = koi_coord(pose, q, upl.xyz, root.w / f32(KOI_N - 1));
  let s = c.u / lb;
  let secN = koi_section(clamp(s, 0.0, KOI_END));
  var best = koi_dorsal(pose, c, lb, secN, 1e9);
  let sec = koi_section(clamp(s, 0.0, 1.0));
  // fleshy: how close to where the fin grows from the body (fins are fleshy and nearly opaque
  // there, turning translucent along their first third or so).
  var fleshy = smoothstep(0.06, 0.0, (c.w / lb - sec.z - sec.y));
  var ray = fract((s - 0.45 * (c.w / lb - sec.z - sec.y)) * 60.0);
  let da = koi_anal(pose, c, lb, secN, 1e9);
  if (da < best) { best = da; ray = fract((s + 0.5 * (sec.z - sec.y - c.w / lb)) * 70.0); fleshy = smoothstep(0.05, 0.0, (sec.z - sec.y - c.w / lb)); }
  let dc = koi_caudal(pose, c, lb, 1e9);
  if (dc < best) { best = dc; ray = fract(atan2(c.w / lb, s - 0.88) * 9.0); fleshy = smoothstep(1.17, 1.0, s); }
  for (var i = 0; i < 4; i++) {
    let dp = koi_paired(pose, q, i, 0.0);
    if (dp < best) {
      best = dp;
      let o = koi_tex(pose, KOI_FINS + 3 * i);
      let sp = koi_tex(pose, KOI_FINS + 3 * i + 1);
      let ch = koi_tex(pose, KOI_FINS + 3 * i + 2);
      let r = q - o.xyz;
      ray = fract(atan2(dot(r, ch.xyz), dot(r, sp.xyz) + 0.15 * o.w) * 7.5);
      fleshy = smoothstep(0.22, 0.0, dot(r, sp.xyz) / o.w);
    }
  }
  let rays = smoothstep(0.38, 0.5, ray) * smoothstep(0.62, 0.5, ray);
  let albedo = mix(mix(vec3f(0.86, 0.9, 0.95), vec3f(0.97, 0.95, 0.91), rays), vec3f(0.93, 0.92, 0.88), fleshy);
  return vec4f(albedo, mix(0.4 + 0.3 * rays, 0.97, fleshy));
}
`;
}

