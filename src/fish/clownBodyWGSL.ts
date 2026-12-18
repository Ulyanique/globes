// Clownfish body profile, cross-section, snout, mouth, and lip SDF helpers (WGSL).

export const CLOWN_BODY_WGSL = /* wgsl */ `
// A smooth profile along the body (as koi_prof): a blunt rise from the snout to its peak m at
// s = p, a cosine fall to e at the tail base, then the tail stalk running on into the tail fin's
// root, easing down to tip times e by CLOWN_END. Returns (value, d value / ds).
fn clown_prof(s: f32, m: f32, p: f32, e: f32, tip: f32, blunt: f32) -> vec2f {
  if (s <= 0.0) { return vec2f(0.0, 0.0); }
  if (s < p) {
    let x = s / p;
    let q = max(x * (2.0 - x), 1e-5);
    let r = pow(q, blunt);
    return vec2f(m * r, m * blunt * pow(q, blunt - 1.0) * (2.0 - 2.0 * x) / p);
  }
  if (s < 1.0) {
    let y = (s - p) / (1.0 - p);
    return vec2f(e + (m - e) * 0.5 * (1.0 + cos(3.14159265 * y)), -(m - e) * 1.5707963 * sin(3.14159265 * y) / (1.0 - p));
  }
  let z = clamp((s - 1.0) / (CLOWN_END - 1.0), 0.0, 1.0);
  let k = 1.0 - tip;
  return vec2f(e * (1.0 - k * z * z * (3.0 - 2.0 * z)), -e * k * 6.0 * z * (1.0 - z) / (CLOWN_END - 1.0));
}

// Body outline at s: x = half width, y = half height, z = centre height, w = steepest slope.
// (Deep and round: the back rises steeply behind the blunt head.)
fn clown_section(s: f32) -> vec4f {
  let top = clown_prof(s, 0.235, 0.37, 0.085, 0.45, 0.36);
  let bot = clown_prof(s, 0.205, 0.43, 0.08, 0.45, 0.4);
  let wid = clown_prof(s, 0.098, 0.3, 0.033, 0.2, 0.42);
  return vec4f(wid.x, 0.5 * (top.x + bot.x), 0.5 * (top.x - bot.x), max(max(abs(top.y), abs(bot.y)), abs(wid.y)));
}

// The body (secN: the section at s, but never in front of CLOWN_NOSE). It is swept along the
// spine from CLOWN_NOSE back; in front of that the snout is a rounded cap, half an ellipsoid on
// the section there, blended into the head. (Swept right to its blunt tip, the outline rose all
// but straight up there, and the distance, divided by that slope, all but vanished: a sheet
// across the snout that rays stopped on, garbling the nose and mouth.) The mouth runs round the
// front of the snout a little below its tip, between fleshy lips, parting as the fish breathes
// (open: 0..1).
fn clown_body(c: KoiCoord, lb: f32, secN: vec4f, open: f32) -> f32 {
  let sec = secN * vec4f(lb, lb, lb, 1.0);
  let A = max(sec.x, 1e-4);
  let B = max(sec.y, 1e-4);
  let wn = clamp((c.w - sec.z) / B, -1.0, 1.0);
  let egg = 1.0 - 0.1 * wn;
  let slope = min(sec.w, 2.5);
  var d = koi_ellipse(vec2f(c.v / egg, c.w - sec.z), vec2f(A, B)) * min(egg, 1.0) / sqrt(1.0 + slope * slope);
  // (Beyond either end: the distance to the end's face.)
  let ax = max(CLOWN_NOSE * lb - c.u, c.u - CLOWN_END * lb);
  if (ax > 0.0) { d = length(vec2f(max(d, 0.0), ax)); }
  if (c.u > 2.5 * CLOWN_NOSE * lb) { return d; }
  let m = clown_mouthLine(c, lb);
  var nose = koi_smin(d, clown_snout(c, lb), 0.05 * lb);
  nose = koi_smin(nose, clown_lips(m) * lb, 0.008 * lb);
  return max(nose, -clown_slit(m, open) * lb);
}

// The snout's cap: half an ellipsoid on the section where the sweep starts (as egg-shaped as the
// body there, so the two meet without a crease).
fn clown_snout(c: KoiCoord, lb: f32) -> f32 {
  let n0 = CLOWN_NOSE_SEC * lb;
  let egg = 1.0 - 0.1 * clamp((c.w - n0.z) / n0.y, -1.0, 1.0);
  let r = vec3f(CLOWN_NOSE * lb, n0.x, n0.y);
  let e = vec3f(c.u - CLOWN_NOSE * lb, c.v / egg, c.w - n0.z);
  let k0 = length(e / r);
  let k1 = length(e / (r * r));
  return k0 * (k0 - 1.0) / max(k1, 1e-6) * min(egg, 1.0);
}

// The mouth's line: where the snout's surface crosses the mouth's height (a little below its tip),
// round the front from corner to corner. In body lengths: x out from the snout's surface (in the
// level), y up from the mouth's height, z how far past a corner (round the snout; < 0 within).
fn clown_mouthLine(c: KoiCoord, lb: f32) -> vec3f {
  let n = CLOWN_NOSE_SEC;
  let below = 0.045;
  let f = sqrt(max(1.0 - below * below / (n.y * n.y), 0.0));
  let egg = 1.0 + 0.1 * below / n.y;
  let p = vec2f(c.u / lb - CLOWN_NOSE, c.v / lb);
  let r = vec2f(CLOWN_NOSE * f, n.x * f * egg);
  let around = atan2(abs(p.y), max(-p.x, 1e-5));
  return vec3f(koi_ellipse(p, r), c.w / lb - (n.z - below), (around - 1.1) * 0.06);
}

// The lips (body lengths): a fleshy rim along the mouth's line, thinning to its corners.
fn clown_lips(m: vec3f) -> f32 {
  return max(length(vec2f(m.x, m.y * 0.85)) - 0.0075, m.z + 0.004);
}

// The mouth's slit between them (what is cut away; body lengths), opening by open (0..1).
fn clown_slit(m: vec3f, open: f32) -> f32 {
  let rd = 0.009;
  let rw = 0.0022 + 0.0045 * open;
  return max((length(vec2f(m.x / rd, m.y / rw)) - 1.0) * rw, m.z);
}
`;
