// Shading WGSL for the clownfish pair (scales, iridescence, mucus coat).

/** The clownfish's shading, for the renderer (it uses the globe shader's lighting). */
export function clownShadeWGSL(): string {
  return /* wgsl */ `
// The scales' size (body lengths): some thirty along the flank, from the gill cover to the tail.
const CLOWN_SCALE: f32 = 0.033;

// The scales at s along the body and a up from its middle line (body lengths): overlapping rows of
// round scales, each lying over the front of the ones behind it (its free edge an arc towards the
// tail), every other row set half a scale on. Returns: xy the slope of the scale's surface there
// (along, up: rising gently towards its free edge, rounded across it, dropping over the edge), z
// its thin free edge (up to 1 on it) or, negative, the shade the one in front casts on it just
// behind that one's edge, w a random number for the scale.
fn clown_scales(s: f32, a: f32) -> vec4f {
  let g = vec2f(s, a / 0.84) / CLOWN_SCALE;
  let row = floor(g.y);
  var out = vec4f(0.0, 0.0, 0.0, 0.5);
  var front = 1e9;
  for (var dy = -1; dy <= 1; dy++) {
    let ry = row + f32(dy);
    let shift = 0.5 * (ry - 2.0 * floor(ry * 0.5));
    let base = floor(g.x - shift);
    for (var dx = -1; dx <= 1; dx++) {
      let cx = base + f32(dx) + shift + 0.5;
      // (In scale widths: the rows lie 0.84 of a width apart.)
      let p = vec2f(g.x - cx, (g.y - ry - 0.5) * 0.84);
      let r = length(p) / 0.8;
      // The one nearest the head of those covering the point lies over the others.
      if (r < 1.0 && cx < front) {
        front = cx;
        let rim = smoothstep(0.8, 1.0, r) * smoothstep(-0.1, 0.25, p.x);
        let under = 1.0 - smoothstep(-0.2, 0.02, p.x);
        let k = fract(sin(dot(vec2f(cx, ry), vec2f(12.9898, 78.233))) * 43758.5453);
        out = vec4f(0.3 - 1.6 * rim, -1.1 * p.y, rim - 0.7 * under, k);
      }
    }
  }
  return out;
}

// A thin film's colour (the plates of guanine in a fish's skin that make it pearly), seen at cos
// cv, d nm thick.
fn clown_film(cv: f32, d: f32) -> vec3f {
  let ct = sqrt(max(1.0 - (1.0 - cv * cv) / 1.9, 0.0));
  return 0.5 + 0.5 * cos(6.2831853 * 2.76 * d * ct / vec3f(650.0, 540.0, 455.0));
}

// The eye's colour where its surface points along e (body axes: along, right, up): a black pupil
// in a golden iris ring, turned where the fish is looking (yaw forward, pitch up); side: which eye.
fn clown_iris(e: vec3f, side: f32, yaw: f32, pitch: f32) -> vec3f {
  let gaze = vec3f(-sin(yaw) * cos(pitch), side * cos(yaw) * cos(pitch), sin(pitch));
  let k = dot(e, gaze);
  let ring = mix(vec3f(0.55, 0.27, 0.04), vec3f(0.9, 0.6, 0.14), smoothstep(0.5, 0.7, k));
  var albedo = mix(vec3f(0.05, 0.03, 0.02), ring, smoothstep(0.42, 0.47, k));
  return mix(albedo, vec3f(0.006, 0.006, 0.008), smoothstep(0.71, 0.75, k));
}

// Light leaving fish row at x (normal n0, seen along rd; mat from clown_map). foot: a pixel's size.
fn clown_shade(pose: texture_2d<f32>, row: i32, x: vec3f, n0: vec3f, rd: vec3f, mat: f32, inWater: bool, lit: vec4f, lightTex: texture_3d<f32>, lightSamp: sampler, foot: f32) -> vec3f {
  let root = clown_tex(pose, row, CLOWN_ROOT);
  let upl = clown_tex(pose, row, CLOWN_UP);
  let misc = clown_tex(pose, row, CLOWN_MISC);
  let lb = upl.w;
  let q = x - root.xyz;
  clownHint = -1;
  let c = clown_coord(pose, row, q, upl.xyz, root.w / f32(CLOWN_N - 1));
  let s = c.u / lb;
  let secN = clown_section(clamp(s, 0.0, CLOWN_END));
  let sec = clown_section(clamp(s, CLOWN_NOSE, 1.0));
  let h = clamp((c.w / lb - sec.z) / max(sec.y, 1e-3), -1.0, 1.0);
  let L = select(GLOBES_SUN_DIR, GLOBES_SUN_DIR_WATER, inWater);
  var E = GLOBES_SUN_IRR * 0.86;
  if (inWater) { E = globes_sunIn(lightTex, lightSamp, x + n0 * 0.02, lit); }
  let v = -rd;
  if (mat > 0.5 && mat < 1.5) {
    // The eye: glossy, looking where the fish's eyes are turned (misc.y forward, misc.w up).
    let amb = select(vec3f(0.42, 0.42, 0.46), mix(vec3f(0.045, 0.055, 0.06), vec3f(0.17, 0.27, 0.32), 0.5 + 0.5 * n0.y), inWater);
    let se = CLOWN_EYE_SEC * lb;
    let side = select(-1.0, 1.0, c.v > 0.0);
    let e = normalize(vec3f(c.u - 0.13 * lb, c.v - side * (se.x * 0.9 - 0.35 * 0.047 * lb), c.w - se.z - 0.42 * se.y));
    let albedo = clown_iris(e, side, misc.y, misc.w);
    let ndl = dot(n0, L);
    let cv = clamp(dot(n0, v), 0.0, 1.0);
    let hv = normalize(L + v);
    return albedo * (E * max(ndl, 0.0) + amb) / 3.14159265 + E * pow(max(dot(n0, hv), 0.0), 300.0) * 1.2 + amb * 0.25 * pow(1.0 - cv, 3.0);
  }
  var fin = 0.0;
  var edge = 1.0;
  if (mat > 1.5) {
    // Which fin, and how far inside its outline (for the black margin).
    fin = 1.0;
    var best = clown_dorsal(pose, row, c, lb, secN, 1e9);
    let an = clown_anal(pose, row, c, lb, secN, 1e9);
    if (an.x < best.x) { best = an; }
    let ca = clown_caudal(pose, row, c, lb, 1e9);
    if (ca.x < best.x) { best = ca; }
    var paired = false;
    for (var i = 0; i < 4; i++) {
      let pf = clown_paired(pose, row, q, i, 0.0);
      if (pf.x < best.x) { best = pf; paired = i < 2; }
    }
    edge = -best.y / lb;
    // (The pectorals have no black margin, just a paler, clearer edge.)
    if (paired) { edge = 1.0; }
  }
  var albedo = clown_paint(c, lb, s, h, fin, edge, foot);
  // How pearly the skin is here (its white bars are all iridophores), and the film's thickness.
  let white = smoothstep(0.4, 0.85, albedo.b);
  var film = 210.0;
  var edgePearl = 0.0;
  var n = n0;
  if (fin < 0.5) {
    // The scales, over the flank behind the gill cover (faded out where they would be finer
    // than a few pixels), each tipped a little its own way.
    let Tt = normalize(clownT - dot(clownT, n0) * n0);
    let Ut = normalize(clownU - dot(clownU, n0) * n0);
    let px = CLOWN_SCALE * lb / max(foot, 1e-6);
    let show = smoothstep(1.6, 4.0, px) * smoothstep(0.24, 0.31, s) * (1.0 - smoothstep(1.02, 1.1, s));
    let sc = clown_scales(s, c.w / lb - sec.z);
    n = normalize(n0 - 0.16 * show * (sc.x * Tt + sc.y * Ut) + 0.06 * show * (sc.w - 0.5) * Ut);
    // (Each scale's thin free edge a little paler, and pearlier; just behind it, the next in
    // its shade.)
    albedo *= 1.0 - 0.16 * max(-sc.z, 0.0) * show;
    albedo += (0.06 + 0.04 * (1.0 - white)) * max(sc.z, 0.0) * show;
    edgePearl = max(sc.z, 0.0) * show;
    film = mix(210.0, 165.0 + 130.0 * sc.w, smoothstep(0.24, 0.31, s));
    // The gill cover's edge (under the head bar, curving back above and below), lifting a
    // little with each breath.
    let sg = s - (0.238 + 0.03 * h * h);
    let gill = (1.0 - smoothstep(0.35, 0.6, h)) * (1.0 - smoothstep(0.85, 1.0, -h)) * smoothstep(1.0, 2.5, 0.006 * lb / max(foot, 1e-6));
    let ridge = exp(-sg * sg / 7.2e-5) * gill;
    n = normalize(n + Tt * ridge * (0.35 + 0.35 * misc.x));
    albedo *= 1.0 - 0.18 * ridge * smoothstep(-0.004, 0.004, sg);
    // The mouth: dark within, the lips a little paler.
    if (s < 0.15) {
      let m = clown_mouthLine(c, lb);
      albedo = mix(albedo, albedo * vec3f(1.0, 0.86, 0.8) + vec3f(0.04, 0.03, 0.03), smoothstep(0.004, 0.0, clown_lips(m)));
      albedo = mix(albedo, vec3f(0.09, 0.025, 0.02), smoothstep(0.0012, 0.0, clown_slit(m, misc.x)));
    }
  }
  let amb = select(vec3f(0.42, 0.42, 0.46), mix(vec3f(0.045, 0.055, 0.06), vec3f(0.17, 0.27, 0.32), 0.5 + 0.5 * n.y), inWater);
  let ndl = dot(n, L);
  let cv = clamp(dot(n, v), 0.0, 1.0);
  // Skin: soft and translucent (light wraps round it, and comes through it, most at its thin
  // edges and through the fins, warm through the orange, cool through the white), under a glossy
  // coat of mucus, with the pearly sheen of its scales' plates (strongest in the white bars).
  var col = albedo * (E * max((ndl + 0.3) / 1.3, 0.0) + 1.6 * amb) / 3.14159265;
  let glow = albedo * mix(vec3f(1.0, 0.62, 0.42), vec3f(0.85, 0.92, 1.0), white);
  let thin = pow(1.0 - cv, 2.0);
  col += glow * E * max(-ndl, 0.0) * mix(0.1 + 0.25 * thin, 0.4, fin) / 3.14159265;
  col += glow * (E * max(ndl + 0.6, 0.0) / 1.6 * 0.12 + 0.4 * amb) * thin * (1.0 - cv) / 3.14159265;
  let hv = normalize(L + v);
  let nh = max(dot(n, hv), 0.0);
  let a2 = 0.02;
  let dd = nh * nh * (a2 - 1.0) + 1.0;
  let D = a2 / (3.14159265 * dd * dd);
  let F = 0.03 + 0.97 * pow(1.0 - cv, 5.0);
  col += E * D * F * max(ndl, 0.0) / max(4.0 * cv, 0.2);
  let r = reflect(rd, n);
  var env = mix(vec3f(0.02, 0.05, 0.07), vec3f(0.3, 0.44, 0.52), smoothstep(-0.2, 0.7, r.y));
  if (!inWater) { env = globes_env(r); }
  // The sheen: film-coloured light, a broad lobe round the sun's reflection and a glow over all
  // of it that grows towards its edges (the pearly plates beneath the scales catch the light
  // from every side), and the surroundings' reflection tinted the same way.
  let fc = clown_film(cv, film);
  let pearl = (mix(0.13, 0.75, white) + 0.4 * edgePearl) * (1.0 - 0.75 * fin);
  let b2 = 0.12;
  let db = nh * nh * (b2 - 1.0) + 1.0;
  col += E * fc * pearl * max(ndl, 0.0) * b2 / (3.14159265 * db * db) * 0.35;
  col += fc * pearl * (E * max(ndl + 0.5, 0.0) / 1.5 * 0.05 + amb * 0.5) * (0.3 + 0.7 * thin);
  col += env * fc * pearl * (0.15 + 0.6 * pow(1.0 - cv, 3.0));
  return col + env * F * 0.6;
}
`;
}
