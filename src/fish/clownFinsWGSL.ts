// Dorsal, caudal, anal, and paired-fin SDF WGSL helpers for clownWGSL.

export const CLOWN_FINS_WGSL = /* wgsl */ `// A smooth fin outline over the body's edge (s along the body, h out from it): the higher of two
// rounded lobes, each a half ellipse (centre along the body, half length, height; a lobe of
// height 0 is left out). The distance in the fin's plane from the outline (negative inside),
// in body lengths.
fn clown_fanOutline(s: f32, h: f32, c1: f32, l1: f32, h1: f32, c2: f32, l2: f32, h2: f32) -> f32 {
  let first = select(c2 - l2, c1 - l1, h1 > 0.0);
  let last = c2 + l2;
  var top = 0.0;
  if (h1 > 0.0) {
    let x = (s - c1) / l1;
    if (abs(x) < 1.0) { top = h1 * pow(1.0 - x * x, 0.42); }
  }
  let x2 = (s - c2) / l2;
  if (abs(x2) < 1.0) { top = max(top, h2 * sqrt(1.0 - x2 * x2)); }
  // (Beyond its ends: the distance to the nearer end; along it: to its edge, a little less
  // than straight up where the edge slopes.)
  let off = max(first - s, s - last);
  if (off > 0.0) { return length(vec2f(off, max(h, 0.0))); }
  return (h - top) * 0.85;
}

// The dorsal fin: a low spiny part, a notch, then a taller, rounded soft part.
// (Each fin: x = distance, y = distance in its plane from its outline, negative inside.)
fn clown_dorsal(pose: texture_2d<f32>, row: i32, c: KoiCoord, lb: f32, secN: vec4f, dBest: f32) -> vec2f {
  let prm = clown_tex(pose, row, CLOWN_DORSAL);
  let s = c.u / lb;
  let sec = secN * lb;
  let h = (c.w - sec.z - sec.y) / lb; // height above the back
  if (s < 0.24 || s > 0.98 || h > 0.24 || h < -0.06) { return vec2f(1e9); }
  if (abs(c.v) - abs(prm.y * c.lat) - (prm.w + 0.006) * lb > dBest) { return vec2f(1e9); }
  let k = 0.55 + 0.45 * prm.x;
  let o = clown_fanOutline(s, h, 0.43, 0.165, 0.085 * k, 0.765, 0.19, 0.165 * k) * lb;
  let hh = max(h, 0.0) / 0.16;
  let flex = -prm.y * c.lat * pow(hh, 1.5) + prm.w * hh * sin(prm.z - 16.0 * s) * lb;
  return vec2f(koi_membrane(o, c.v - flex, mix(0.006, 0.0018, clamp(hh, 0.0, 1.0)) * lb), o);
}

fn clown_anal(pose: texture_2d<f32>, row: i32, c: KoiCoord, lb: f32, secN: vec4f, dBest: f32) -> vec2f {
  let prm = clown_tex(pose, row, CLOWN_ANAL);
  let s = c.u / lb;
  let sec = secN * lb;
  let h = (sec.z - sec.y - c.w) / lb; // depth below the belly
  if (s < 0.56 || s > 0.98 || h > 0.2 || h < -0.06) { return vec2f(1e9); }
  if (abs(c.v) - abs(prm.y * c.lat) - (prm.w + 0.006) * lb > dBest) { return vec2f(1e9); }
  let k = 0.6 + 0.4 * prm.x;
  let o = clown_fanOutline(s, h, 0.0, 0.0, 0.0, 0.755, 0.16, 0.15 * k) * lb;
  let hh = max(h, 0.0) / 0.15;
  let flex = -prm.y * c.lat * pow(hh, 1.5) + prm.w * hh * sin(prm.z - 18.0 * s) * lb;
  return vec2f(koi_membrane(o, c.v - flex, mix(0.0055, 0.0018, clamp(hh, 0.0, 1.0)) * lb), o);
}

// The tail fin: a rounded fan.
fn clown_caudal(pose: texture_2d<f32>, row: i32, c: KoiCoord, lb: f32, dBest: f32) -> vec2f {
  let prm = clown_tex(pose, row, CLOWN_CAUDAL);
  let s = c.u / lb;
  if (s < 0.9 || s > 1.0 + CLOWN_TAIL + 0.04) { return vec2f(1e9); }
  if (abs(c.v) - abs(prm.y * c.lat) - (prm.w + 0.008) * lb > dBest + 0.02 * lb) { return vec2f(1e9); }
  let k = 0.8 + 0.2 * prm.x;
  let w = c.w / lb;
  if (abs(w) > 0.26) { return vec2f(1e9); }
  // A rounded fan from the tail's root: its edge an arc, fuller at the corners than the middle.
  let d = vec2f(s - 0.94, w / k);
  let r = length(d);
  let ang = atan2(abs(d.y), max(d.x, 1e-4));
  let reach = (CLOWN_TAIL + 0.06) * (1.0 - 0.06 * cos(ang * 3.4)) * 0.96;
  let o = max(r - reach, (ang - 1.0) * r * 0.9) * lb;
  let along = clamp((s - 0.96) / CLOWN_TAIL, 0.0, 1.0);
  let cup = 1.0 - 0.3 * clamp(abs(w) / 0.18, 0.0, 1.0);
  let flex = -prm.y * c.lat * along * along * cup + prm.w * along * sin(prm.z - 8.0 * along - 5.0 * abs(w)) * lb;
  return vec2f(koi_membrane(o, c.v - flex, mix(0.008, 0.0018, along) * lb), o);
}

// Paired fins: rounded membranes in their own frames, hinged at the body (as koi_paired).
fn clown_paired(pose: texture_2d<f32>, row: i32, q: vec3f, i: i32, dMax: f32) -> vec2f {
  let o = clown_tex(pose, row, CLOWN_FINS + 3 * i);
  let sp = clown_tex(pose, row, CLOWN_FINS + 3 * i + 1);
  let ch = clown_tex(pose, row, CLOWN_FINS + 3 * i + 2);
  let F = o.w;
  if (F <= 0.0) { return vec2f(1e9); }
  let r = q - o.xyz;
  if (dot(r, r) > (1.25 * F + dMax) * (1.25 * F + dMax)) { return vec2f(length(r) - 1.25 * F, 1e9); }
  let nrm = cross(sp.xyz, ch.xyz);
  if (abs(dot(r, nrm)) - (abs(sp.w) * 1.44 + 0.1) * F > dMax) { return vec2f(1e9); }
  let a = dot(r, sp.xyz) / F;
  let b = dot(r, ch.xyz) / F;
  let rr = clamp(a, 0.0, 1.2);
  let flex = (sp.w * rr * rr + 0.06 * rr * sin(ch.w - 5.0 * a - 2.5 * b)) * F;
  // A rounded paddle, broadest towards its tip.
  let out = koi_ellipse(vec2f(a - 0.5, b - 0.24), vec2f(0.52, 0.34)) * F;
  return vec2f(koi_membrane(out, dot(r, nrm) - flex, mix(0.04, 0.01, clamp(a, 0.0, 1.0)) * F), out);
}

// Distance to fish row from a point in the sim frame, and what is there: x = distance,
// y = material (0 skin, 1 eye, 2 fin).
`;
