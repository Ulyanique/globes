// Koi fin polygon, membrane, paired-fin, and barbel capsule SDF helpers (WGSL).

export const KOI_FINS_WGSL = /* wgsl */ `
// Signed distance to a polygon (Inigo Quilez), here for fin outlines.
fn koi_poly5(p: vec2f, v0: vec2f, v1: vec2f, v2: vec2f, v3: vec2f, v4: vec2f) -> f32 {
  var v = array<vec2f, 5>(v0, v1, v2, v3, v4);
  var d = dot(p - v[0], p - v[0]);
  var s = 1.0;
  var j = 4;
  for (var i = 0; i < 5; i++) {
    let e = v[j] - v[i];
    let w = p - v[i];
    let b = w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
    d = min(d, dot(b, b));
    let c0 = p.y >= v[i].y;
    let c1 = p.y < v[j].y;
    let c2 = e.x * w.y > e.y * w.x;
    if ((c0 && c1 && c2) || (!c0 && !c1 && !c2)) { s = -s; }
    j = i;
  }
  return s * sqrt(d);
}

fn koi_poly7(p: vec2f, v0: vec2f, v1: vec2f, v2: vec2f, v3: vec2f, v4: vec2f, v5: vec2f, v6: vec2f) -> f32 {
  var v = array<vec2f, 7>(v0, v1, v2, v3, v4, v5, v6);
  var d = dot(p - v[0], p - v[0]);
  var s = 1.0;
  var j = 6;
  for (var i = 0; i < 7; i++) {
    let e = v[j] - v[i];
    let w = p - v[i];
    let b = w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
    d = min(d, dot(b, b));
    let c0 = p.y >= v[i].y;
    let c1 = p.y < v[j].y;
    let c2 = e.x * w.y > e.y * w.x;
    if ((c0 && c1 && c2) || (!c0 && !c1 && !c2)) { s = -s; }
    j = i;
  }
  return s * sqrt(d);
}

// A thin membrane: outline distance o (in its plane), offset n from its (bent) plane.
fn koi_membrane(o: f32, n: f32, th: f32) -> f32 {
  let q = vec2f(o, abs(n) - th);
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0);
}

// Median fins (dorsal, anal, tail) in body coordinates: they bend with the spine, and their
// free edges trail behind its sideways motion like cloth (lean against the spine's lateral
// speed, growing with distance from the base) with a travelling ripple on top.
fn koi_dorsal(pose: texture_2d<f32>, c: KoiCoord, lb: f32, secN: vec4f, dBest: f32) -> f32 {
  let prm = koi_tex(pose, KOI_DORSAL);
  let s = c.u / lb;
  let sec = secN * lb;
  let h = (c.w - sec.z - sec.y) / lb; // height above the back
  if (s < 0.30 || s > 1.02 || h > 0.3 || h < -0.06) { return 1e9; }
  // Its plane is already farther than what we have: skip the outline.
  if (abs(c.v) - abs(prm.y * c.lat) - (prm.w + 0.006) * lb > dBest) { return 1e9; }
  let k = 0.35 + 0.65 * prm.x; // raised .. folded back along the body
  let f = 1.0 - k;
  let o = koi_poly7(vec2f(s, h),
    vec2f(0.37, -0.03), vec2f(0.38 + 0.03 * f, 0.1 * k), vec2f(0.41 + 0.06 * f, 0.2 * k), vec2f(0.49 + 0.06 * f, 0.21 * k),
    vec2f(0.66 + 0.05 * f, 0.14 * k), vec2f(0.88 + 0.04 * f, 0.07 * k), vec2f(0.8, -0.03)) * lb - 0.008 * lb;
  let hh = max(h, 0.0) / 0.21;
  let flex = -prm.y * c.lat * pow(hh, 1.5) + prm.w * hh * sin(prm.z - 18.0 * s) * lb;
  return koi_membrane(o, c.v - flex, mix(0.0045, 0.0012, clamp(hh, 0.0, 1.0)) * lb);
}

fn koi_anal(pose: texture_2d<f32>, c: KoiCoord, lb: f32, secN: vec4f, dBest: f32) -> f32 {
  let prm = koi_tex(pose, KOI_ANAL);
  let s = c.u / lb;
  let sec = secN * lb;
  let h = (sec.z - sec.y - c.w) / lb; // depth below the belly
  if (s < 0.72 || s > 1.1 || h > 0.19 || h < -0.05) { return 1e9; }
  if (abs(c.v) - abs(prm.y * c.lat) - (prm.w + 0.006) * lb > dBest) { return 1e9; }
  let k = 0.5 + 0.5 * prm.x;
  let o = koi_poly7(vec2f(s, h),
    vec2f(0.76, -0.03), vec2f(0.772, 0.075 * k), vec2f(0.80, 0.14 * k), vec2f(0.87, 0.145 * k),
    vec2f(0.97, 0.08 * k), vec2f(1.01, 0.04 * k), vec2f(0.89, -0.03)) * lb - 0.006 * lb;
  let hh = max(h, 0.0) / 0.13;
  let flex = -prm.y * c.lat * pow(hh, 1.5) + prm.w * hh * sin(prm.z - 20.0 * s) * lb;
  return koi_membrane(o, c.v - flex, mix(0.004, 0.0012, clamp(hh, 0.0, 1.0)) * lb);
}

fn koi_caudal(pose: texture_2d<f32>, c: KoiCoord, lb: f32, dBest: f32) -> f32 {
  let prm = koi_tex(pose, KOI_CAUDAL);
  let s = c.u / lb;
  if (s < 0.9 || s > 1.0 + KOI_TAIL + 0.05) { return 1e9; }
  if (abs(c.v) - abs(prm.y * c.lat) - (prm.w + 0.008) * lb > dBest + 0.02 * lb) { return 1e9; }
  let k = 0.7 + 0.3 * prm.x; // fork spread
  let w = c.w / lb;
  if (abs(w) > 0.36) { return 1e9; }
  // Two broad, rounded lobes over a moderate fork.
  let o = koi_poly7(vec2f(s, w),
    vec2f(0.93, 0.045), vec2f(1.0 + KOI_TAIL * 0.72, 0.285 * k), vec2f(1.0 + KOI_TAIL - 0.03, 0.24 * k),
    vec2f(1.0 + KOI_TAIL * 0.5, 0.0), vec2f(1.0 + KOI_TAIL - 0.03, -0.23 * k), vec2f(1.0 + KOI_TAIL * 0.72, -0.275 * k),
    vec2f(0.93, -0.043)) * lb - 0.018 * lb;
  let along = clamp((s - 0.96) / KOI_TAIL, 0.0, 1.0);
  // The middle of the fin trails a little more than the lobes (the fin cups), and the lobe
  // tips lag the stroke (a twist), so it flows rather than flaps.
  let cup = 1.0 - 0.35 * clamp(abs(w) / 0.25, 0.0, 1.0);
  let flex = -prm.y * c.lat * along * along * cup + prm.w * along * sin(prm.z - 9.0 * along - 6.0 * abs(w)) * lb;
  return koi_membrane(o, c.v - flex, mix(0.006, 0.0011, along) * lb);
}

// Paired fins: membranes in their own frames (origin, span, chord), hinged at the body.
// The outline is a long rounded paddle; it bends along its span (a cantilever: tip deflection
// times (r/R)^2, from the fin's spring-damper in Koi.ts) and ripples from root to edge.
fn koi_paired(pose: texture_2d<f32>, q: vec3f, i: i32, dMax: f32) -> f32 {
  let o = koi_tex(pose, KOI_FINS + 3 * i);
  let sp = koi_tex(pose, KOI_FINS + 3 * i + 1);
  let ch = koi_tex(pose, KOI_FINS + 3 * i + 2);
  let F = o.w;
  if (F <= 0.0) { return 1e9; }
  let r = q - o.xyz;
  if (dot(r, r) > (1.3 * F + dMax) * (1.3 * F + dMax)) { return length(r) - 1.3 * F; }
  let nrm = cross(sp.xyz, ch.xyz);
  if (abs(dot(r, nrm)) - (abs(sp.w) * 1.44 + 0.1) * F > dMax) { return 1e9; }
  let a = dot(r, sp.xyz) / F;
  let b = dot(r, ch.xyz) / F;
  let rr = clamp(a, 0.0, 1.2);
  let flex = (sp.w * rr * rr + 0.06 * rr * sin(ch.w - 5.0 * a - 2.5 * b)) * F;
  let out = koi_poly7(vec2f(a, b),
    vec2f(-0.04, -0.05), vec2f(0.55, -0.07), vec2f(0.93, 0.03), vec2f(0.98, 0.25),
    vec2f(0.74, 0.47), vec2f(0.3, 0.44), vec2f(-0.03, 0.27)) * F;
  return koi_membrane(out - 0.05 * F, dot(r, nrm) - flex, mix(0.035, 0.008, clamp(a, 0.0, 1.0)) * F);
}

fn koi_capsule(p: vec3f, a: vec3f, b: vec3f, r: f32) -> f32 {
  let pa = p - a;
  let ba = b - a;
  let h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - r;
}
`;
