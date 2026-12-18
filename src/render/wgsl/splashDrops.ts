// Glass drop record, cap profile, trail, lookup, and lens refraction WGSL helpers.

export const SPLASH_DROPS_WGSL = /* wgsl */ `
// A drop on the glass (Splash.ts), in the globe's frame: a streak from its tail to its head
// (round, its tail is its head), its width (half, at its head; 0: none), its contact angle's
// cosine, a seed for its edge's wavering; running, the width of the trail it draws behind it
// (against its own; its tail where the trail starts; -1: it is a trail line, laid down); and how
// far the point it was found for is inside its edge (negative outside).
struct GlobesDrop {
  c: vec3f,
  t: vec3f,
  w: f32,
  cosT: f32,
  seed: f32,
  line: f32,
  edge: f32,
};

// A drop's water over the glass at x (the globe's frame): its depth there (0 off it), the slope
// of its surface along the glass, and how far x is inside its edge. Across the streak the water
// stands as a cap at the drop's contact angle; its edge wavers (pinned on the glass here and
// there) - into lobes, for a larger drop; a small one stays nearly round.
struct GlobesDropH {
  h: f32,
  slope: vec3f,
  inside: f32,
};

// The water at xs of a streak from p0 to p1, we wide (half) there, standing as a cap at the
// contact angle (its cosine cosT) across it.
fn globes_capH(xs: vec3f, p0: vec3f, p1: vec3f, we: f32, cosT: f32) -> GlobesDropH {
  let seg = p1 - p0;
  let k = clamp(dot(xs - p0, seg) / max(dot(seg, seg), 1e-12), 0.0, 1.0);
  let off = xs - (p0 + seg * k);
  let dist = length(off);
  var out = GlobesDropH(0.0, vec3f(0.0), we - dist);
  if (dist >= we) { return out; }
  let rho = dist / we;
  let rc = 1.0 / sqrt(max(1.0 - cosT * cosT, 1e-4));
  let root = sqrt(max(rc * rc - rho * rho, 1e-6));
  out.h = we * (root - rc * cosT);
  out.slope = off * (-rho / (max(dist, 1e-9) * root));
  return out;
}

// A trail's width wavers along it as the glass held its water, here and there: where on the glass
// (the same as it is drawn and once it is laid down). Its edge stands lower than a drop's (the
// cosine of its contact angle).
fn globes_trailW(xs: vec3f) -> f32 {
  return 1.0 + 0.3 * (2.0 * globes_noise3(xs * 140.0) - 1.0) + 0.12 * (2.0 * globes_noise3(xs * 420.0 + 7.0) - 1.0);
}
const GLOBES_TRAIL_COS: f32 = 0.788;

fn globes_dropH(d: GlobesDrop, x: vec3f) -> GlobesDropH {
  let xs = normalize(x) * length(d.c);
  if (d.line < 0.0) { return globes_capH(xs, d.t, d.c, d.w * globes_trailW(xs), GLOBES_TRAIL_COS); }
  let big = smoothstep(0.0015, 0.01, d.w);
  let f = 1.0 / max(d.w, 0.003);
  let n1 = 2.0 * globes_noise3((xs - d.c) * (0.9 * f) + d.seed * 61.0) - 1.0;
  let n2 = 2.0 * globes_noise3((xs - d.c) * (2.6 * f) + d.seed * 37.0 + 11.0) - 1.0;
  let we = d.w * (1.0 + mix(0.05, 0.28, big) * n1 + mix(0.03, 0.09, big) * n2);
  if (d.line <= 0.0) { return globes_capH(xs, d.t, d.c, we, d.cosT); }
  // (Running: round, and the line of its water it draws behind it, back to where it last laid
  // one down.)
  let blob = globes_capH(xs, d.c, d.c, we, d.cosT);
  var out = globes_capH(xs, d.t, d.c, d.w * d.line * globes_trailW(xs), GLOBES_TRAIL_COS);
  let inside = max(out.inside, blob.inside);
  if (blob.h >= out.h) { out = blob; }
  out.inside = inside;
  return out;
}

// The drop on the glass at p (on its inner face, the sim frame), if any: the one whose water
// stands deepest there; and how far p is from the nearest drop's edge.
fn globes_dropAt(dropTex: texture_2d<f32>, rot: mat3x3f, p: vec3f) -> GlobesDrop {
  let pb = transpose(rot) * p;
  let uv = globes_oct(normalize(pb)) * 0.5 + 0.5;
  let tx = clamp(vec2i(floor(uv * f32(GLOBES_DROP_N))), vec2i(0), vec2i(GLOBES_DROP_N - 1));
  let ids = textureLoad(dropTex, tx, 0);
  var out = GlobesDrop(vec3f(0.0), vec3f(0.0), 0.0, 1.0, 0.0, 0.0, 1e9);
  var edge = 1e9;
  var deepest = 0.0;
  for (var k = 0; k < 4; k++) {
    let id = i32(ids[k] + 0.5) - 1;
    if (id < 0) { break; }
    let at = vec2i(id % GLOBES_DROP_ROW, GLOBES_DROP_N + 2 * (id / GLOBES_DROP_ROW));
    let r0 = textureLoad(dropTex, at, 0);
    let w = fract(r0.w);
    if (w <= 0.0) { continue; }
    let r1 = textureLoad(dropTex, at + vec2i(0, 1), 0);
    let d = GlobesDrop(r0.xyz, r1.xyz, w, cos(radians(floor(r0.w))), fract(r1.w), floor(r1.w) / 100.0, 0.0);
    let H = globes_dropH(d, pb);
    if (abs(H.inside) < abs(edge)) { edge = H.inside; }
    if (H.h > deepest) {
      deepest = H.h;
      out = d;
    }
  }
  out.edge = edge;
  return out;
}

// Out of a drop on the glass: the ray in its water at q (heading away from the glass, d), up to
// its surface (where the water over the glass stands as high as the ray has risen) and out. Where
// it leaves, which way, and how much the surface turns back (F); towards its edge the surface
// turns it back wholly (F = 1, dir the way it turns).
struct GlobesLens {
  p: vec3f,
  dir: vec3f,
  F: f32,
};

fn globes_dropOut(drop: GlobesDrop, rot: mat3x3f, q: vec3f, d: vec3f) -> GlobesLens {
  let nIn = -normalize(q);
  let rise = max(dot(d, nIn), 0.05);
  let qb = transpose(rot) * q;
  let db = transpose(rot) * d;
  var H = globes_dropH(drop, qb);
  var tt = H.h / rise;
  for (var k = 0; k < 2; k++) {
    H = globes_dropH(drop, qb + db * tt);
    tt = H.h / rise;
  }
  let x = q + d * tt;
  let n = normalize(nIn - rot * H.slope);
  let o = refract(d, -n, GLOBES_IOR_WATER);
  if (dot(o, o) < 0.5) { return GlobesLens(x, reflect(d, -n), 1.0); }
  return GlobesLens(x + o * 1e-4, o, globes_fresnel(clamp(dot(d, n), 0.0, 1.0), GLOBES_IOR_WATER, 1.0));
}`;
